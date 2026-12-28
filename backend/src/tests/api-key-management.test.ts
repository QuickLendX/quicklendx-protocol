import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import request from "supertest";
import app from "../app";
import { apiKeyService } from "../services/api-key-service";
import { auditLogService } from "../services/audit-log";
import { getDatabase, closeDatabase } from "../lib/database";
import v6 from "../migrations/v008_create_api_keys";
import v10 from "../migrations/v014_add_api_key_rotation";
import v11 from "../migrations/v015_add_signing_secret_hash";
import v13 from "../migrations/v013_api_key_versions";
import type { MigrationContext } from "../lib/migrations/types";

// Unrelated upstream reconciliation code has duplicate declarations. Keep the
// real app/v1 mounting and all API-key middleware, controllers and SQLite code.
jest.mock("../routes/v1/reconciliation", () => ({ __esModule: true, default: require("express").Router() }));

let admin: string;
let securityAdmin: string;
beforeAll(async () => {
  process.env.DATABASE_PATH = ":memory:";
  const ctx = { db: { exec: async (sql: string) => { getDatabase().exec(sql); return []; } } } as MigrationContext;
  for (const migration of [v6, v10, v11, v13]) await migration.up(ctx);
  admin = (await apiKeyService.createApiKey({ name: "admin", scopes: ["admin:keys"], created_by: "admin" })).plaintext_key;
  securityAdmin = (await apiKeyService.createApiKey({ name: "security-admin", scopes: ["admin:*"], created_by: "security-admin" })).plaintext_key;
});
afterAll(async () => { await new Promise(resolve => setImmediate(resolve)); closeDatabase(); });

describe("mounted API key management routes", () => {
  it("discovers scopes publicly and rejects unauthenticated writes", async () => {
    await request(app).get("/api/v1/api-keys/scopes").expect(200);
    await request(app).post("/api/v1/api-keys").send({ name: "ci", scopes: ["read:invoices"] }).expect(401);
  });
  it("creates with an admin key, derives ownership, and never exposes hashes on reads", async () => {
    const created = await request(app).post("/api/v1/api-keys").auth(admin, { type: "bearer" })
      .send({ name: "ci", scopes: ["read:invoices"], created_by: "spoofed" }).expect(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    expect(created.headers.pragma).toBe("no-cache");
    const key = created.body.data;
    expect(key.plaintext_key).toMatch(/^qlx_/);
    expect(key.created_by).toBe("admin");
    expect(JSON.stringify(created.body)).not.toContain("_hash");
    const rotated = await request(app).post(`/api/v1/api-keys/${key.id}/rotate`)
      .auth(admin, { type: "bearer" }).send({}).expect(200);
    expect(rotated.headers["cache-control"]).toBe("no-store");
    expect(rotated.headers.pragma).toBe("no-cache");
    const signingSecret = await request(app).post(`/api/v1/api-keys/${key.id}/rotate-signing-secret`)
      .auth(securityAdmin, { type: "bearer" }).send({}).expect(200);
    expect(signingSecret.headers["cache-control"]).toBe("no-store");
    expect(signingSecret.headers.pragma).toBe("no-cache");
    const read = await request(app).get(`/api/v1/api-keys/${key.id}`).auth(admin, { type: "bearer" }).expect(200);
    expect(JSON.stringify(read.body)).not.toMatch(/plaintext|_hash/);
    const list = await request(app).get("/api/v1/api-keys").auth(admin, { type: "bearer" }).expect(200);
    expect(JSON.stringify(list.body)).not.toMatch(/plaintext|_hash/);
    await request(app).post("/api/v1/api-keys").auth(key.plaintext_key, { type: "bearer" })
      .send({ name: "no", scopes: ["admin:keys"] }).expect(403);
    const first = await request(app).post(`/api/v1/api-keys/${key.id}/revoke`).auth(admin, { type: "bearer" }).send({}).expect(200);
    const second = await request(app).post(`/api/v1/api-keys/${key.id}/revoke`).auth(admin, { type: "bearer" }).send({}).expect(200);
    expect(second.body.data.revokedAt).toBe(first.body.data.revokedAt);
    expect(await apiKeyService.verifyApiKey(key.plaintext_key)).toBeNull();
  });

  it("blocks privilege escalation when an admin:keys caller requests admin:* or uncovered scopes", async () => {
    const adminRecord = (await apiKeyService.verifyApiKey(admin))!;
    const denied = await request(app).post("/api/v1/api-keys").auth(admin, { type: "bearer" })
      .send({ name: "escalated", scopes: ["admin:*"] }).expect(403);
    expect(denied.body.error.code).toBe("FORBIDDEN");
    expect(denied.body.error.disallowed_scopes).toEqual(["admin:*"]);

    const deniedWrite = await request(app).post("/api/v1/api-keys").auth(admin, { type: "bearer" })
      .send({ name: "escalated-write", scopes: ["write:*"] }).expect(403);
    expect(deniedWrite.body.error.code).toBe("FORBIDDEN");
    expect(deniedWrite.body.error.disallowed_scopes).toEqual(["write:*"]);

    // Flush async audit log writes and confirm denial is recorded without key material.
    await new Promise(resolve => setImmediate(resolve));
    const logs = auditLogService.getLogsForKey(adminRecord.id);
    const denialEntry = logs.find((entry) => {
      if (!entry.metadata) return false;
      const meta = JSON.parse(entry.metadata);
      return meta.outcome === "denied" && Array.isArray(meta.disallowed_scopes) && meta.disallowed_scopes.includes("admin:*");
    });
    expect(denialEntry).toBeDefined();
    expect(JSON.stringify(denialEntry)).not.toContain(admin);
    expect(JSON.stringify(denialEntry)).not.toMatch(/key_hash|signing_secret/i);
  });

  it("allows an admin:keys caller to create read:invoices keys and an admin:* caller to create any valid scopes", async () => {
    const readKey = await request(app).post("/api/v1/api-keys").auth(admin, { type: "bearer" })
      .send({ name: "reader", scopes: ["read:invoices"] }).expect(201);
    expect(readKey.body.data.scopes).toEqual(["read:invoices"]);

    const superKey = await request(app).post("/api/v1/api-keys").auth(securityAdmin, { type: "bearer" })
      .send({ name: "full-admin", scopes: ["admin:*", "write:*", "read:invoices"] }).expect(201);
    expect(superKey.body.data.scopes).toEqual(["admin:*", "write:*", "read:invoices"]);

    const superAdminOnly = await request(app).post("/api/v1/api-keys").auth(securityAdmin, { type: "bearer" })
      .send({ name: "root-clone", scopes: ["admin:*"] }).expect(201);
    expect(superAdminOnly.body.data.scopes).toEqual(["admin:*"]);
  });
});
