import { Router } from "express";
import * as portfolioController from "../../controllers/v1/portfolio";
import { apiKeyAuthMiddleware } from "../../middleware/api-key-auth";
import { createQueryValidationMiddleware } from "../../middleware/validation";
import { getPortfolioQuerySchema } from "../../validators/portfolio";

const router = Router();

router.get(
  "/",
  apiKeyAuthMiddleware,
  createQueryValidationMiddleware(getPortfolioQuerySchema),
  portfolioController.getPortfolio
);

export default router;
