/**
 * Transaction relay routes (issue #3433).
 *
 *   POST   /api/v1/tx/prepare    — build an unsigned Soroban envelope
 *   POST   /api/v1/tx/submit     — broadcast a wallet-signed envelope
 *   GET    /api/v1/tx/:hash      — poll final transaction status
 *
 * Security:
 *  - `prepare` and `submit` require Bearer authentication (requireUserAuth).
 *  - Per-user rate limit is enforced by `strictRateLimitMiddleware` (5 req/min,
 *    intentionally tight because every prepare triggers a live RPC simulation).
 *  - `GET /:hash` is authenticated but not rate-limited beyond the global
 *    per-key policy already applied by the app.
 */

import { Router } from "express";
import { requireUserAuth } from "../../middleware/userAuth";
import { strictRateLimitMiddleware } from "../../middleware/rate-limit";
import { prepareTx, submitTx, getTxStatus } from "../../controllers/v1/tx";

const router = Router();

/**
 * POST /api/v1/tx/prepare
 * Build and simulate an unsigned Soroban transaction for a wallet to sign.
 */
router.post("/prepare", requireUserAuth, strictRateLimitMiddleware, prepareTx);

/**
 * POST /api/v1/tx/submit
 * Submit a wallet-signed transaction envelope to the Soroban network.
 */
router.post("/submit", requireUserAuth, strictRateLimitMiddleware, submitTx);

/**
 * GET /api/v1/tx/:hash
 * Report the current status of a submitted transaction.
 */
router.get("/:hash", requireUserAuth, getTxStatus);

export default router;
