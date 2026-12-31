/**
 * Error Envelope Contract Test
 *
 * This test suite validates that every 4xx/5xx error response across all v1 routers
 * conforms to the standardized error envelope:
 * { error: { message: string, code: string, request_id: string, details?: unknown } }
 *
 * It also verifies that the request_id matches the X-Request-Id response header.
 */

import request from "supertest";
import express from "express";
import { z } from "zod";
import app from "../app";
import { loadSpec, OpenApiSpec } from "./spec-loader";

// Error envelope schema that all error responses must match
const ERROR_ENVELOPE_SCHEMA = z.object({
  error: z.object({
    message: z.string(),
    code: z.string(),
    request_id: z.string().min(1),
    details: z.unknown().optional(),
  }),
});

// Test cases: each defines a route and how to trigger an error
interface ErrorTestCase {
  name: string;
  method: "get" | "post" | "put" | "delete" | "patch";
  path: string;
  // Optional: body to send for POST/PUT/PATCH
  body?: unknown;
  // Optional: query parameters
  query?: Record<string, string>;
  // Optional: headers to send
  headers?: Record<string, string>;
  // Expected status code
  expectedStatus: number;
  // Expected error code (optional, for stricter validation)
  expectedCode?: string;
  // Setup function to create the error condition (optional)
  setup?: () => Promise<void> | void;
}

// Representative error-triggering requests per router
const ERROR_TEST_CASES: ErrorTestCase[] = [
  // --- Invoices ---
  {
    name: "GET /invoices - invalid business param",
    method: "get",
    path: "/api/v1/invoices",
    query: { business: "INVALID_ADDRESS" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "GET /invoices - invalid status value",
    method: "get",
    path: "/api/v1/invoices",
    query: { status: "InvalidStatus" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "GET /invoices/:id - unknown invoice",
    method: "get",
    path: "/api/v1/invoices/0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
    expectedStatus: 404,
    expectedCode: "INVOICE_NOT_FOUND",
  },
  {
    name: "GET /invoices/:id - non-hex invoice ID",
    method: "get",
    path: "/api/v1/invoices/not-a-hex-id",
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "POST /invoices - missing body",
    method: "post",
    path: "/api/v1/invoices",
    body: {},
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },

  // --- Bids ---
  {
    name: "GET /bids - missing invoice_id",
    method: "get",
    path: "/api/v1/bids",
    expectedStatus: 400,
    expectedCode: "MISSING_REQUIRED_FIELD",
  },
  {
    name: "GET /bids - non-hex invoice_id",
    method: "get",
    path: "/api/v1/bids",
    query: { invoice_id: "not-hex" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "POST /bids - unauthenticated",
    method: "post",
    path: "/api/v1/bids",
    body: {
      invoice_id: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      bid_amount: "1000000",
      expected_return: "1500000",
      expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
    },
    expectedStatus: 401,
    expectedCode: "UNAUTHORIZED",
  },
  {
    name: "GET /bids/:invoiceId/best - no best bid",
    method: "get",
    path: "/api/v1/bids/0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef/best",
    expectedStatus: 404,
    expectedCode: "BEST_BID_NOT_FOUND",
  },
  {
    name: "GET /bids/:bidId - unauthenticated",
    method: "get",
    path: "/api/v1/bids/0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
    expectedStatus: 401,
    expectedCode: "UNAUTHORIZED",
  },

  // --- Settlements ---
  {
    name: "GET /settlements - invalid cursor",
    method: "get",
    path: "/api/v1/settlements",
    query: { cursor: "invalid-cursor" },
    expectedStatus: 400,
    expectedCode: "INVALID_PAGINATION",
  },
  {
    name: "GET /settlements/:id - unknown settlement",
    method: "get",
    path: "/api/v1/settlements/0xdeadbeef",
    expectedStatus: 404,
    expectedCode: "SETTLEMENT_NOT_FOUND",
  },

  // --- Portfolio ---
  {
    name: "GET /portfolio - unauthenticated",
    method: "get",
    path: "/api/v1/portfolio",
    expectedStatus: 401,
    expectedCode: "UNAUTHORIZED",
  },

  // --- Disputes ---
  {
    name: "GET /invoices/:id/disputes - non-hex invoice ID",
    method: "get",
    path: "/api/v1/invoices/not-hex/disputes",
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },

  // --- Monitoring (admin) ---
  {
    name: "POST /admin/monitoring/webhook - invalid payload",
    method: "post",
    path: "/api/v1/admin/monitoring/webhook",
    headers: { "X-API-Key": "test-key" },
    body: { payload: {} },
    expectedStatus: 400,
    expectedCode: "INVALID_WEBHOOK_PAYLOAD",
  },
  {
    name: "POST /admin/monitoring/webhook - empty type",
    method: "post",
    path: "/api/v1/admin/monitoring/webhook",
    headers: { "X-API-Key": "test-key" },
    body: { type: "", payload: {} },
    expectedStatus: 400,
    expectedCode: "INVALID_WEBHOOK_PAYLOAD",
  },
  {
    name: "POST /admin/monitoring/webhook/:id/success - missing ID",
    method: "post",
    path: "/api/v1/admin/monitoring/webhook//success",
    headers: { "X-API-Key": "test-key" },
    body: {},
    expectedStatus: 400,
    expectedCode: "MISSING_WEBHOOK_ID",
  },
  {
    name: "POST /admin/monitoring/webhook/:id/fail - missing ID",
    method: "post",
    path: "/api/v1/admin/monitoring/webhook//fail",
    headers: { "X-API-Key": "test-key" },
    body: {},
    expectedStatus: 400,
    expectedCode: "MISSING_WEBHOOK_ID",
  },

  // --- Reconciliation ---
  {
    name: "GET /reconciliation/reports - invalid limit",
    method: "get",
    path: "/api/v1/reconciliation/reports",
    query: { limit: "invalid" },
    expectedStatus: 400,
    expectedCode: "INVALID_LIMIT",
  },
  {
    name: "GET /reconciliation/reports - invalid cursor",
    method: "get",
    path: "/api/v1/reconciliation/reports",
    query: { cursor: "invalid" },
    expectedStatus: 400,
    expectedCode: "INVALID_CURSOR",
  },
  {
    name: "POST /reconciliation/backfill - no report",
    method: "post",
    path: "/api/v1/reconciliation/backfill",
    expectedStatus: 400,
    expectedCode: "NO_DRIFT_REPORT",
  },

  // --- Webhooks ---
  {
    name: "POST /webhooks/subscribers - missing subscriber_id",
    method: "post",
    path: "/api/v1/webhooks/subscribers",
    body: {},
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "GET /webhooks/subscribers/:id - unknown subscriber",
    method: "get",
    path: "/api/v1/webhooks/subscribers/UNKNOWN_SUBSCRIBER",
    expectedStatus: 404,
    expectedCode: "SUBSCRIBER_NOT_FOUND",
  },

  // --- Auth ---
  {
    name: "POST /auth/challenge - invalid address",
    method: "post",
    path: "/api/v1/auth/challenge",
    body: { address: "INVALID" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },
  {
    name: "POST /auth/session - missing signature",
    method: "post",
    path: "/api/v1/auth/session",
    body: { address: "GB43KVROR7TFJ6KAPCYRF2FJROTZAH4FHLTJLPWX4DRZCC5NASLGITR6" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },

  // --- Exports ---
  {
    name: "POST /exports/generate - unauthenticated",
    method: "post",
    path: "/api/v1/exports/generate",
    body: { type: "invoices" },
    expectedStatus: 401,
    expectedCode: "UNAUTHORIZED",
  },

  // --- KYC ---
  {
    name: "POST /kyc - invalid payload",
    method: "post",
    path: "/api/v1/kyc",
    body: { invalid: "data" },
    expectedStatus: 400,
    expectedCode: "VALIDATION_ERROR",
  },

  // --- Health (should not error, but included for completeness) ---
  {
    name: "GET /health - success",
    method: "get",
    path: "/api/v1/health",
    expectedStatus: 200,
    // No error expected, just verify it doesn't return error envelope
  },
];

let spec: OpenApiSpec;

beforeAll(() => {
  process.env.NODE_ENV = "test";
  process.env.SKIP_API_KEY_AUTH = "true";
  process.env.TEST_ACTOR = "test-actor";
  spec = loadSpec();
});

afterAll(() => {
  delete process.env.SKIP_API_KEY_AUTH;
  delete process.env.TEST_ACTOR;
});

describe("Error Envelope Contract - All v1 Routers", () => {
  for (const testCase of ERROR_TEST_CASES) {
    // Skip success cases
    if (testCase.expectedStatus >= 200 && testCase.expectedStatus < 300) {
      it(`${testCase.method.toUpperCase()} ${testCase.path} - returns success (not error envelope)`, async () => {
        const req = request(app)[testCase.method](testCase.path);

        if (testCase.query) {
          req.query(testCase.query);
        }
        if (testCase.body !== undefined) {
          req.send(testCase.body);
        }
        if (testCase.headers) {
          req.set(testCase.headers);
        }

        const res = await req.expect(testCase.expectedStatus);

        // Success responses should NOT match the error envelope
        expect(res.body).not.toHaveProperty("error");
      });
      continue;
    }

    it(`${testCase.method.toUpperCase()} ${testCase.path} - returns standardized error envelope`, async () => {
      // Run setup if provided
      if (testCase.setup) {
        await testCase.setup();
      }

      const req = request(app)[testCase.method](testCase.path);

      if (testCase.query) {
        req.query(testCase.query);
      }
      if (testCase.body !== undefined) {
        req.send(testCase.body);
      }
      if (testCase.headers) {
        req.set(testCase.headers);
      }

      const res = await req.expect(testCase.expectedStatus);

      // 1. Validate against the error envelope schema
      const parseResult = ERROR_ENVELOPE_SCHEMA.safeParse(res.body);
      expect(parseResult.success).toBe(true);

      if (!parseResult.success) {
        console.error("Error envelope validation failed:", parseResult.error.format());
        console.error("Response body:", JSON.stringify(res.body, null, 2));
      }

      const envelope = parseResult.data!.error;

      // 2. Verify request_id is present and non-empty
      expect(envelope.request_id).toBeDefined();
      expect(typeof envelope.request_id).toBe("string");
      expect(envelope.request_id.length).toBeGreaterThan(0);

      // 3. Verify request_id matches X-Request-Id header
      const headerRequestId = res.headers["x-request-id"];
      expect(headerRequestId).toBeDefined();
      expect(envelope.request_id).toBe(headerRequestId);

      // 4. Verify no stack trace leakage
      expect(envelope).not.toHaveProperty("stack");
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toMatch(/at Object\.<anonymous>/);
      expect(bodyStr).not.toMatch(/\.ts:\d+:\d+/);

      // 5. Verify expected error code if specified
      if (testCase.expectedCode) {
        expect(envelope.code).toBe(testCase.expectedCode);
      }

      // 6. Validate against OpenAPI spec if schema exists for this endpoint/status
      if (spec) {
        const pathKey = testCase.path.replace(/\/api\/v1/, "");
        const method = testCase.method;
        const statusCode = testCase.expectedStatus.toString();

        if (spec.paths?.[pathKey]?.[method]?.responses?.[statusCode]?.content?.["application/json"]?.schema) {
          const validationErrors = validateResponseBody(
            spec,
            method,
            pathKey,
            testCase.expectedStatus,
            res.body
          );
          // Only log errors, don't fail on spec drift - this test is about the envelope contract
          if (validationErrors.length > 0) {
            console.warn(`OpenAPI validation warnings for ${method.toUpperCase()} ${pathKey} ${statusCode}:`, validationErrors);
          }
        }
      }
    });
  }
});

// Helper to validate response against OpenAPI spec (copied from openapi-contract.test.ts)
function validateResponseBody(
  spec: OpenApiSpec,
  method: string,
  path: string,
  status: number,
  body: unknown
): string[] {
  try {
    const operation = spec.paths?.[path]?.[method];
    if (!operation) return [`Path ${path} not found in spec for ${method}`];

    const response = operation.responses?.[status.toString()];
    if (!response) return [`Status ${status} not documented for ${method} ${path}`];

    const content = response.content?.["application/json"];
    if (!content?.schema) return []; // No schema to validate against

    const schema = content.schema;
    const result = validateAgainstSchema(body, schema, spec);
    return result.errors;
  } catch (e) {
    return [`Validation error: ${e}`];
  }
}

// Simple schema validator (copied from spec-loader)
function validateAgainstSchema(
  data: unknown,
  schema: any,
  spec: OpenApiSpec,
  path = ""
): { errors: string[] } {
  const errors: string[] = [];

  function checkType(value: unknown, expectedType: string, propPath: string) {
    if (expectedType === "string" && typeof value !== "string") {
      errors.push(`${propPath}: expected string, got ${typeof value}`);
    } else if (expectedType === "number" && typeof value !== "number") {
      errors.push(`${propPath}: expected number, got ${typeof value}`);
    } else if (expectedType === "boolean" && typeof value !== "boolean") {
      errors.push(`${propPath}: expected boolean, got ${typeof value}`);
    } else if (expectedType === "object" && (value === null || typeof value !== "object" || Array.isArray(value))) {
      errors.push(`${propPath}: expected object, got ${typeof value}`);
    } else if (expectedType === "array" && !Array.isArray(value)) {
      errors.push(`${propPath}: expected array, got ${typeof value}`);
    }
  }

  function validateObject(obj: any, sch: any, propPath: string) {
    if (sch.required) {
      for (const req of sch.required) {
        if (!(req in obj)) {
          errors.push(`${propPath}.${req}: required but missing`);
        }
      }
    }

    if (sch.properties) {
      for (const [key, propSchema] of Object.entries(sch.properties)) {
        if (key in obj) {
          validateValue(obj[key], propSchema, `${propPath}.${key}`);
        }
      }
    }
  }

  function validateValue(value: any, sch: any, propPath: string) {
    if (sch.$ref) {
      const refName = sch.$ref.replace("#/components/schemas/", "");
      const refSchema = spec.components?.schemas?.[refName];
      if (refSchema) {
        validateValue(value, refSchema, propPath);
      }
      return;
    }

    if (sch.type) {
      if (Array.isArray(sch.type)) {
        // Union type - check if any matches
        const matched = sch.type.some((t: string) => {
          try {
            checkType(value, t, propPath);
            return true;
          } catch {
            return false;
          }
        });
        if (!matched) {
          errors.push(`${propPath}: value does not match any of ${sch.type.join(", ")}`);
        }
      } else if (sch.type === "object") {
        validateObject(value, sch, propPath);
      } else if (sch.type === "array") {
        if (!Array.isArray(value)) {
          errors.push(`${propPath}: expected array`);
        } else if (sch.items) {
          value.forEach((item, i) => validateValue(item, sch.items, `${propPath}[${i}]`));
        }
      } else {
        checkType(value, sch.type, propPath);
      }
    }
  }

  if (schema.$ref) {
    const refName = schema.$ref.replace("#/components/schemas/", "");
    const refSchema = spec.components?.schemas?.[refName];
    if (refSchema) {
      validateValue(data, refSchema, path);
    }
  } else {
    validateValue(data, schema, path);
  }

  return { errors };
}
