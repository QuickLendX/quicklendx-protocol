import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * E2E tests for /invest/bids -- investor bid tracking page.
 *
 * API routes intercepted:
 *   GET /api/v1/bids?investor=*  - investor bids list
 *   GET /api/v1/bids/{id}/best   - best-bid comparison
 */

const INVESTOR = "GBSXABCDEF1234567890ABCDE7C5K";
const INVOICE_ID_1 =
  "0xaaaa000000000000000000000000000000000000000000000000000000000001";
const INVOICE_ID_2 =
  "0xbbbb000000000000000000000000000000000000000000000000000000000002";

const FAR_FUTURE = 2_000_000_000; // well beyond test date so bids stay "open"

const bidsFixture = {
  data: [
    {
      bid_id: "bid-open-1",
      invoice_id: INVOICE_ID_1,
      investor: INVESTOR,
      bid_amount: "5000000000",
      expected_return: "5250000000",
      timestamp: 1_780_000_000,
      status: "Placed",
      expiration_timestamp: FAR_FUTURE,
    },
    {
      bid_id: "bid-accepted-1",
      invoice_id: INVOICE_ID_2,
      investor: INVESTOR,
      bid_amount: "8000000000",
      expected_return: "8400000000",
      timestamp: 1_779_000_000,
      status: "Accepted",
      expiration_timestamp: FAR_FUTURE,
    },
  ],
};

const bestBidFixture = {
  data: {
    bid_id: "bid-open-1",
    invoice_id: INVOICE_ID_1,
    investor: INVESTOR,
    bid_amount: "5000000000",
    expected_return: "5250000000",
    timestamp: 1_780_000_000,
    status: "Placed",
    expiration_timestamp: FAR_FUTURE,
  },
};

test.describe("/invest/bids — investor bid tracking", () => {
  test.beforeEach(async ({ page }) => {
    // Intercept the bids list endpoint (investor filter)
    await page.route("**/api/v1/bids?investor=*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(bidsFixture),
      });
    });

    // Intercept best-bid lookups for open bids
    await page.route(`**/api/v1/bids/${INVOICE_ID_1}/best`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(bestBidFixture),
      });
    });

    // The second bid is Accepted — no best-bid request expected but intercept anyway
    await page.route(`**/api/v1/bids/${INVOICE_ID_2}/best`, async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: "Not found" }),
      });
    });
  });

  test("shows wallet gate when no wallet is connected", async ({ page }) => {
    // No wallet mock — the page should show the wallet gate
    await page.goto("/invest/bids");
    await expect(
      page.getByText(/connect your wallet to view your bids/i)
    ).toBeVisible();
  });

  test("renders bid rows, navigation link, and passes axe scan", async ({
    page,
  }) => {
    // The E2E environment exposes a connected mock wallet via NEXT_PUBLIC_E2E=1
    await page.goto("/invest/bids");

    // Page heading
    await expect(page.getByRole("heading", { name: /my bids/i })).toBeVisible();

    // Bid rows
    const rows = page.getByTestId("bid-row");
    await expect(rows).toHaveCount(2);

    // Invoice link in the first row
    const firstRow = rows.first();
    const link = firstRow.getByRole("link");
    await expect(link).toHaveAttribute(
      "href",
      `/invest/invoices/${INVOICE_ID_1}`
    );

    // Status badges present
    await expect(page.getByText("Open")).toBeVisible();
    await expect(page.getByText("Accepted")).toBeVisible();

    // Portfolio link present
    await expect(
      page.getByRole("link", { name: /view portfolio/i })
    ).toBeVisible();

    // Axe accessibility scan — zero serious/critical violations
    const axeResults = await new AxeBuilder({ page }).analyze();
    const violations = axeResults.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(violations).toEqual([]);
  });

  test("status filter chips hide/show rows correctly", async ({ page }) => {
    await page.goto("/invest/bids");
    await expect(page.getByTestId("bid-row")).toHaveCount(2);

    // Click the "Accepted" filter chip
    await page.getByRole("button", { name: /accepted/i }).click();

    // Only the accepted bid should be visible
    await expect(page.getByTestId("bid-row")).toHaveCount(1);
    await expect(page.getByText("Accepted")).toBeVisible();
  });

  test("invoice filter hides rows that do not match", async ({ page }) => {
    await page.goto("/invest/bids");
    await expect(page.getByTestId("bid-row")).toHaveCount(2);

    await page
      .getByRole("searchbox", { name: /filter by invoice id/i })
      .fill(INVOICE_ID_2.slice(0, 10));

    await expect(page.getByTestId("bid-row")).toHaveCount(1);
  });

  test("shows no debtor PII anywhere on the page", async ({ page }) => {
    await page.goto("/invest/bids");
    await expect(page.getByTestId("bid-row")).toHaveCount(2);

    const body = await page.textContent("body");
    expect(body).not.toContain("customer_name");
    expect(body).not.toContain("tax_id");
    expect(body).not.toContain("customer_address");
  });
});
