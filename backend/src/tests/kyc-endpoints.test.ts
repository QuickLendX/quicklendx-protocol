/**
 * KYC Endpoints – Integration test
 *
 * Covers the full lifecycle:
 *   submit → pending  →  admin approve  →  invoice gate passes
 *   submit → pending  →  admin reject   →  user resubmits → pending again
 *   illegal transitions return 409
 *   encrypted data at rest never returned to user
 *   admin decrypts are recorded in the audit log
 *   no PII in captured log output
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import request from "supertest";
import express, { type Request, type Response, type NextFunction } from "express";
import Database from "better-sqlite3";
import * as dbModule from "../lib/database";
import { KycService, LocalKeyProvider } from "../services/kycService";
import { setKycServiceForTest } from "../controllers/v1/kyc";
import kycRoutes from "../routes/v1/kyc";
import { createInvoice } from "../controllers/v1/invoices";
import * as kycServiceModule from "../services/kycService";
import { auditService } from "../services/auditService";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";

// ---------------------------------------------------------------------------
// Fixed KEK for tests (64 hex chars)
// ---------------------------------------------------------------------------

const TEST_KEK = "a".repeat(64);
const TEST_USER_ID = "user_test_kyc_001";
const TEST_ADMIN_ENV = "api_key:admin_test_key";

// ---------------------------------------------------------------------------
// Mock apiKeyService so requireAdminRoles works with "admin-token"
// ---------------------------------------------------------------------------

jest.mock("../services/api-key-service", () => ({
  apiKeyService: {
    verifyApiKey: jest.fn().mockResolvedValue({
      id: "admin_test_key",
      scopes: ["admin:*"],
      created_by: "admin",
    }),
    updateLastUsed: jest.fn().mockResolvedValue(undefined),
  },
}));

// ---------------------------------------------------------------------------
// In-memory SQLite setup
// ---------------------------------------------------------------------------

let testDb: ReturnType<typeof Database>;
let auditDir: string;

function createTestDb() {
  testDb = new Database(":memory:");
  testDb.pragma("journal_mode = WAL");
  testDb.pragma("foreign_keys = ON");

  // Create kyc_records table (mirrors v009 migration)
  testDb.exec(`
    CREATE TABLE IF NOT EXISTS kyc_records (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      encrypted_data TEXT NOT NULL,
      submitted_at INTEGER NOT NULL,
      verified_at INTEGER,
      metadata TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kyc_records_user_id ON kyc_records(user_id);
  `);

  jest.spyOn(dbModule, "getDatabase").mockReturnValue(testDb as any);
  jest.spyOn(dbModule, "getPreparedStatement").mockImplementation((sql: string) => {
    return testDb.prepare(sql);
  });
}

// ---------------------------------------------------------------------------
// Express app under test
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json());

  app.use("/kyc", kycRoutes);

  // Invoice create endpoint (for the KYC gate test)
  app.post("/invoices", createInvoice);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: { message: err.message, code: "INTERNAL" } });
  });

  return app;
}

// ---------------------------------------------------------------------------
// Minimal valid KYC payload (business entity)
// ---------------------------------------------------------------------------

const BUSINESS_PAYLOAD = {
  entity_type: "business",
  full_name: "Jane Doe",
  date_of_birth: "1990-01-15",
  nationality: "US",
  address: {
    street: "123 Main St",
    city: "Springfield",
    country: "US",
    postal_code: "12345",
  },
  phone_number: "+1-555-123-4567",
  email: "jane@example.com",
  company_name: "Acme Corp",
  tax_id: "12-3456789",
  registration_number: "REG-001",
  registered_country: "US",
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("KYC Endpoints – lifecycle integration", () => {
  let app: ReturnType<typeof buildApp>;

  beforeAll(() => {
    // Redirect audit log to a temp dir
    auditDir = fs.mkdtempSync(path.join(os.tmpdir(), "kyc-audit-test-"));
    auditService.setAuditDir(auditDir);

    createTestDb();

    // Wire a deterministic KycService with the fixed test KEK
    const provider = new LocalKeyProvider(TEST_KEK, "test-v1");
    const svc = new KycService(provider);
    setKycServiceForTest(svc);

    app = buildApp();
  });

  afterAll(() => {
    jest.restoreAllMocks();
    try { fs.rmSync(auditDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  });

  beforeEach(() => {
    testDb.exec("DELETE FROM kyc_records");
    auditService.clearAll();
  });

  // -------------------------------------------------------------------------
  // 1. User submits → pending
  // -------------------------------------------------------------------------

  it("user submits a valid KYC payload → 201 with status=pending", async () => {
    const res = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("pending");
    expect(res.body.id).toBeTruthy();
    expect(res.body.submitted_at).toBeTruthy();
  });

  it("user status endpoint returns pending after submission", async () => {
    await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const res = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending");
  });

  // -------------------------------------------------------------------------
  // 2. Status endpoint – no record → 404
  // -------------------------------------------------------------------------

  it("status endpoint returns 404 when no KYC record exists", async () => {
    const res = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("KYC_NOT_FOUND");
  });

  // -------------------------------------------------------------------------
  // 3. Admin approves → verified, invoice gate passes
  // -------------------------------------------------------------------------

  it("admin approves → verified; POST /invoices passes KYC gate", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;
    expect(kycId).toBeTruthy();

    const approveRes = await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "approve" });

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe("verified");
    expect(approveRes.body.verified_at).toBeTruthy();

    // User status now reflects verified
    const statusRes = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    expect(statusRes.body.status).toBe("verified");

    // Invoice gate passes after approval
    jest.spyOn(kycServiceModule, "getKycStatus").mockReturnValue({
      status: "verified",
      verifiedAt: Date.now() - 1000,
    });

    const invoiceRes = await request(app)
      .post("/invoices")
      .send({ business: TEST_USER_ID });

    expect(invoiceRes.status).toBe(201);
    jest.restoreAllMocks();

    // Restore the DB mock after restoreAllMocks
    jest.spyOn(dbModule, "getPreparedStatement").mockImplementation((sql: string) => testDb.prepare(sql));
    jest.spyOn(dbModule, "getDatabase").mockReturnValue(testDb as any);
  });

  // -------------------------------------------------------------------------
  // 4. Admin rejects → user can resubmit → pending again
  // -------------------------------------------------------------------------

  it("admin rejects → user resubmits → status returns to pending", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;

    const rejectRes = await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "reject", reason: "Documents unclear" });

    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.status).toBe("rejected");

    // User sees rejected with reason
    const statusRes = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    expect(statusRes.body.status).toBe("rejected");
    expect(statusRes.body.review_note).toBe("Documents unclear");

    // Resubmit after rejection
    const resubmitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send({ ...BUSINESS_PAYLOAD, company_name: "Acme Corp Updated" });

    expect(resubmitRes.status).toBe(201);
    expect(resubmitRes.body.status).toBe("pending");

    const afterResubmit = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    expect(afterResubmit.body.status).toBe("pending");
  });

  // -------------------------------------------------------------------------
  // 5. Illegal transitions → 409
  // -------------------------------------------------------------------------

  it("double submission while pending returns 409", async () => {
    await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const res2 = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    expect(res2.status).toBe(409);
    expect(res2.body.error.code).toBe("ILLEGAL_KYC_TRANSITION");
  });

  it("approving an already-approved record returns 409", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;

    // First approval
    await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "approve" });

    // Second approval → 409
    const res = await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "approve" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ILLEGAL_KYC_TRANSITION");
  });

  it("reviewing a non-existent record returns 404", async () => {
    const res = await request(app)
      .post("/kyc/admin/01NONEXISTENT/review")
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "approve" });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("KYC_NOT_FOUND");
  });

  // -------------------------------------------------------------------------
  // 6. Encrypted payload never returned to the submitting user
  // -------------------------------------------------------------------------

  it("encrypted payload is not returned in user-facing status endpoint", async () => {
    await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const statusRes = await request(app)
      .get("/kyc/status")
      .set("Authorization", `Bearer ${TEST_USER_ID}`);

    const body = JSON.stringify(statusRes.body);
    expect(body).not.toContain("ciphertext");
    expect(body).not.toContain("encryptedDek");
    expect(body).not.toContain("encrypted_data");
    expect(body).not.toContain("keyId");
    expect(body).not.toContain("dekIv");
  });

  // -------------------------------------------------------------------------
  // 7. Admin view decrypts the record and audits the access
  // -------------------------------------------------------------------------

  it("admin view decrypts the record and writes a KYC_ADMIN_VIEW audit entry", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;

    const viewRes = await request(app)
      .get(`/kyc/admin/${kycId}`)
      .set("Authorization", "Bearer admin-token");

    expect(viewRes.status).toBe(200);
    expect(viewRes.body.payload).toBeDefined();

    // SENSITIVE_FIELDS are redacted in the decrypted payload
    const payloadStr = JSON.stringify(viewRes.body.payload);
    expect(payloadStr).not.toContain("12-3456789"); // tax_id value
    expect(payloadStr).not.toContain("jane@example.com"); // email value

    // Audit log has KYC_ADMIN_VIEW entry
    const entries = auditService.getEntriesForTest();
    const viewEntry = entries.find((e) => e.operation === "KYC_ADMIN_VIEW");
    expect(viewEntry).toBeDefined();
    expect(viewEntry?.params?.kycId).toBe(kycId);
  });

  // -------------------------------------------------------------------------
  // 8. Admin list – no PII in response
  // -------------------------------------------------------------------------

  it("admin list returns metadata without raw PII", async () => {
    await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const listRes = await request(app)
      .get("/kyc/admin/pending")
      .set("Authorization", "Bearer admin-token");

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBeGreaterThan(0);

    const item = listRes.body.data[0];
    // Hash present, raw ID absent
    expect(item.user_id_hash).toBeDefined();
    expect(item.user_id_hash).not.toBe(TEST_USER_ID);

    const bodyStr = JSON.stringify(listRes.body);
    expect(bodyStr).not.toContain("encrypted_data");
    expect(bodyStr).not.toContain("ciphertext");
    expect(bodyStr).not.toContain("jane@example.com");
    expect(bodyStr).not.toContain("12-3456789");
  });

  // -------------------------------------------------------------------------
  // 9. Rejection without reason → 400
  // -------------------------------------------------------------------------

  it("rejection without a reason returns 400 REASON_REQUIRED", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;

    const res = await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "reject" }); // no reason field

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("REASON_REQUIRED");
  });

  // -------------------------------------------------------------------------
  // 10. Validation – bad payload → 400
  // -------------------------------------------------------------------------

  it("submit with an invalid payload returns 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send({ entity_type: "business" }); // missing required fields

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  // -------------------------------------------------------------------------
  // 11. Unauthenticated user routes → 401
  // -------------------------------------------------------------------------

  it("user submit endpoint without auth returns 401", async () => {
    const res = await request(app).post("/kyc").send(BUSINESS_PAYLOAD);
    expect(res.status).toBe(401);
  });

  it("user status endpoint without auth returns 401", async () => {
    const res = await request(app).get("/kyc/status");
    expect(res.status).toBe(401);
  });

  // -------------------------------------------------------------------------
  // 12. No PII in audit log entries
  // -------------------------------------------------------------------------

  it("no PII appears in the audit log after a full lifecycle", async () => {
    const submitRes = await request(app)
      .post("/kyc")
      .set("Authorization", `Bearer ${TEST_USER_ID}`)
      .send(BUSINESS_PAYLOAD);

    const kycId = submitRes.body.id as string;

    await request(app)
      .post(`/kyc/admin/${kycId}/review`)
      .set("Authorization", "Bearer admin-token")
      .send({ decision: "approve" });

    const entries = auditService.getEntriesForTest();
    const auditStr = JSON.stringify(entries);

    // Raw PII values must not appear in log
    expect(auditStr).not.toContain("jane@example.com");
    expect(auditStr).not.toContain("12-3456789"); // tax_id
    expect(auditStr).not.toContain("+1-555-123-4567"); // phone
    expect(auditStr).not.toContain("Jane Doe"); // full_name
    expect(auditStr).not.toContain(TEST_USER_ID); // raw userId
  });
});
