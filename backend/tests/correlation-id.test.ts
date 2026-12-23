import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import {
  sanitizeCorrelationId,
  generateCorrelationId,
  withCorrelationId,
  getCorrelationId,
  getOrGenerateCorrelationId,
  createRequestContextMiddleware,
} from "../src/lib/requestContext";

describe("requestContext", () => {
  describe("sanitizeCorrelationId", () => {
    it("should accept valid ULID-style correlation IDs", () => {
      const validId = "01H9K4W2X8Y9Z0A1B2C3D4E5F6";
      expect(sanitizeCorrelationId(validId)).toBe(validId);
    });

    it("should accept alphanumeric with hyphens and underscrores", () => {
      const validId = "ABC-123_xyz-789";
      expect(sanitizeCorrelationId(validId)).toBe(validId);
    });

    it("should reject empty strings", () => {
      expect(sanitizeCorrelationId("")).toBeNull();
    });

    it("should reject strings with only whitespace", () => {
      expect(sanitizeCorrelationId("   ")).toBeNull();
    });

    it("should reject strings exceeding max length", () => {
      const tooLong = "a".repeat(129);
      expect(sanitizeCorrelationId(tooLong)).toBeNull();
    });

    it("should reject strings with special characters (log injection prevention)", () => {
      const malicious = "test\ninjection";
      expect(sanitizeCorrelationId(malicious)).toBeNull();
    });

    it("should reject strings with newlines", () => {
      const withNewline = "test\ntest";
      expect(sanitizeCorrelationId(withNewline)).toBeNull();
    });

    it("should reject strings with carriage returns", () => {
      const withCarriageReturn = "test\rtest";
      expect(sanitizeCorrelationId(withCarriageReturn)).toBeNull();
    });

    it("should reject strings with tabs", () => {
      const withTab = "test\ttest";
      expect(sanitizeCorrelationId(withTab)).toBeNull();
    });

    it("should reject strings with semicolons", () => {
      const withSemicolon = "test;test";
      expect(sanitizeCorrelationId(withSemicolon)).toBeNull();
    });

    it("should reject strings with pipe characters", () => {
      const withPipe = "test|test";
      expect(sanitizeCorrelationId(withPipe)).toBeNull();
    });

    it("should trim whitespace from valid IDs", () => {
      const withSpaces = "  ABC-123  ";
      expect(sanitizeCorrelationId(withSpaces)).toBe("ABC-123");
    });

    it("should return null for undefined input", () => {
      expect(sanitizeCorrelationId(undefined)).toBeNull();
    });

    it("should accept maximum length valid ID", () => {
      const maxLength = "a".repeat(128);
      expect(sanitizeCorrelationId(maxLength)).toBe(maxLength);
    });

    it("should reject IDs with spaces in the middle", () => {
      const withInternalSpace = "ABC 123";
      expect(sanitizeCorrelationId(withInternalSpace)).toBeNull();
    });
  });

  describe("generateCorrelationId", () => {
    it("should generate a ULID", () => {
      const id = generateCorrelationId();
      expect(id).toBeDefined();
      expect(typeof id).toBe("string");
      expect(id.length).toBe(26);
    });

    it("should generate unique IDs", () => {
      const id1 = generateCorrelationId();
      const id2 = generateCorrelationId();
      expect(id1).not.toBe(id2);
    });

    it("should generate valid ULID characters", () => {
      const id = generateCorrelationId();
      expect(id).toMatch(/^[A-Z0-9]+$/);
    });
  });

  describe("withCorrelationId", () => {
    it("should set correlation ID in context for synchronous function", () => {
      const testId = "test-correlation-id";
      let capturedId: string | null = null;

      withCorrelationId(testId, () => {
        capturedId = getCorrelationId();
      });

      expect(capturedId).toBe(testId);
    });

    it("should set correlation ID in context for async function", async () => {
      const testId = "async-correlation-id";
      let capturedId: string | null = null;

      await withCorrelationId(testId, async () => {
        await Promise.resolve();
        capturedId = getCorrelationId();
      });

      expect(capturedId).toBe(testId);
    });

    it("should return function result", () => {
      const testId = "test-id";
      const result = withCorrelationId(testId, () => {
        return "result-value";
      });

      expect(result).toBe("result-value");
    });

    it("should return async function result", async () => {
      const testId = "test-id";
      const result = await withCorrelationId(testId, async () => {
        return "async-result";
      });

      expect(result).toBe("async-result");
    });

    it("should isolate context between concurrent calls", async () => {
      const id1 = "context-1";
      const id2 = "context-2";

      const result1 = withCorrelationId(id1, async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return getCorrelationId();
      });

      const result2 = withCorrelationId(id2, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return getCorrelationId();
      });

      const [r1, r2] = await Promise.all([result1, result2]);

      expect(r1).toBe(id1);
      expect(r2).toBe(id2);
    });

    it("should not leak context after function completes", () => {
      const testId = "leak-test";
      
      withCorrelationId(testId, () => {
        expect(getCorrelationId()).toBe(testId);
      });

      expect(getCorrelationId()).toBeNull();
    });

    it("should handle nested contexts", () => {
      const outerId = "outer";
      const innerId = "inner";
      let capturedInner: string | null = null;
      let capturedOuter: string | null = null;

      withCorrelationId(outerId, () => {
        capturedOuter = getCorrelationId();
        
        withCorrelationId(innerId, () => {
          capturedInner = getCorrelationId();
        });
      });

      expect(capturedOuter).toBe(outerId);
      expect(capturedInner).toBe(innerId);
      expect(getCorrelationId()).toBeNull();
    });
  });

  describe("getCorrelationId", () => {
    it("should return null when no context is set", () => {
      expect(getCorrelationId()).toBeNull();
    });

    it("should return the correlation ID from context", () => {
      const testId = "test-id";
      withCorrelationId(testId, () => {
        expect(getCorrelationId()).toBe(testId);
      });
    });

    it("should return null after context is cleared", () => {
      const testId = "test-id";
      
      withCorrelationId(testId, () => {
        expect(getCorrelationId()).toBe(testId);
      });

      expect(getCorrelationId()).toBeNull();
    });

    it("should never throw and always return a generated ULID string for arbitrary context values", () => {
      // Deterministic failure boundary: an invalid/non-string ID passed to
      // withCorrelationId is replaced with a generated ULID (see runWithContext),
      // so getCorrelationId never propagates the corrupt value and never throws.
      const cases: Array<unknown> = [
        undefined,
        null,
        0,
        1,
        true,
        false,
        {},
        [],
        () => "x",
        NaN,
        Infinity,
        BigInt(1),
        Symbol("corr"),
      ];

      for (const value of cases) {
        const result = withCorrelationId(value as unknown as string, () => getCorrelationId());
        expect(typeof result).toBe("string");
        expect(result).not.toBe(value);
        expect(sanitizeCorrelationId(result)).toBe(result);
      }
    });

    it("should generate a ULID for an empty-string correlation ID", () => {
      const result = withCorrelationId("", () => getCorrelationId());
      expect(typeof result).toBe("string");
      expect(result.length).toBeGreaterThan(0);
      expect(sanitizeCorrelationId(result)).toBe(result);
    });

    it("should return the exact string value when the context is valid", () => {
      const id = "valid-correlation-id";
      withCorrelationId(id, () => {
        expect(getCorrelationId()).toBe(id);
      });
    });

    it("should remain deterministic across repeated calls within the same context", () => {
      const id = "deterministic-id";
      withCorrelationId(id, () => {
        for (let i = 0; i < 100; i++) {
          expect(getCorrelationId()).toBe(id);
        }
      });
    });

    it("should not leak a corrupted context into subsequent calls", () => {
      const inside = withCorrelationId(undefined as unknown as string, () => getCorrelationId());
      expect(typeof inside).toBe("string");
      expect(getCorrelationId()).toBeNull();
    });
  });

  describe("getOrGenerateCorrelationId", () => {
    it("should return existing correlation ID from context", () => {
      const testId = "existing-id";
      withCorrelationId(testId, () => {
        const result = getOrGenerateCorrelationId();
        expect(result).toBe(testId);
      });
    });

    it("should generate new ID when no context is set", () => {
      const result = getOrGenerateCorrelationId();
      expect(result).toBeDefined();
      expect(typeof result).toBe("string");
      expect(result.length).toBe(26);
    });

    it("should generate unique IDs when called without context", () => {
      const id1 = getOrGenerateCorrelationId();
      const id2 = getOrGenerateCorrelationId();
      expect(id1).not.toBe(id2);
    });

    it("should generate a new ID when the context is corrupted", () => {
      const result = withCorrelationId(7 as unknown as string, () => getOrGenerateCorrelationId());
      expect(typeof result).toBe("string");
      expect(result.length).toBe(26);
    });
  });

  describe("createRequestContextMiddleware", () => {
    it("should call next with correlation ID context when correlationId is set", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { correlationId: "test-id" };
      const res: any = {};
      const next = jest.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });

    it("should call next without context when correlationId is not set", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = {};
      const res: any = {};
      const next = jest.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });

    it("should use requestId as fallback when correlationId is not set", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { requestId: "request-id" };
      const res: any = {};
      const next = jest.fn();

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
    });

    it("should expose the correlation ID to downstream code within next()", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { correlationId: "middleware-test" };
      const res: any = {};
      let observed: string | null = null;
      const next = jest.fn(() => {
        observed = getCorrelationId();
      });

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(observed).toBe("middleware-test");
    });

    it("should not leak the context after next() returns", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { correlationId: "leak-test" };
      const res: any = {};
      const next = jest.fn();

      middleware(req, res, next);

      expect(getCorrelationId()).toBeNull();
    });

    it("should propagate errors thrown by next() and still tear down the context", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { correlationId: "error-test" };
      const res: any = {};
      const next = jest.fn(() => {
        throw new Error("downstream failure");
      });

      expect(() => middleware(req, res, next)).toThrow("downstream failure");
      expect(getCorrelationId()).toBeNull();
    });

    it("should not establish a context for an empty-string correlationId", () => {
      const middleware = createRequestContextMiddleware();
      const req: any = { correlationId: "" };
      const res: any = {};
      let observed: string | null = "not-set";
      const next = jest.fn(() => {
        observed = getCorrelationId();
      });

      middleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(observed).toBeNull();
    });
  });

  describe("context isolation with async operations", () => {
    it("should maintain context through Promise chains", async () => {
      const testId = "promise-chain-id";
      
      const result = await withCorrelationId(testId, async () => {
        return Promise.resolve()
          .then(() => getCorrelationId())
          .then((id) => id)
          .then((id) => Promise.resolve(id));
      });

      expect(result).toBe(testId);
    });

    it("should maintain context through setTimeout", async () => {
      const testId = "timeout-id";
      
      const result = await withCorrelationId(testId, async () => {
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve(getCorrelationId());
          }, 10);
        });
      });

      expect(result).toBe(testId);
    });

    it("should maintain context through async/await", async () => {
      const testId = "async-await-id";
      
      const result = await withCorrelationId(testId, async () => {
        await Promise.resolve();
        const id = getCorrelationId();
        await Promise.resolve();
        return id;
      });

      expect(result).toBe(testId);
    });

    it("should isolate context in parallel async operations", async () => {
      const results: string[] = [];

      const promise1 = withCorrelationId("id-1", async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        results.push(getCorrelationId()!);
      });

      const promise2 = withCorrelationId("id-2", async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        results.push(getCorrelationId()!);
      });

      const promise3 = withCorrelationId("id-3", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        results.push(getCorrelationId()!);
      });

      await Promise.all([promise1, promise2, promise3]);

      expect(results).toEqual(["id-3", "id-2", "id-1"]);
    });

    it("should not leak a corrupted context across await boundaries", async () => {
      const result = await withCorrelationId(undefined as unknown as string, async () => {
        await Promise.resolve();
        return getCorrelationId();
      });
      expect(typeof result).toBe("string");
      expect(sanitizeCorrelationId(result)).toBe(result);
      expect(getCorrelationId()).toBeNull();
    });
  });

  describe("security and edge cases", () => {
    it("should prevent log injection via newlines in correlation IDs", () => {
      const malicious = "test\nInjected Log Line";
      expect(sanitizeCorrelationId(malicious)).toBeNull();
    });

    it("should prevent log injection via carriage returns", () => {
      const malicious = "test\rInjected Log Line";
      expect(sanitizeCorrelationId(malicious)).toBeNull();
    });

    it("should prevent log injection via null bytes", () => {
      const malicious = "test\0Injected";
      expect(sanitizeCorrelationId(malicious)).toBeNull();
    });

    it("should reject correlation IDs with ANSI escape sequences", () => {
      const malicious = "test\x1b[31mInjected";
      expect(sanitizeCorrelationId(malicious)).toBeNull();
    });

    it("should handle very long valid correlation IDs", () => {
      const longValid = "a".repeat(128);
      expect(sanitizeCorrelationId(longValid)).toBe(longValid);
    });

    it("should reject correlation IDs just over the limit", () => {
      const justOver = "a".repeat(129);
      expect(sanitizeCorrelationId(justOver)).toBeNull();
    });
  });

  describe("sanitizeCorrelationId — extended failure-boundary coverage", () => {
    // ── Valid boundary inputs ─────────────────────────────────────────────────

    it("accepts single-character ID (minimum boundary)", () => {
      expect(sanitizeCorrelationId("a")).toBe("a");
    });

    it("accepts exactly 128-character ID (maximum boundary)", () => {
      const maxLen = "a".repeat(128);
      expect(sanitizeCorrelationId(maxLen)).toBe(maxLen);
    });

    it("rejects 129-character ID (one over boundary)", () => {
      expect(sanitizeCorrelationId("a".repeat(129))).toBeNull();
    });

    it("rejects 1000-character ID (far over boundary)", () => {
      expect(sanitizeCorrelationId("a".repeat(1000))).toBeNull();
    });

    it("trims and accepts padded valid ID", () => {
      expect(sanitizeCorrelationId("  ABC-123  ")).toBe("ABC-123");
    });

    it("rejects single space (trims to empty)", () => {
      expect(sanitizeCorrelationId(" ")).toBeNull();
    });

    // ── Non-string type coercions (runtime safety) ────────────────────────────

    it("rejects null without throwing", () => {
      expect(sanitizeCorrelationId(null)).toBeNull();
    });

    it("rejects number 0 without throwing", () => {
      expect(sanitizeCorrelationId(0)).toBeNull();
    });

    it("rejects positive number without throwing", () => {
      expect(sanitizeCorrelationId(12345)).toBeNull();
    });

    it("rejects NaN without throwing", () => {
      expect(sanitizeCorrelationId(NaN)).toBeNull();
    });

    it("rejects boolean true without throwing", () => {
      expect(sanitizeCorrelationId(true)).toBeNull();
    });

    it("rejects boolean false without throwing", () => {
      expect(sanitizeCorrelationId(false)).toBeNull();
    });

    it("rejects plain object without throwing", () => {
      expect(sanitizeCorrelationId({ id: "abc" })).toBeNull();
    });

    it("rejects array without throwing", () => {
      expect(sanitizeCorrelationId(["abc"])).toBeNull();
    });

    it("rejects Symbol without throwing", () => {
      expect(sanitizeCorrelationId(Symbol("id"))).toBeNull();
    });

    it("rejects function without throwing", () => {
      expect(sanitizeCorrelationId(() => "abc")).toBeNull();
    });

    // ── Additional log-injection / special character rejections ───────────────

    it("accepts dot characters", () => {
      expect(sanitizeCorrelationId("test.test")).toBe("test.test");
    });

    it("rejects forward slash", () => {
      expect(sanitizeCorrelationId("test/path")).toBeNull();
    });

    it("rejects at-sign", () => {
      expect(sanitizeCorrelationId("user@domain")).toBeNull();
    });

    it("rejects angle brackets (HTML injection)", () => {
      expect(sanitizeCorrelationId("<script>")).toBeNull();
    });

    it("rejects unicode outside ASCII", () => {
      expect(sanitizeCorrelationId("café")).toBeNull();
    });

    it("rejects emoji", () => {
      expect(sanitizeCorrelationId("id-🔑-key")).toBeNull();
    });

    it("rejects zero-width space (U+200B)", () => {
      expect(sanitizeCorrelationId("abc\u200Bdef")).toBeNull();
    });

    it("rejects right-to-left override (U+202E)", () => {
      expect(sanitizeCorrelationId("abc\u202Edef")).toBeNull();
    });

    it("rejects CRLF injection attempt", () => {
      expect(sanitizeCorrelationId("id\r\nX-Injected: evil")).toBeNull();
    });

    // ── Determinism sweep ─────────────────────────────────────────────────────

    it("is deterministic: same input always returns same output", () => {
      const inputs: unknown[] = [
        "valid-id", "bad\nid", "a".repeat(128), "a".repeat(129),
        "", " ", undefined, null, 0, true, { id: "x" },
      ];
      for (const input of inputs) {
        const r1 = sanitizeCorrelationId(input);
        const r2 = sanitizeCorrelationId(input);
        expect(r1).toBe(r2);
      }
    });

    // ── Concurrency: no shared state ─────────────────────────────────────────

    it("concurrent calls on different inputs do not cross-contaminate", async () => {
      const tasks: Array<[unknown, string | null]> = [
        ["valid-id", "valid-id"],
        ["bad\nid", null],
        ["a".repeat(128), "a".repeat(128)],
        ["a".repeat(129), null],
        [null, null],
        [undefined, null],
      ];
      const results = await Promise.all(
        tasks.map(([input]) => Promise.resolve(sanitizeCorrelationId(input)))
      );
      results.forEach((result, i) => {
        expect(result).toBe(tasks[i][1]);
      });
    });
  });
})
