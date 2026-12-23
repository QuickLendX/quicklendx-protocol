import { Request, Response, NextFunction } from "express";
import { RequestWithUser } from "../types/auth";
import { sessionService } from "../services/sessionService";

function unauthorized(res: Response, message: string): void {
  res.status(401).json({
    error: {
      message,
      code: "UNAUTHORIZED",
    },
  });
}

/**
 * Middleware requiring a valid HMAC-signed session token issued by the wallet
 * challenge flow (`POST /api/v1/auth/session`). Raw addresses are not tokens.
 */
export function requireUserAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.header("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    unauthorized(res, "Authentication required. Provide 'Authorization: Bearer <session_token>' header.");
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();

  if (!token) {
    unauthorized(res, "Invalid authentication token.");
    return;
  }

  const session = sessionService.validateSessionToken(token);
  if (!session) {
    unauthorized(res, "Invalid or expired authentication token.");
    return;
  }

  (req as RequestWithUser).user = {
    userId: session.userId,
    sessionId: session.sessionId,
  };
  next();
}

export function getUser(req: Request): string {
  const user = (req as RequestWithUser).user;
  if (!user) {
    throw new Error("User context not available. Ensure requireUserAuth middleware is used.");
  }
  return user.userId;
}
