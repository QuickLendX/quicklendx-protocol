import express, { Request, Response } from "express";
import request from "supertest";
import {
  applyCacheHeaders,
  isNotModified,
} from "../src/middleware/cache-headers";

describe("conditional cache validation", () => {
  const etag = '"body-hash"';
  const lastModified = new Date("2026-09-29T08:00:00.000Z");

  const requestWithHeaders = (headers: Record<string, string>) =>
    ({ headers }) as unknown as Request;

  it("matches an ETag from a comma-separated If-None-Match header", () => {
    expect(
      isNotModified(
        requestWithHeaders({ "if-none-match": '"older", "body-hash"' }),
        etag,
        lastModified
      )
    ).toBe(true);
  });

  it("does not match a stale ETag or an invalid date", () => {
    expect(
      isNotModified(
        requestWithHeaders({ "if-none-match": '"older"' }),
        etag,
        lastModified
      )
    ).toBe(false);
    expect(
      isNotModified(
        requestWithHeaders({ "if-modified-since": "not a date" }),
        etag,
        lastModified
      )
    ).toBe(false);
  });

  it("matches a wildcard and an unmodified timestamp", () => {
    expect(
      isNotModified(requestWithHeaders({ "if-none-match": "*" }), etag, null)
    ).toBe(true);
    expect(
      isNotModified(
        requestWithHeaders({ "if-modified-since": lastModified.toUTCString() }),
        etag,
        lastModified
      )
    ).toBe(true);
  });
});

describe("tenant-scoped cache policy", () => {
  const makeApp = (authenticated: boolean) => {
    const app = express();
    app.get("/resource", (req: Request, res: Response) => {
      if (authenticated) {
        req.apiKey = { created_by: "tenant-a" } as any;
      }

      const body = { tenant: authenticated ? "tenant-a" : "public" };
      applyCacheHeaders(req, res, {
        cacheControl: "public, max-age=10, stale-while-revalidate=30",
        body,
      });
      res.json(body);
    });
    return app;
  };

  it("marks authenticated representations private and varies on Authorization", async () => {
    const res = await request(makeApp(true)).get("/resource");

    expect(res.headers["cache-control"]).toBe(
      "private, max-age=10, stale-while-revalidate=30"
    );
    expect(res.headers.vary).toBe("Accept-Encoding, Authorization");
  });

  it("keeps unauthenticated marketplace representations public", async () => {
    const res = await request(makeApp(false)).get("/resource");

    expect(res.headers["cache-control"]).toBe(
      "public, max-age=10, stale-while-revalidate=30"
    );
    expect(res.headers.vary).toBe("Accept-Encoding");
  });
});
