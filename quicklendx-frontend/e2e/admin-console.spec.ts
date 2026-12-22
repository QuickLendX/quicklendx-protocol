import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("Admin Operator Console", () => {
  test("token gate and health tab pass axe checks with mocked API", async ({ page }) => {
    await page.route("**/api/v1/admin/monitoring/health", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          statusService: "ok",
          webhookQueue: "ok",
          invariants: "ok",
          timestamp: "2026-01-01T00:00:00.000Z",
        }),
      });
    });

    await page.route("**/api/v1/admin/monitoring/cursor", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          lastIndexedLedger: 1200,
          currentLedger: 1202,
          ingestLag: 2,
          timestamp: "2026-01-01T00:00:00.000Z",
        }),
      });
    });

    await page.route("**/api/v1/admin/monitoring/invariants", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          message: "No invariant report available yet",
          timestamp: "2026-01-01T00:00:00.000Z",
        }),
      });
    });

    await page.route("**/api/v1/admin/monitoring/latency*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          routes: [
            {
              route: "/api/v1/invoices",
              count: 42,
              p50: 12,
              p95: 35,
              p99: 60,
              min: 5,
              max: 80,
              windowMs: 300000,
            },
          ],
          windowMs: 300000,
          totalRoutes: 1,
          maxRoutes: 100,
          overflowed: false,
          generatedAt: "2026-01-01T00:00:00.000Z",
        }),
      });
    });

    const response = await page.goto("/admin/health");
    if (response?.status() === 404) {
      test.skip(true, "NEXT_PUBLIC_ENABLE_ADMIN_CONSOLE is disabled in this build");
    }

    await expect(page.getByRole("heading", { name: "Admin Operator Console" })).toBeVisible();
    await page.getByLabel("Admin bearer token").fill("qlx_admin_test_token");
    await page.getByRole("button", { name: "Unlock console" }).click();

    await expect(page.getByRole("heading", { name: "System Health" })).toBeVisible();
    await expect(page.getByText("2 ledgers")).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});
