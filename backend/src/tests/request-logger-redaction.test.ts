import express, { Request, Response } from "express";
import supertest from "supertest";

import {
  createRequestLogger,
  Logger,
  RequestLogEntry,
} from "../middleware/request-logger";
import { latencyTracker } from "../services/latencyTracker";

describe("request logger export download redaction", () => {
  let capturedEntries: RequestLogEntry[];
  let testApp: ReturnType<typeof express>;

  beforeEach(() => {
    latencyTracker.reset();
    capturedEntries = [];

    const logger: Logger = {
      info: (entry) => capturedEntries.push(entry),
      error: jest.fn(),
    };

    testApp = express();
    testApp.use(createRequestLogger(logger, { skipHealthCheck: false }));
    testApp.get(
      "/api/v1/exports/download/:token",
      (req: Request, res: Response) => {
        res.json({ token: req.params.token });
      }
    );
  });

  afterEach(() => {
    latencyTracker.reset();
  });

  it("redacts the export download token from both logged paths", async () => {
    const token = "signed-export-token-1";

    await supertest(testApp)
      .get(`/api/v1/exports/download/${token}`)
      .expect(200);

    expect(capturedEntries).toHaveLength(1);
    const entry = capturedEntries[0];
    expect(entry.path).toBe("/api/v1/exports/download/[REDACTED]");
    expect(entry.request.path).toBe("/api/v1/exports/download/[REDACTED]");
    expect(JSON.stringify(entry)).not.toContain(token);
  });

  it("groups different export tokens under one latency route key", async () => {
    const tokens = ["signed-export-token-1", "signed-export-token-2"];

    for (const token of tokens) {
      await supertest(testApp)
        .get(`/api/v1/exports/download/${token}`)
        .expect(200);
    }

    expect(latencyTracker.routeCount).toBe(1);
    const stats = latencyTracker.getStats();
    expect(stats.routes).toHaveLength(1);
    expect(stats.routes[0].route).toBe(
      "/api/v1/exports/download/:token"
    );
    expect(stats.routes[0].count).toBe(2);
  });
});
