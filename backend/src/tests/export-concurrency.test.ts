import { EventEmitter } from "events";
import { Readable, Writable } from "stream";
import { Request, Response, NextFunction } from "express";
import { exportConcurrencyService } from "../services/exportConcurrency";
import {
  createDownloadExportHandler,
  DownloadExportDependencies,
} from "../controllers/v1/exports";
import { ExportError, ExportErrorCode, ExportFormat } from "../services/exportService";

describe("ExportConcurrencyService", () => {
  beforeEach(() => {
    exportConcurrencyService.reset();
  });

  it("should allow acquiring slots up to the limit", () => {
    const key = "test-key-1";
    expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(false);
  });

  it("should release slots correctly", () => {
    const key = "test-key-2";
    exportConcurrencyService.tryAcquire(key);
    exportConcurrencyService.tryAcquire(key);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(false);

    exportConcurrencyService.release(key);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
  });

  it("should track active counts correctly", () => {
    const key = "test-key-3";
    expect(exportConcurrencyService.getActiveCount(key)).toBe(0);
    exportConcurrencyService.tryAcquire(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(1);
    exportConcurrencyService.tryAcquire(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(2);
    exportConcurrencyService.release(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(1);
    exportConcurrencyService.release(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(0);
  });

  it("should handle multiple keys independently", () => {
    const key1 = "test-key-4";
    const key2 = "test-key-5";
    
    expect(exportConcurrencyService.tryAcquire(key1)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key1)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key1)).toBe(false);
    
    expect(exportConcurrencyService.tryAcquire(key2)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key2)).toBe(true);
    expect(exportConcurrencyService.tryAcquire(key2)).toBe(false);
  });

  it("should reset all state correctly", () => {
    const key = "test-key-6";
    exportConcurrencyService.tryAcquire(key);
    exportConcurrencyService.tryAcquire(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(2);
    
    exportConcurrencyService.reset();
    expect(exportConcurrencyService.getActiveCount(key)).toBe(0);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
  });

  it("should not go below zero on release of an unheld slot", () => {
    const key = "test-key-7";
    exportConcurrencyService.release(key);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(0);
    expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
    expect(exportConcurrencyService.getActiveCount(key)).toBe(1);
  });

  it("should treat unknown keys as having zero active count", () => {
    expect(exportConcurrencyService.getActiveCount("unknown-key")).toBe(0);
  });

  it("should allow re-acquisition after release in a loop", () => {
    const key = "test-key-8";
    for (let i = 0; i < 5; i++) {
      expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
      expect(exportConcurrencyService.tryAcquire(key)).toBe(true);
      expect(exportConcurrencyService.tryAcquire(key)).toBe(false);
      exportConcurrencyService.release(key);
      exportConcurrencyService.release(key);
      expect(exportConcurrencyService.getActiveCount(key)).toBe(0);
    }
  });
});

describe("createDownloadExportHandler token validation before concurrency slot", () => {
  const createMockReq = (token: string, apiKeyId?: string): Request => {
    const req = new EventEmitter() as unknown as Request;
    req.params = { token };
    req.method = "GET";
    req.path = `/api/v1/exports/download/${token}`;
    req.ip = "127.0.0.1";
    if (apiKeyId) {
      (req as any).apiKey = { id: apiKeyId };
    }
    return req;
  };

  const createMockRes = () => {
    const writable = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
    const res = writable as unknown as Response & {
      status: jest.Mock;
      json: jest.Mock;
      setHeader: jest.Mock;
    };
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    return res;
  };

  const createDeps = (
    overrides: Partial<DownloadExportDependencies> = {},
  ): DownloadExportDependencies => ({
    getUser: jest.fn(),
    validateTokenStrict: jest.fn(),
    getFilePathStrict: jest.fn().mockResolvedValue("/tmp/export.json"),
    deleteFile: jest.fn().mockResolvedValue(undefined),
    tryAcquire: jest.fn().mockReturnValue(true),
    release: jest.fn(),
    recordAudit: jest.fn(),
    createReadStream: jest.fn(() => Readable.from(["{}"]) as any),
    ...overrides,
  });

  it("never calls tryAcquire or release for an invalid token", async () => {
    const forgedToken = Buffer.from(
      JSON.stringify({
        payload: JSON.stringify({ userId: "victim-user" }),
        signature: "forged",
      }),
    ).toString("base64");

    const deps = createDeps({
      validateTokenStrict: jest.fn(() => {
        throw new ExportError(ExportErrorCode.TOKEN_INVALID, "Invalid export token");
      }),
    });

    const handler = createDownloadExportHandler(deps);
    const req = createMockReq(forgedToken);
    const res = createMockRes();
    const next: NextFunction = jest.fn();

    await handler(req, res, next);

    expect(deps.validateTokenStrict).toHaveBeenCalledWith(forgedToken);
    expect(deps.tryAcquire).not.toHaveBeenCalled();
    expect(deps.release).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: {
        message: "Invalid export token",
        code: ExportErrorCode.TOKEN_INVALID,
      },
    });
  });

  it("never calls tryAcquire or release for an expired token", async () => {
    const deps = createDeps({
      validateTokenStrict: jest.fn(() => {
        throw new ExportError(ExportErrorCode.TOKEN_EXPIRED, "Export token has expired");
      }),
    });

    const handler = createDownloadExportHandler(deps);
    const req = createMockReq("expired-token");
    const res = createMockRes();
    const next: NextFunction = jest.fn();

    await handler(req, res, next);

    expect(deps.validateTokenStrict).toHaveBeenCalledWith("expired-token");
    expect(deps.tryAcquire).not.toHaveBeenCalled();
    expect(deps.release).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      error: {
        message: "Export token has expired",
        code: ExportErrorCode.TOKEN_EXPIRED,
      },
    });
  });

  it("validates token before acquiring under validated.userId and releases exactly once", async () => {
    const callOrder: string[] = [];
    const readStream = Readable.from(['{"ok":true}']);

    const deps = createDeps({
      validateTokenStrict: jest.fn(() => {
        callOrder.push("validateTokenStrict");
        return {
          userId: "verified-user-42",
          format: ExportFormat.JSON,
          expiresAt: Date.now() + 60_000,
        };
      }),
      tryAcquire: jest.fn(() => {
        callOrder.push("tryAcquire");
        return true;
      }),
      createReadStream: jest.fn(() => readStream as any),
    });

    const handler = createDownloadExportHandler(deps);
    const req = createMockReq("opaque-valid-token");
    const res = createMockRes();
    const next: NextFunction = jest.fn();

    await handler(req, res, next);
    await new Promise<void>((resolve) => readStream.once("end", () => resolve()));

    expect(callOrder).toEqual(["validateTokenStrict", "tryAcquire"]);
    expect(deps.tryAcquire).toHaveBeenCalledTimes(1);
    expect(deps.tryAcquire).toHaveBeenCalledWith("verified-user-42");
    expect(deps.release).toHaveBeenCalledTimes(1);
    expect(deps.release).toHaveBeenCalledWith("verified-user-42");
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(res.setHeader).toHaveBeenCalledWith("Pragma", "no-cache");
  });

  it("acquires under req.apiKey.id after validating a valid token", async () => {
    const readStream = Readable.from(['{"ok":true}']);
    const deps = createDeps({
      validateTokenStrict: jest.fn(() => ({
        userId: "verified-user-42",
        format: ExportFormat.JSON,
        expiresAt: Date.now() + 60_000,
      })),
      createReadStream: jest.fn(() => readStream as any),
    });

    const handler = createDownloadExportHandler(deps);
    const req = createMockReq("opaque-valid-token", "api-key-99");
    const res = createMockRes();
    const next: NextFunction = jest.fn();

    await handler(req, res, next);
    await new Promise<void>((resolve) => readStream.once("end", () => resolve()));

    expect(deps.tryAcquire).toHaveBeenCalledTimes(1);
    expect(deps.tryAcquire).toHaveBeenCalledWith("api-key-99");
    expect(deps.release).toHaveBeenCalledTimes(1);
    expect(deps.release).toHaveBeenCalledWith("api-key-99");
  });
});
