import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const OWNER_ADDRESS =
  "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K";
const INVESTOR_ADDRESS =
  "GBBXKXTNVC3QDNK7LVHRWCNVMCLK4QNKR4IQHZXR4IQHZXR4KZ";
const OTHER_BUSINESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const NON_PARTY =
  "GZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ";

const INVOICE_A =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const INVOICE_B =
  "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DISPUTE_ACTIVE =
  "0xac71e000000000000000000000000000000000000000000000000000000000";
const DISPUTE_RESOLVED =
  "0x5e501ed0000000000000000000000000000000000000000000000000000000";
const DISPUTE_UNKNOWN =
  "0xdeadbeef000000000000000000000000000000000000000000000000000000";

const NOW_SECONDS = Math.floor(Date.now() / 1000);
const OPENED_AT = NOW_SECONDS - 3 * 24 * 60 * 60;
const REVIEWED_AT = NOW_SECONDS - 2 * 24 * 60 * 60;
const RESOLVED_AT = NOW_SECONDS - 24 * 60 * 60;
const RESPONSE_DEADLINE = NOW_SECONDS + 2 * 60 * 60;

const INVOICE_A_FIXTURE = {
  id: INVOICE_A,
  business: OWNER_ADDRESS,
  amount: "50000000000",
  currency: "USDC",
  due_date: NOW_SECONDS + 10 * 24 * 60 * 60,
  status: "Funded",
  description: "Freight services for Q2",
  category: "Services",
  tags: ["freight"],
  metadata: {
    customer_name: "Acme Debtor LLC",
    customer_address: "123 Debtor Way, Suite 4",
    tax_id: "US-99-8877665",
  },
  created_at: OPENED_AT,
  updated_at: REVIEWED_AT,
};

const INVOICE_B_FIXTURE = {
  id: INVOICE_B,
  business: OTHER_BUSINESS,
  investor: OWNER_ADDRESS,
  amount: "75000000000",
  currency: "USDC",
  due_date: NOW_SECONDS + 20 * 24 * 60 * 60,
  status: "Funded",
  description: "Warehouse equipment procurement",
  category: "Equipment",
  tags: ["equipment"],
  metadata: {
    customer_name: "Hidden Supplies Inc",
    customer_address: "99 Secret Lane",
    tax_id: "TAX-HIDDEN-1",
  },
  created_at: OPENED_AT,
  updated_at: REVIEWED_AT,
};

const ACTIVE_DISPUTE_FIXTURE = {
  id: DISPUTE_ACTIVE,
  invoice_id: INVOICE_A,
  initiator: INVESTOR_ADDRESS,
  reason: "Delivery schedule variance under review",
  status: "UnderReview",
  created_at: OPENED_AT,
  under_review_at: REVIEWED_AT,
  response_deadline: RESPONSE_DEADLINE,
  evidence: [
    {
      file_name: "delivery-receipt.pdf",
      file_type: "application/pdf",
      file_hash: "0xevidencehash123",
      uploaded_by: "uploader-secret@example.com",
      customer_email: "debtor-contact@example.com",
    },
  ],
};

const RESOLVED_DISPUTE_FIXTURE = {
  id: DISPUTE_RESOLVED,
  invoice_id: INVOICE_B,
  initiator: OTHER_BUSINESS,
  reason: "Damaged goods claim",
  status: "Resolved",
  created_at: OPENED_AT - 1000,
  under_review_at: REVIEWED_AT - 500,
  resolved_at: RESOLVED_AT,
  resolution_outcome: "FavorBusiness",
  resolution_note: "The evidence supports the business delivery record.",
  response_deadline: RESPONSE_DEADLINE,
  evidence: [],
  timeline: [
    { kind: "evidence", timestamp: REVIEWED_AT - 400 },
    { kind: "Opened", timestamp: OPENED_AT - 1000 },
  ],
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
    },
    body: JSON.stringify(body),
  });
}

async function injectWallet(page: Page, address: string) {
  await page.addInitScript((walletAddress: string) => {
    window.__QUICKLENDX_TEST_WALLET__ = {
      state: "CONNECTED",
      address: walletAddress,
    };
  }, address);
}

async function installDisputeRoutes(page: Page) {
  await page.route("**/api/v1/invoices?**", async (route) => {
    const url = new URL(route.request().url());
    const business = url.searchParams.get("business");
    const data = business === OWNER_ADDRESS ? [INVOICE_A_FIXTURE] : [];
    await fulfillJson(route, {
      data,
      next_cursor: null,
      has_more: false,
      freshness: {
        lastIndexedLedger: 123,
        indexLagSeconds: 4,
        lastUpdatedAt: "2026-04-26T14:30:00Z",
        cursor: "cursor-1",
      },
    });
  });

  await page.route("**/api/v1/portfolio?**", async (route) => {
    const url = new URL(route.request().url());
    const investor = url.searchParams.get("investor");
    const data =
      investor === OWNER_ADDRESS
        ? [{ investor: OWNER_ADDRESS, invoice_id: INVOICE_B }]
        : [];
    await fulfillJson(route, {
      data,
      next_cursor: null,
      has_more: false,
    });
  });

  await page.route(`**/api/v1/invoices/${INVOICE_B}`, async (route) => {
    await fulfillJson(route, INVOICE_B_FIXTURE);
  });

  await page.route("**/api/v1/invoices/*/disputes", async (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split("/");
    const invoiceOrDisputeId = decodeURIComponent(
      segments[segments.length - 2] ?? ""
    );
    let data: unknown[] = [];
    if (invoiceOrDisputeId === INVOICE_A) {
      data = [ACTIVE_DISPUTE_FIXTURE];
    } else if (
      invoiceOrDisputeId === INVOICE_B ||
      invoiceOrDisputeId === DISPUTE_RESOLVED
    ) {
      data = [RESOLVED_DISPUTE_FIXTURE];
    }
    await fulfillJson(route, {
      data,
      next_cursor: null,
      has_more: false,
    });
  });
}

async function expectNoSeriousOrCriticalAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical"
  );
  expect(seriousOrCritical).toEqual([]);
}

test.describe("Disputes center", () => {
  test("list shows party disputes, status filters, deadlines, action-needed marker and passes axe", async ({
    page,
  }) => {
    await injectWallet(page, OWNER_ADDRESS);
    await installDisputeRoutes(page);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/disputes");

    await expect(
      page.getByRole("heading", { name: "Disputes", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Disputes", exact: true })
    ).toHaveAttribute("href", "/disputes");

    const rows = page.getByTestId("dispute-row");
    await expect(rows).toHaveCount(2);

    const activeRow = rows.filter({ hasText: DISPUTE_ACTIVE });
    await expect(activeRow).toBeVisible();
    await expect(activeRow.getByTestId("dispute-status-chip")).toHaveText(
      "Under review"
    );
    await expect(activeRow.getByTestId("action-needed")).toHaveText(
      "Action needed"
    );
    await expect(activeRow).toContainText("Response deadline");
    await expect(activeRow).toContainText(/remaining/i);
    await expect(activeRow).toContainText("Business");
    await expect(activeRow).toContainText("5000.0000000 USDC");
    await expect(activeRow.getByRole("link")).toHaveAttribute(
      "href",
      `/disputes/${DISPUTE_ACTIVE}`
    );

    const resolvedRow = rows.filter({ hasText: DISPUTE_RESOLVED });
    await expect(resolvedRow).toBeVisible();
    await expect(resolvedRow.getByTestId("dispute-status-chip")).toHaveText(
      "Resolved"
    );
    await expect(resolvedRow.getByTestId("action-needed")).toHaveCount(0);
    await expect(resolvedRow).toContainText("Investor");
    await expect(resolvedRow).toContainText("7500.0000000 USDC");

    // Debtor PII from invoice metadata never appears.
    const bodyText = (await page.locator("body").textContent()) || "";
    expect(bodyText).not.toContain("Acme Debtor LLC");
    expect(bodyText).not.toContain("123 Debtor Way");
    expect(bodyText).not.toContain("US-99-8877665");
    expect(bodyText).not.toContain("Hidden Supplies Inc");
    expect(bodyText).not.toContain("uploader-secret@example.com");

    // Status filters are keyboard accessible buttons and sync to the URL.
    await page.getByRole("button", { name: "Resolved", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(DISPUTE_RESOLVED);
    await expect(page).toHaveURL(/\/disputes\?status=Resolved$/);

    await page.getByRole("button", { name: "Under review", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(DISPUTE_ACTIVE);

    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(rows).toHaveCount(2);

    // Desktop and mobile accessibility scans.
    await expectNoSeriousOrCriticalAxeViolations(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(rows).toHaveCount(2);
    await expectNoSeriousOrCriticalAxeViolations(page);
  });

  test("active dispute detail shows timeline, sanitized evidence, respond CTA and passes axe", async ({
    page,
  }) => {
    await injectWallet(page, OWNER_ADDRESS);
    await installDisputeRoutes(page);

    await page.goto("/disputes");
    await page
      .getByTestId("dispute-row")
      .filter({ hasText: DISPUTE_ACTIVE })
      .getByRole("link")
      .click();

    await expect(page).toHaveURL(new RegExp(`/disputes/${DISPUTE_ACTIVE}$`));
    await expect(
      page.getByRole("heading", { name: `Dispute #${DISPUTE_ACTIVE}` })
    ).toBeVisible();
    await expect(page.getByTestId("dispute-status-chip")).toHaveText(
      "Under review"
    );
    await expect(page.getByTestId("action-needed")).toHaveText(
      "Action needed"
    );

    // Invoice summary without debtor PII.
    await expect(
      page.getByRole("heading", { name: "Invoice summary" })
    ).toBeVisible();
    await expect(page.getByText("Freight services for Q2")).toBeVisible();
    await expect(page.getByRole("link", { name: INVOICE_A })).toHaveAttribute(
      "href",
      `/business/invoices/${INVOICE_A}`
    );
    const bodyText = (await page.locator("body").textContent()) || "";
    expect(bodyText).not.toContain("Acme Debtor LLC");
    expect(bodyText).not.toContain("123 Debtor Way");
    expect(bodyText).not.toContain("US-99-8877665");
    expect(bodyText).not.toContain("uploader-secret@example.com");
    expect(bodyText).not.toContain("debtor-contact@example.com");

    // Timeline is chronological: opened then under review.
    const timelineItems = page
      .getByTestId("dispute-timeline")
      .getByRole("listitem");
    await expect(timelineItems).toHaveCount(2);
    await expect(timelineItems.nth(0)).toContainText("Dispute opened");
    await expect(timelineItems.nth(1)).toContainText("Under review");

    // Evidence exposes only file name, type and hash.
    const evidence = page.getByTestId("evidence-list");
    await expect(evidence).toContainText("delivery-receipt.pdf");
    await expect(evidence).toContainText("Type: application/pdf");
    await expect(evidence).toContainText("Hash: 0xevidencehash123");

    // Trigger user can respond; no resolution section on an active dispute.
    await expect(page.getByTestId("resolution-outcome")).toHaveCount(0);
    const respondCta = page.getByTestId("respond-cta");
    await expect(respondCta).toBeVisible();
    await expect(respondCta).toHaveText("Respond to dispute");
    await expect(respondCta).toHaveAttribute(
      "href",
      `/disputes/${DISPUTE_ACTIVE}/respond`
    );

    await expectNoSeriousOrCriticalAxeViolations(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoSeriousOrCriticalAxeViolations(page);
  });

  test("resolved dispute shows final outcome and finality messaging with no respond CTA", async ({
    page,
  }) => {
    await injectWallet(page, OWNER_ADDRESS);
    await installDisputeRoutes(page);

    await page.goto(`/disputes/${DISPUTE_RESOLVED}`);

    await expect(
      page.getByRole("heading", { name: `Dispute #${DISPUTE_RESOLVED}` })
    ).toBeVisible();
    await expect(page.getByTestId("dispute-status-chip")).toHaveText(
      "Resolved"
    );

    const timelineItems = page
      .getByTestId("dispute-timeline")
      .getByRole("listitem");
    await expect(timelineItems).toHaveCount(3);
    await expect(timelineItems.nth(0)).toContainText("Dispute opened");
    await expect(timelineItems.nth(1)).toContainText("Under review");
    await expect(timelineItems.nth(2)).toContainText("Dispute resolved");

    const outcome = page.getByTestId("resolution-outcome");
    await expect(outcome).toBeVisible();
    await expect(outcome).toContainText("Dispute resolved");
    await expect(outcome).toContainText("Outcome: In favor of the business");
    await expect(outcome).toContainText(
      "The evidence supports the business delivery record."
    );
    await expect(page.getByTestId("resolution-finality")).toContainText(
      /final/i
    );

    await expect(page.getByText("Responses are closed")).toBeVisible();
    await expect(page.getByTestId("respond-cta")).toHaveCount(0);
    await expect(page.locator('a[href*="/respond"]')).toHaveCount(0);

    await expectNoSeriousOrCriticalAxeViolations(page);
  });

  test("non-parties get an access message and unknown ids render not found", async ({
    page,
  }) => {
    await injectWallet(page, NON_PARTY);
    await installDisputeRoutes(page);

    await page.goto(`/disputes/${DISPUTE_RESOLVED}`);
    await expect(
      page.getByRole("heading", {
        name: "You do not have access to this dispute",
      })
    ).toBeVisible();
    await expect(page.getByTestId("dispute-access-denied")).toBeVisible();
    await expect(page.getByTestId("dispute-detail")).toHaveCount(0);
    const bodyText = (await page.locator("body").textContent()) || "";
    expect(bodyText).not.toContain("Damaged goods claim");
    expect(bodyText).not.toContain(INVOICE_B);
    expect(bodyText).not.toContain("Hidden Supplies Inc");
    await expect(page.locator('a[href*="/respond"]')).toHaveCount(0);
    await expectNoSeriousOrCriticalAxeViolations(page);

    await page.goto(`/disputes/${DISPUTE_UNKNOWN}`);
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    await expect(page.getByTestId("dispute-detail")).toHaveCount(0);
  });
});
