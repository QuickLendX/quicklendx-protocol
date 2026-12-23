import { Router } from "express";
import * as authController from "../../controllers/v1/auth";
import { requireUserAuth } from "../../middleware/userAuth";
import { authChallengeRateLimitMiddleware } from "../../middleware/rate-limit";

const router = Router();

router.post("/challenge", authChallengeRateLimitMiddleware, authController.createChallenge);
router.post("/session", authController.createSession);
router.post("/refresh", authController.refreshSession);
router.post("/logout", requireUserAuth, authController.logout);
router.post("/revoke", requireUserAuth, authController.revokeSession);

export default router;
