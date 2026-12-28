import express from "express";
import supertest from "supertest";
import { rateLimitMiddleware, rateLimiter, strictRateLimitMiddleware, strictRateLimiter, createRateLimitMiddleware, RATE_LIMIT_POLICIES } from "../middleware/rate-limit";
import { setApiKeyVerifier } from "../middleware/api-key-auth";
import notificationRoutes from "../routes/v1/notifications";
import apiKeyRoutes from "../routes/v1/api-keys";
import { RateLimiterRes, RateLimiterMemory } from "rate-limiter-flexible";

describe("rate-limit configuration", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    // Reset points before each test
    rateLimiter.delete("test-ip");
    rateLimiter.delete("127.0.0.1");
    rateLimiter.delete("unknown");
    strictRateLimiter.delete("127.0.0.1");
  });

  afterEach(() => {
    jest.resetModules();
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("uses test-specific point budget in test env", async () => {
    process.env.NODE_ENV = "test";
    const { rateLimiter: importedLimiter } = await import("../middleware/rate-limit");
    expect((importedLimiter as any)._points).toBe(1000);
  });

  it("uses production/default point budget outside test env", async () => {
    process.env.NODE_ENV = "production";
    const { rateLimiter: importedLimiter } = await import("../middleware/rate-limit");
    expect((importedLimiter as any)._points).toBe(100);
  });
});

describe("rateLimitMiddleware integration", () => {
  let app: express.Express;

  beforeEach(() => {
    app = express();
    // Simulate IP
    app.use((req, res, next) => {
      Object.defineProperty(req, "ip", { value: "127.0.0.1", configurable: true });
      next();
    });
    app.use(rateLimitMiddleware);
    app.get("/test", (req, res) => res.json({ success: true }));
    
    // Reset limiter for the IP
    rateLimiter.delete("127.0.0.1");
  });

  it("adds rate limit headers to successful requests", async () => {
    const response = await supertest(app).get("/test");
    
    expect(response.status).toBe(200);
    expect(response.headers).toHaveProperty("x-ratelimit-limit");
    expect(response.headers).toHaveProperty("x-ratelimit-remaining");
    expect(response.headers).toHaveProperty("x-ratelimit-reset");
    expect(Number(response.headers["x-ratelimit-remaining"])).toBeLessThan(1000);
  });

  it("returns 429 when rate limit is exceeded", async () => {
    // Consume all points
    const limit = (rateLimiter as any)._points;
    
    // Create a proper RateLimiterRes instance
    const rejRes = new RateLimiterRes();
    (rejRes as any).msBeforeNext = 1500;
    (rejRes as any).remainingPoints = 0;
    (rejRes as any).consumedPoints = limit + 1;
    (rejRes as any).isFirstInDuration = false;

    const consumeSpy = jest.spyOn(rateLimiter, "consume");
    consumeSpy.mockRejectedValueOnce(rejRes);

    const response = await supertest(app).get("/test");
    
    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("2"); // 1500ms -> 2s
    expect(response.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(response.body.error.retryAfter).toBe(2);
    
    consumeSpy.mockRestore();
  });

  it("handles requests without an IP", async () => {
    const noIpApp = express();
    noIpApp.use((req, res, next) => {
      Object.defineProperty(req, "ip", { value: undefined });
      next();
    });
    noIpApp.use(rateLimitMiddleware);
    noIpApp.get("/test", (req, res) => res.json({ success: true }));

    const response = await supertest(noIpApp).get("/test");
    expect(response.status).toBe(200);
  });

  it("returns 500 when rate limiter throws an unexpected error", async () => {
    const consumeSpy = jest.spyOn(rateLimiter, "consume");
    consumeSpy.mockRejectedValueOnce(new Error("Unexpected error"));

    const response = await supertest(app).get("/test");
    
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("RATE_LIMIT_ERROR");
    
    consumeSpy.mockRestore();
  });

  it("applies strict rate limits to sensitive routes", async () => {
    const strictApp = express();
    strictApp.use(strictRateLimitMiddleware);
    strictApp.get("/sensitive", (req, res) => res.json({ success: true }));

    // Mock strict limiter rejection
    const rejRes = new RateLimiterRes();
    (rejRes as any).msBeforeNext = 300000;
    
    const consumeSpy = jest.spyOn(strictRateLimiter, "consume");
    consumeSpy.mockRejectedValueOnce(rejRes);

    const response = await supertest(strictApp).get("/sensitive");
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe("STRICT_RATE_LIMIT_EXCEEDED");
    
    consumeSpy.mockRestore();
  });

  it("allows requests through custom limiter when points are available", async () => {
    const customLimiter = new RateLimiterMemory({ points: 10, duration: 60 });
    const customMiddleware = createRateLimitMiddleware(customLimiter);
    const customApp = express();
    customApp.use(customMiddleware);
    customApp.get("/custom", (req, res) => res.json({ success: true }));

    const response = await supertest(customApp).get("/custom");
    expect(response.status).toBe(200);
    expect(response.headers).toHaveProperty("x-ratelimit-limit");
  });

  it("calls next() in custom limiter when an unexpected error occurs", async () => {
    const customLimiter = new RateLimiterMemory({ points: 10, duration: 60 });
    const customMiddleware = createRateLimitMiddleware(customLimiter);
    const customApp = express();
    customApp.use(customMiddleware);
    customApp.get("/custom", (req, res) => res.json({ success: true }));

    const consumeSpy = jest.spyOn(customLimiter, "consume");
    consumeSpy.mockRejectedValueOnce(new Error("Unexpected"));

    const response = await supertest(customApp).get("/custom");
    expect(response.status).toBe(200); // Should fall back to next()
    
    consumeSpy.mockRestore();
  });

  it("ignores X-Forwarded-For and falls back to socket address or unknown in custom limiter", async () => {
    const customLimiter = new RateLimiterMemory({ points: 10, duration: 60 });
    const consumeSpy = jest.spyOn(customLimiter, "consume");
    const customMiddleware = createRateLimitMiddleware(customLimiter);
    const app = express();
    app.use((req, res, next) => {
      Object.defineProperty(req, "ip", { value: undefined, configurable: true });
      next();
    });
    app.use(customMiddleware);
    app.get("/test", (req, res) => res.json({ success: true }));

    try {
      const res1 = await supertest(app).get("/test").set("X-Forwarded-For", "1.1.1.1");
      expect(res1.status).toBe(200);
      expect(consumeSpy).not.toHaveBeenCalledWith("1.1.1.1");

      const res2 = await supertest(app).get("/test");
      expect(res2.status).toBe(200);
    } finally {
      consumeSpy.mockRestore();
    }
  });
});

describe("app trust proxy and x-simulate-no-ip hardening", () => {
  it("configures trust proxy to loopback by default and ignores spoofed X-Forwarded-For hops", async () => {
    const { default: mainApp } = await import("../app");
    expect(mainApp.get("trust proxy")).toBe("loopback");

    const consumeSpy = jest.spyOn(rateLimiter, "consume");
    try {
      await supertest(mainApp)
        .get("/health")
        .set("X-Forwarded-For", "198.51.100.1, 203.0.113.5");

      expect(consumeSpy).toHaveBeenCalledWith("203.0.113.5");
      expect(consumeSpy).not.toHaveBeenCalledWith("198.51.100.1");
    } finally {
      consumeSpy.mockRestore();
      rateLimiter.delete("203.0.113.5");
    }
  });

  it("does not treat x-simulate-no-ip header as special", async () => {
    const { default: mainApp } = await import("../app");

    const consumeSpy = jest.spyOn(rateLimiter, "consume");
    try {
      await supertest(mainApp)
        .get("/health")
        .set("x-simulate-no-ip", "1");

      expect(consumeSpy).toHaveBeenCalled();
      const keyUsed = consumeSpy.mock.calls[0][0];
      expect(keyUsed).not.toBe("unknown");
      expect(keyUsed).toBeDefined();
    } finally {
      consumeSpy.mockRestore();
    }
  });
});

describe("strictRateLimitMiddleware route wiring", () => {
  const TEST_IP = "198.51.100.42";
  const VALID_USER_ID = "GB43KVROR7TFJ6KAPCYRF2FJROTZAH4FHLTJLPWX4DRZCC5NASLGITR6";
  let originalPoints: number;

  const buildApp = () => {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      Object.defineProperty(req, "ip", { value: TEST_IP, configurable: true });
      next();
    });
    testApp.use("/api/v1/notifications", notificationRoutes);
    testApp.use("/api/v1/api-keys", apiKeyRoutes);
    return testApp;
  };

  beforeEach(() => {
    originalPoints = (strictRateLimiter as any)._points;
    (strictRateLimiter as any)._points = 5;
    strictRateLimiter.delete(TEST_IP);
  });

  afterEach(() => {
    (strictRateLimiter as any)._points = originalPoints;
    strictRateLimiter.delete(TEST_IP);
    setApiKeyVerifier(null);
  });

  it("names all six strict-rate-limited routes in RATE_LIMIT_POLICIES.strict.scope", () => {
    const scope = RATE_LIMIT_POLICIES.strict.scope;
    expect(scope).toContain("/notifications/preferences/:userId/email/verify");
    expect(scope).toContain("/notifications/preferences/:userId/verify");
    expect(scope).toContain("/notifications/unsubscribe/:userId");
    expect(scope).toContain("POST /api/v1/api-keys");
    expect(scope).toContain("/api-keys/:id/rotate");
    expect(scope).toContain("/api-keys/:id/rotate-signing-secret");
  });

  it("returns 429 STRICT_RATE_LIMIT_EXCEEDED with Retry-After on the 6th rapid request to a notification token route", async () => {
    const testApp = buildApp();
    const path = `/api/v1/notifications/preferences/${VALID_USER_ID}/email/verify`;

    for (let i = 0; i < 5; i++) {
      const res = await supertest(testApp).post(path).send({});
      expect(res.status).toBe(403);
    }

    const blocked = await supertest(testApp).post(path).send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("STRICT_RATE_LIMIT_EXCEEDED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("returns 429 STRICT_RATE_LIMIT_EXCEEDED with Retry-After on the 6th rapid authenticated request to an API key minting route", async () => {
    setApiKeyVerifier(async (key) =>
      key === "qlx_test-admin-key"
        ? ({
            id: "admin-key-id",
            prefix: "qlx_test",
            name: "admin",
            scopes: ["admin:keys"],
            created_by: "admin",
            created_at: new Date().toISOString(),
            last_used_at: null,
            expires_at: null,
            revoked: false,
            signing_secret_hash: null,
            prev_signing_secret_hash: null,
            prev_secret_expires_at: null,
            ownerId: "admin",
            permissions: ["admin:keys"],
            status: "active",
            version: 1,
            createdAt: Date.now(),
            revokedAt: null,
            revokedBy: null,
          })
        : null
    );

    const testApp = buildApp();

    // Unauthenticated request is rejected cheaply before hitting the strict limiter
    const unauth = await supertest(testApp).post("/api/v1/api-keys").send({});
    expect(unauth.status).toBe(401);

    // 5 authenticated requests are allowed through to the handler (400 invalid body)
    for (let i = 0; i < 5; i++) {
      const res = await supertest(testApp)
        .post("/api/v1/api-keys")
        .set("Authorization", "Bearer qlx_test-admin-key")
        .send({});
      expect(res.status).not.toBe(429);
    }

    // 6th authenticated request is blocked by strictRateLimitMiddleware
    const blocked = await supertest(testApp)
      .post("/api/v1/api-keys")
      .set("Authorization", "Bearer qlx_test-admin-key")
      .send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("STRICT_RATE_LIMIT_EXCEEDED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });
});
