/**
 * Transaction relay controller (issue #3433).
 *
 * Thin Express handlers over TxRelayService. All business logic and security
 * enforcement lives in the service; the controller only parses HTTP, calls the
 * service, and serialises the response.
 *
 * Routes mounted in src/routes/v1/tx.ts:
 *   POST   /api/v1/tx/prepare    → prepareTx
 *   POST   /api/v1/tx/submit     → submitTx
 *   GET    /api/v1/tx/:hash      → getTxStatus
 */

import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { txRelayService, TxRelayError } from "../../services/txRelayService";
import {
  prepareTxBodySchema,
  submitTxBodySchema,
  txHashParamSchema,
} from "../../validators/tx";
import { requireUserAuth, getUser } from "../../middleware/userAuth";

/** POST /api/v1/tx/prepare */
export const prepareTx = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const body = prepareTxBodySchema.parse(req.body);

    // Source defaults to the authenticated user if not explicitly provided.
    // Always enforce that the declared source equals the authenticated identity
    // so a caller cannot build an envelope for a foreign account.
    const authenticatedUser = getUser(req);
    if (body.source !== undefined && body.source !== authenticatedUser) {
      res.status(403).json({
        error: {
          message: "The source account must match the authenticated user.",
          code: "SOURCE_MISMATCH",
        },
      });
      return;
    }
    const source = authenticatedUser;

    const result = await txRelayService.prepare(
      body.operation,
      body.args as Record<string, unknown>,
      source,
    );

    res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof TxRelayError) {
      res.status(err.status).json({
        error: {
          message: err.message,
          code: err.code,
          contract_error: err.contractError ?? undefined,
        },
      });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: {
          message: "Validation failed",
          code: "VALIDATION_ERROR",
          details: err.issues,
        },
      });
      return;
    }
    next(err);
  }
};

/** POST /api/v1/tx/submit */
export const submitTx = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const body = submitTxBodySchema.parse(req.body);
    const result = await txRelayService.submit(body.request_id, body.signed_xdr);
    res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof TxRelayError) {
      res.status(err.status).json({
        error: {
          message: err.message,
          code: err.code,
          contract_error: err.contractError ?? undefined,
        },
      });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: {
          message: "Validation failed",
          code: "VALIDATION_ERROR",
          details: err.issues,
        },
      });
      return;
    }
    next(err);
  }
};

/** GET /api/v1/tx/:hash */
export const getTxStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const params = txHashParamSchema.parse(req.params);
    const result = txRelayService.getStatus(params.hash);
    res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof TxRelayError) {
      res.status(err.status).json({
        error: { message: err.message, code: err.code },
      });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        error: {
          message: "Validation failed",
          code: "VALIDATION_ERROR",
          details: err.issues,
        },
      });
      return;
    }
    next(err);
  }
};
