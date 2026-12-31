/**
 * HTTP Error Helper
 *
 * Provides a standardized error envelope for all HTTP error responses.
 * Ensures consistent shape: { error: { message, code, request_id, details? } }
 * and includes the correlation ID from the request logger.
 */

import { Request, Response } from "express";
import { getCorrelationId } from "../lib/requestContext";

/**
 * Field names whose values must never appear in logs.
 * All entries are stored lower-cased; comparison is case-insensitive.
 * Extend this list as new sensitive fields are introduced.
 */
const REDACTED_FIELDS = new Set([
  "password",
  "secret",
  "token",
  "apikey",
  "api_key",
  "authorization",
  "privatekey",
  "private_key",
  "mnemonic",
  "seed",
]);

/**
 * Recursively redacts sensitive keys from an object before it is logged.
 * Returns a new object; the original is not mutated.
 */
export function redactSensitiveFields(obj: unknown): unknown {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(redactSensitiveFields);

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    result[key] = REDACTED_FIELDS.has(key.toLowerCase())
      ? "[REDACTED]"
      : redactSensitiveFields(value);
  }
  return result;
}

/**
 * Standardized HTTP error class.
 * All error responses should use this class or be converted through sendError().
 */
export class HttpError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    options: {
      status: number;
      code: string;
      details?: unknown;
    }
  ) {
    super(message);
    this.name = "HttpError";
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;

    // Ensure proper prototype chain for instanceof checks
    Object.setPrototypeOf(this, HttpError.prototype);
  }

  /**
   * Create a 400 Bad Request error.
   */
  static badRequest(message: string, code = "BAD_REQUEST", details?: unknown): HttpError {
    return new HttpError(message, { status: 400, code, details });
  }

  /**
   * Create a 401 Unauthorized error.
   */
  static unauthorized(message = "Authentication required", code = "UNAUTHORIZED", details?: unknown): HttpError {
    return new HttpError(message, { status: 401, code, details });
  }

  /**
   * Create a 403 Forbidden error.
   */
  static forbidden(message = "Forbidden", code = "FORBIDDEN", details?: unknown): HttpError {
    return new HttpError(message, { status: 403, code, details });
  }

  /**
   * Create a 404 Not Found error.
   */
  static notFound(message = "Resource not found", code = "NOT_FOUND", details?: unknown): HttpError {
    return new HttpError(message, { status: 404, code, details });
  }

  /**
   * Create a 409 Conflict error.
   */
  static conflict(message: string, code = "CONFLICT", details?: unknown): HttpError {
    return new HttpError(message, { status: 409, code, details });
  }

  /**
   * Create a 422 Unprocessable Entity error.
   */
  static unprocessable(message: string, code = "UNPROCESSABLE_ENTITY", details?: unknown): HttpError {
    return new HttpError(message, { status: 422, code, details });
  }

  /**
   * Create a 429 Too Many Requests error.
   */
  static tooManyRequests(message: string, code = "RATE_LIMIT_EXCEEDED", details?: unknown): HttpError {
    return new HttpError(message, { status: 429, code, details });
  }

  /**
   * Create a 500 Internal Server Error.
   */
  static internal(message = "Internal server error", code = "INTERNAL_ERROR", details?: unknown): HttpError {
    return new HttpError(message, { status: 500, code, details });
  }

  /**
   * Create a 503 Service Unavailable error.
   */
  static serviceUnavailable(message = "Service unavailable", code = "SERVICE_UNAVAILABLE", details?: unknown): HttpError {
    return new HttpError(message, { status: 503, code, details });
  }
}

/**
 * Extract the request ID from the request object.
 * Reads from (req as any).requestId set by request-logger middleware,
 * or falls back to getCorrelationId() from async local storage.
 */
export function requestIdOf(req: Request): string {
  // First try the requestId attached by request-logger middleware
  const reqAny = req as any;
  if (typeof reqAny.requestId === "string" && reqAny.requestId.length > 0) {
    return reqAny.requestId;
  }
  // Fallback to async local storage correlation ID
  const correlationId = getCorrelationId();
  if (correlationId) {
    return correlationId;
  }
  // Last resort: generate a new one (should rarely happen)
  const { generateCorrelationId } = require("../lib/requestContext");
  return generateCorrelationId();
}

/**
 * Standard error response envelope.
 */
export interface ErrorEnvelope {
  error: {
    message: string;
    code: string;
    request_id: string;
    details?: unknown;
  };
}

/**
 * Send a standardized error response.
 * Always emits: { error: { message, code, request_id, details? } }
 *
 * @param res - Express response object
 * @param req - Express request object (for request_id)
 * @param err - Error to send (HttpError, AppError, or any Error)
 * @param exposeDetails - Whether to include details in response (default: NODE_ENV === "development")
 */
export function sendError(
  res: Response,
  req: Request,
  err: Error | HttpError | { status?: number; code?: string; message?: string; details?: unknown },
  exposeDetails?: boolean
): void {
  if (res.headersSent) {
    return;
  }

  const requestId = requestIdOf(req);

  // Determine status, code, message, details from the error
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Internal Server Error";
  let details: unknown = undefined;

  if (err instanceof HttpError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err && typeof err === "object") {
    const errAny = err as { status?: number; code?: string; message?: string; details?: unknown };
    if (typeof errAny.status === "number") status = errAny.status;
    if (typeof errAny.code === "string") code = errAny.code;
    if (typeof errAny.message === "string") message = errAny.message;
    if (errAny.details !== undefined) details = errAny.details;
  } else if (err instanceof Error) {
    message = err.message;
  }

  // Determine if details should be exposed
  const shouldExposeDetails =
    exposeDetails !== undefined
      ? exposeDetails
      : process.env.NODE_ENV === "development";

  // Build response body
  const body: ErrorEnvelope = {
    error: {
      message,
      code,
      request_id: requestId,
      ...(shouldExposeDetails && details !== undefined ? { details } : {}),
    },
  };

  // Set X-Request-Id header (idempotent if already set by request-logger)
  res.setHeader("X-Request-Id", requestId);

  res.status(status).json(body);
}

/**
 * Check if an error is an HttpError instance.
 */
export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}
