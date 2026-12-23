import { Request, Response, NextFunction } from "express";
import { webhookSecretService } from "../../services/webhookSecretService";
import { WebhookSecretError } from "../../services/webhookSecretService";
import {
  RegisterSubscriberRequestSchema,
  InitiateRotationRequestSchema,
  WebhookSubscriberSecret,
} from "../../types/webhook";
import { auditLogService } from "../../services/auditLogService";
import { roleFromScopes } from "../../config/scopes";
import { AdminRole } from "../../types/rbac";
import type { RequestWithAdminContext } from "../../middleware/rbac";
import { noStore } from "../../middleware/cache-headers";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Translates a WebhookSecretError into a structured HTTP response.
 * All other errors are forwarded to the global error handler.
 */
function handleError(
  err: unknown,
  res: Response,
  next: NextFunction
): void {
  // A caught value must enter Express's error path, never its next()/route
  // control flow. Do not stringify arbitrary values, which may contain secrets.
  const forwardedError = !err || err === "route" || err === "router"
    ? Object.assign(new Error("Unexpected webhook controller failure"), {
        code: "WEBHOOK_CONTROLLER_ERROR",
      })
    : err;

  // Let Express close an already-started response; writing JSON here would
  // replace the original failure with ERR_HTTP_HEADERS_SENT.
  if (res.headersSent) {
    next(forwardedError);
    return;
  }

  if (err instanceof WebhookSecretError) {
    res.status(err.status).json({
      error: {
        message: err.message,
        code: err.code,
      },
    });
    return;
  }
  next(forwardedError);
}

function getCallerKeyId(req: Request): string {
  return (
    req.apiKey?.id ||
    req.apiKey?.created_by ||
    (req.apiKey as any)?.ownerId ||
    ""
  );
}

function getCallerAdminRole(req: Request): AdminRole | null {
  const adminCtx = (req as RequestWithAdminContext).adminContext;
  if (adminCtx?.role) return adminCtx.role;
  const apiKeyRole = (req.apiKey as any)?.role;
  if (apiKeyRole) return apiKeyRole;
  if (req.apiKey?.scopes) {
    const role = roleFromScopes(req.apiKey.scopes);
    if (role) return role;
  }
  return null;
}

function isAdminOverride(req: Request): { isAdmin: boolean; role: AdminRole | null } {
  const role = getCallerAdminRole(req);
  if (role === "security_admin" || role === "super_admin") {
    return { isAdmin: true, role };
  }
  return { isAdmin: false, role: null };
}

function assertSubscriberAccess(
  req: Request,
  subscriberId: string,
  action: string
): { record?: WebhookSubscriberSecret; isAdmin: boolean; role: AdminRole | null } {
  const record = webhookSecretService.getRecord(subscriberId);

  const { isAdmin, role } = isAdminOverride(req);
  if (isAdmin) {
    auditLogService.recordAdminAction({
      action,
      role: role!,
      method: req.method,
      path: req.path,
      ip: req.ip || "unknown",
      outcome: "performed",
      metadata: { subscriber_id: subscriberId, subscriberId },
    });
    return { record, isAdmin: true, role };
  }

  const callerKeyId = getCallerKeyId(req);
  if (record && record.owner_key_id && record.owner_key_id !== "default") {
    const isOwner =
      Boolean(callerKeyId) &&
      (record.owner_key_id === callerKeyId ||
        (req.apiKey?.created_by && record.owner_key_id === req.apiKey.created_by) ||
        ((req.apiKey as any)?.ownerId && record.owner_key_id === (req.apiKey as any).ownerId));

    if (!isOwner) {
      // Return 404 to prevent enumerating subscriber existence
      throw new WebhookSecretError(
        "Subscriber not found",
        "SUBSCRIBER_NOT_FOUND",
        404
      );
    }
  }

  return { record, isAdmin: false, role: null };
}

// ---------------------------------------------------------------------------
// Controllers
// ---------------------------------------------------------------------------

/**
 * POST /api/v1/webhooks/subscribers
 *
 * Registers a new subscriber and returns their initial secret.
 * The secret is returned **once** – the caller must store it securely.
 */
export const registerSubscriber = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const parsed = RegisterSubscriberRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          message: "Invalid request body",
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const { subscriber_id, grace_period_seconds, algorithm } = parsed.data;
    const ownerKeyId = getCallerKeyId(req) || "default";

    const { isAdmin, role } = isAdminOverride(req);
    if (isAdmin) {
      auditLogService.recordAdminAction({
        action: "webhook_secret_register",
        role: role!,
        method: req.method,
        path: req.path,
        ip: req.ip || "unknown",
        outcome: "performed",
        metadata: { subscriber_id, subscriberId: subscriber_id },
      });
    }

    const result = webhookSecretService.registerSubscriber(
      subscriber_id,
      grace_period_seconds,
      algorithm,
      ownerKeyId
    );

    noStore(res);
    res.status(201).json({
      ...result.view,
      /**
       * The initial secret is returned once at registration.
       * Treat this like a password – store it in a secrets manager.
       */
      initial_secret: result.initial_secret,
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

/**
 * GET /api/v1/webhooks/subscribers/:subscriberId
 *
 * Returns the public (non-secret) view of a subscriber's rotation state.
 */
export const getSubscriber = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const subscriberId = req.params["subscriberId"] as string;
    assertSubscriberAccess(req, subscriberId, "webhook_secret_get");
    const view = webhookSecretService.getSubscriberView(subscriberId);
    res.json(view);
  } catch (err) {
    handleError(err, res, next);
  }
};

/**
 * POST /api/v1/webhooks/subscribers/:subscriberId/rotate
 *
 * Initiates a secret rotation. Returns the new pending secret **once**.
 * Both the old and new secrets are accepted during the grace window.
 */
export const initiateRotation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const subscriberId = req.params["subscriberId"] as string;

    const parsed = InitiateRotationRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: {
          message: "Invalid request body",
          code: "VALIDATION_ERROR",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    assertSubscriberAccess(req, subscriberId, "webhook_secret_rotate");

    const result = webhookSecretService.initiateRotation(
      subscriberId,
      parsed.data.grace_period_seconds
    );

    noStore(res);
    res.status(202).json(result);
  } catch (err) {
    handleError(err, res, next);
  }
};

/**
 * POST /api/v1/webhooks/subscribers/:subscriberId/rotate/finalize
 *
 * Finalizes the rotation: promotes the pending secret to primary and
 * discards the old secret. After this call only the new secret is valid.
 */
export const finalizeRotation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const subscriberId = req.params["subscriberId"] as string;
    assertSubscriberAccess(req, subscriberId, "webhook_secret_finalize");
    const result = webhookSecretService.finalizeRotation(subscriberId);
    res.json(result);
  } catch (err) {
    handleError(err, res, next);
  }
};

/**
 * POST /api/v1/webhooks/subscribers/:subscriberId/rotate/cancel
 *
 * Cancels an in-progress rotation, reverting to the primary secret only.
 */
export const cancelRotation = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const subscriberId = req.params["subscriberId"] as string;
    assertSubscriberAccess(req, subscriberId, "webhook_secret_cancel");
    const view = webhookSecretService.cancelRotation(subscriberId);
    res.json(view);
  } catch (err) {
    handleError(err, res, next);
  }
};

/**
 * POST /api/v1/webhooks/ingest/:subscriberId
 *
 * Example ingest endpoint protected by webhookVerifyMiddleware.
 * In a real system this would process the event payload.
 */
export const ingestWebhook = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // req.webhookSubscriberId and req.webhookMatchedSecret are set by
    // webhookVerifyMiddleware before this handler is reached. Parse JSON only
    // after verification so unverified payloads are never interpreted.
    const rawBody = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === "string"
          ? Buffer.from(req.body, "utf8")
          : undefined;

    if (rawBody !== undefined) {
      const text = rawBody.toString("utf8");
      if (text.trim().length === 0) {
        req.body = null;
      } else {
        try {
          req.body = JSON.parse(text);
        } catch {
          res.status(400).json({
            error: {
              message: "Request body is not valid JSON",
              code: "INVALID_JSON_BODY",
            },
          });
          return;
        }
      }
    }

    res.json({
      received: true,
      subscriber_id: req.webhookSubscriberId,
      matched_secret: req.webhookMatchedSecret,
    });
  } catch (err) {
    handleError(err, res, next);
  }
};
