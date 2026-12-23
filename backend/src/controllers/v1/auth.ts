import { Request, Response } from "express";
import { AuthError, sessionService } from "../../services/sessionService";
import { RequestWithUser } from "../../types/auth";

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.status).json({
      error: { message: error.message, code: error.code },
    });
    return;
  }
  console.error("Authentication error:", error);
  res.status(500).json({
    error: { message: "Internal server error", code: "INTERNAL_ERROR" },
  });
}

export function createChallenge(req: Request, res: Response): void {
  try {
    const body = (req.body ?? {}) as { address?: unknown; account?: unknown };
    const address = typeof body.address === "string" ? body.address : body.account;
    if (typeof address !== "string" || address.trim().length === 0) {
      res.status(400).json({
        error: { message: "address is required", code: "VALIDATION_ERROR" },
      });
      return;
    }
    res.status(200).json(sessionService.createChallenge(address.trim()));
  } catch (error) {
    sendError(res, error);
  }
}

export function createSession(req: Request, res: Response): void {
  try {
    const body = (req.body ?? {}) as {
      address?: unknown;
      account?: unknown;
      challenge?: unknown;
      nonce?: unknown;
      signature?: unknown;
    };
    const signature = typeof body.signature === "string" ? body.signature : "";
    if (!signature.trim()) {
      res.status(400).json({
        error: { message: "signature is required", code: "VALIDATION_ERROR" },
      });
      return;
    }
    const address = typeof body.address === "string"
      ? body.address.trim()
      : typeof body.account === "string"
        ? body.account.trim()
        : undefined;
    const result = sessionService.verifyChallenge({
      address,
      challenge: typeof body.challenge === "string" ? body.challenge : undefined,
      nonce: typeof body.nonce === "string" ? body.nonce : undefined,
      signature,
    });
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
}

export function refreshSession(req: Request, res: Response): void {
  try {
    const body = (req.body ?? {}) as { refresh_token?: unknown };
    if (typeof body.refresh_token !== "string" || body.refresh_token.trim().length === 0) {
      res.status(400).json({
        error: { message: "refresh_token is required", code: "VALIDATION_ERROR" },
      });
      return;
    }
    res.status(200).json(sessionService.refresh(body.refresh_token.trim()));
  } catch (error) {
    sendError(res, error);
  }
}

export function logout(req: Request, res: Response): void {
  try {
    const user = (req as RequestWithUser).user;
    let revoked = false;
    if (user?.sessionId) {
      revoked = sessionService.revokeSession(user.sessionId);
    }
    const body = (req.body ?? {}) as { refresh_token?: unknown };
    if (typeof body.refresh_token === "string") {
      const refreshRevoked = sessionService.revokeByRefreshToken(body.refresh_token);
      revoked = revoked || refreshRevoked;
    }
    res.status(200).json({ success: true, revoked });
  } catch (error) {
    sendError(res, error);
  }
}

export const revokeSession = logout;
