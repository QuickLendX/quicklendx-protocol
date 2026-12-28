import { Router } from 'express';
import {
  createApiKey,
  listApiKeys,
  getApiKey,
  rotateApiKey,
  revokeApiKey,
  getKeyAuditLogs,
  getScopes,
  rotateApiKeySigningSecret,
  getSelf,
  rotateSelfSigningSecret,
  revokeSelf,
} from '../../controllers/v1/api-keys';
import { apiKeyAuthMiddleware, requireScopes } from '../../middleware/api-key-auth';
import { strictRateLimitMiddleware } from '../../middleware/rate-limit';
import { requireAdminRoles } from '../../middleware/rbac';

const router = Router();

// Public endpoint to get available scopes (no auth required for discovery)
router.get('/scopes', getScopes);

// All remaining endpoints require a valid API key
router.use(apiKeyAuthMiddleware);

// Self-service endpoints for the authenticated key (no admin:keys scope required).
// Mounted before requireScopes(['admin:keys']) and before /:id so /self is never shadowed.
// POST /self/rotate-signing-secret is exempt from requireSignature so keys without a
// signing secret can bootstrap one using only their bearer API key.
router.get('/self', getSelf);
router.post('/self/rotate-signing-secret', strictRateLimitMiddleware, rotateSelfSigningSecret);
router.post('/self/revoke', strictRateLimitMiddleware, revokeSelf);

// Admin-only API key management endpoints
router.use(requireScopes(['admin:keys']));

// API key management endpoints
router.post('/', strictRateLimitMiddleware, createApiKey);
router.get('/', listApiKeys);
router.get('/:id', getApiKey);
router.post('/:id/rotate', strictRateLimitMiddleware, rotateApiKey);
router.post(
  '/:id/rotate-signing-secret',
  requireAdminRoles(['super_admin', 'security_admin'], 'rotate_api_key_secret'),
  strictRateLimitMiddleware,
  rotateApiKeySigningSecret
);
router.post('/:id/revoke', revokeApiKey);
router.get('/:id/audit-logs', getKeyAuditLogs);

export default router;
