import { Router } from "express";
import * as settlementsController from "../../controllers/v1/settlements";
import {
  createQueryValidationMiddleware,
  createParamsValidationMiddleware,
} from "../../middleware/validation";
import {
  getSettlementsQuerySchema,
  settlementIdParamSchema,
} from "../../validators/settlements";
import { optionalApiKeyAuth } from "../../middleware/api-key-auth";

const router = Router();

router.get("/", createQueryValidationMiddleware(getSettlementsQuerySchema), optionalApiKeyAuth, settlementsController.getSettlements);
router.get("/:id", createParamsValidationMiddleware(settlementIdParamSchema), optionalApiKeyAuth, settlementsController.getSettlementById);

export default router;
