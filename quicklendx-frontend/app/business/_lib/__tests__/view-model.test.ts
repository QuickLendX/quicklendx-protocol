import type {
  Dispute,
  Invoice,
  Settlement,
} from "@/app/business/invoices/_lib/data";
import {
  buildAlerts,
  computeMetrics,
  daysRemaining,
  disputeSummary,
  formatAmount,
  formatDue,
  formatPercent,
  fundingConfidence,
  fundingProgress,
  invoiceRef,
  MAX_VISIBLE_ALERTS,
  pipelineSummary,
  settlementRows,
  settlementTotals,
  stageOf,
} from "@/app/business/_lib/view-model";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const DAY = 86_400_000;

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: "0x" + "a".repeat(64),
    business: "GBUSINESS",
    amount: "5000",
    currency: "USDC",
    due_date: NOW + 30 * DAY,
    status: "Pending",
    description: "",
    category: "Services",
    tags: [],
    created_at: NOW - 2 * DAY,
    updated_at: NOW - 2 * DAY,
    ...overrides,
  } as Invoice;
}

function settlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: "settlement-1",
    invoice_id: "0x" + "b".repeat(64),
    amount: "5000",
    payer: "GPAYER",
    recipient: "GBUSINESS",
    timestamp: NOW - DAY,
    status: "Paid",
    ...overrides,
  } as Settlement;
}

function dispute(overrides: Partial<Dispute> = {}): Dispute {
  return {
    id: "dispute-1",
    invoice_id: "0x" + "c".repeat(64),
    initiator: "GINVESTOR",
    reason: "Quality concern about the delivered goods",
    status: "Disputed",
    created_at: NOW - 3 * DAY,
    ...overrides,
  } as Dispute;
}

describe("stage mapping", () => {
  it("maps every biddable status onto a user-facing stage", () => {
    expect(stageOf(invoice({ status: "Pending" }))).toBe("created");
    expect(stageOf(invoice({ status: "Verified" }))).toBe("pending");
    expect(stageOf(invoice({ status: "Funded" }))).toBe("funded");
    expect(stageOf(invoice({ status: "Paid" }))).toBe("settled");
    expect(stageOf(invoice({ status: "Defaulted" }))).toBe("disputed");
  });

  it("keeps cancelled invoices out of the pipeline rather than inventing a stage", () => {
    expect(stageOf(invoice({ status: "Cancelled" }))).toBeNull();
  });
});

describe("pipelineSummary", () => {
  it("counts each stage once and reports the unstaged remainder", () => {
    const summary = pipelineSummary([
      invoice({ status: "Pending" }),
      invoice({ status: "Pending" }),
      invoice({ status: "Verified" }),
      invoice({ status: "Funded" }),
      invoice({ status: "Paid" }),
      invoice({ status: "Defaulted" }),
      invoice({ status: "Cancelled" }),
    ]);

    expect(summary.counts).toEqual({
      created: 2,
      pending: 1,
      funded: 1,
      settled: 1,
      disputed: 1,
    });
    expect(summary.staged).toBe(6);
    expect(summary.total).toBe(7);
    expect(summary.complete).toBe(false);
  });

  it("reports a complete pipeline when no invoice is cancelled", () => {
    expect(pipelineSummary([invoice({ status: "Paid" })]).complete).toBe(true);
  });
});

describe("computeMetrics", () => {
  it("sums funded, pending and settled amounts and deducts the fee up front", () => {
    const metrics = computeMetrics([
      invoice({ id: "a", status: "Funded", amount: "5000" }),
      invoice({ id: "b", status: "Paid", amount: "3500" }),
      invoice({ id: "c", status: "Pending", amount: "8200" }),
      invoice({ id: "d", status: "Verified", amount: "2100" }),
      invoice({ id: "e", status: "Defaulted", amount: "1000" }),
      invoice({ id: "f", status: "Cancelled", amount: "999" }),
    ]);

    expect(metrics.totalInvoices).toBe(6);
    expect(metrics.fundedCount).toBe(2);
    expect(metrics.totalFunded).toBe(8500);
    expect(metrics.fees).toBeCloseTo(255);
    expect(metrics.expectedPayout).toBeCloseTo(8245);
    expect(metrics.openCount).toBe(2);
    expect(metrics.pendingFunding).toBe(10300);
    expect(metrics.activeDisputes).toBe(1);
    expect(metrics.settledCount).toBe(1);
    expect(metrics.settledAmount).toBe(3500);
  });

  it("splits pending against funded for the pipeline percentage", () => {
    const metrics = computeMetrics([
      invoice({ id: "a", status: "Funded", amount: "5000" }),
      invoice({ id: "b", status: "Verified", amount: "5000" }),
    ]);

    expect(metrics.pendingFundingPercent).toBeCloseTo(50);
  });

  it("takes the median time to fund, not the mean", () => {
    const metrics = computeMetrics([
      invoice({ id: "a", status: "Funded", created_at: NOW - 2 * DAY, updated_at: NOW }),
      invoice({ id: "b", status: "Funded", created_at: NOW - 4 * DAY, updated_at: NOW }),
      invoice({ id: "c", status: "Paid", created_at: NOW - 30 * DAY, updated_at: NOW }),
    ]);

    expect(metrics.avgTimeToFundDays).toBe(4);
  });

  it("returns null rather than zero when nothing has funded", () => {
    expect(computeMetrics([]).avgTimeToFundDays).toBeNull();
    expect(computeMetrics([invoice({ status: "Pending" })]).avgTimeToFundDays).toBeNull();
  });

  it("does not divide by zero on an empty book", () => {
    const metrics = computeMetrics([]);
    expect(metrics.totalInvoices).toBe(0);
    expect(metrics.pendingFundingPercent).toBe(0);
    expect(metrics.disputePercent).toBe(0);
    expect(metrics.expectedPayout).toBe(0);
  });
});

describe("buildAlerts", () => {
  it("puts disputes first and never leaks the dispute reason", () => {
    const alerts = buildAlerts(
      [invoice({ id: "0x" + "d".repeat(64), status: "Defaulted" })],
      [],
      NOW
    );

    expect(alerts[0].severity).toBe("urgent");
    expect(alerts[0].href).toContain("/business/invoices/");
    expect(JSON.stringify(alerts)).not.toContain("Quality concern");
  });

  it("flags an overdue settlement without promising a payout", () => {
    const alerts = buildAlerts(
      [invoice({ status: "Funded", due_date: NOW - 2 * DAY })],
      [],
      NOW
    );

    const overdue = alerts.find((alert) => alert.severity === "warning");
    expect(overdue).toBeDefined();
    expect(overdue?.title).toContain("2 days");
    expect(overdue?.detail.toLowerCase()).toContain("does not mean");
  });

  it("does not flag an invoice that is due in the future", () => {
    const alerts = buildAlerts(
      [invoice({ status: "Funded", due_date: NOW + 3 * DAY })],
      [],
      NOW
    );
    expect(alerts.some((alert) => alert.severity === "warning")).toBe(false);
  });

  it("reports invoices awaiting bids and in-progress settlements", () => {
    const alerts = buildAlerts(
      [invoice({ status: "Pending" }), invoice({ id: "0x" + "e".repeat(64), status: "Verified" })],
      [settlement({ status: "Processing" }), settlement({ id: "s2", status: "Paid" })],
      NOW
    );

    expect(alerts.map((alert) => alert.id)).toEqual(
      expect.arrayContaining(["awaiting-bids", "bids-to-review", "ready-to-settle", "settled-recently"])
    );
  });

  it("returns nothing to action on a quiet book", () => {
    expect(buildAlerts([], [], NOW)).toEqual([]);
  });

  it("exposes at most five alerts, ranked by severity", () => {
    const alerts = buildAlerts(
      [
        invoice({ id: "0x" + "1".repeat(64), status: "Defaulted" }),
        invoice({ id: "0x" + "2".repeat(64), status: "Defaulted" }),
        invoice({ id: "0x" + "3".repeat(64), status: "Funded", due_date: NOW - DAY }),
        invoice({ id: "0x" + "4".repeat(64), status: "Funded", due_date: NOW - DAY }),
        invoice({ id: "0x" + "5".repeat(64), status: "Pending" }),
        invoice({ id: "0x" + "6".repeat(64), status: "Verified" }),
      ],
      [],
      NOW
    );

    expect(alerts.length).toBeGreaterThan(MAX_VISIBLE_ALERTS);
    expect(alerts.slice(0, 2).every((alert) => alert.severity === "urgent")).toBe(true);
    expect(alerts[2].severity).toBe("warning");
  });
});

describe("fundingConfidence", () => {
  it("clamps between 0 and 100", () => {
    expect(fundingConfidence(120, 0)).toBe(100);
    expect(fundingConfidence(0, 60)).toBe(0);
    expect(fundingConfidence(60, 2)).toBe(50);
  });
});

describe("fundingProgress", () => {
  it("treats a funded invoice as fully funded because the API has no partial amount", () => {
    const [item] = fundingProgress([invoice({ status: "Funded", amount: "5000" })], NOW);

    expect(item.funded).toBe(5000);
    expect(item.progressPercent).toBe(100);
    expect(item.remaining).toBe(0);
  });

  it("shows a verified invoice as unfunded and sorts the least funded first", () => {
    const items = fundingProgress(
      [
        invoice({ id: "0x" + "1".repeat(64), status: "Funded", amount: "5000" }),
        invoice({ id: "0x" + "2".repeat(64), status: "Verified", amount: "8200" }),
        invoice({ id: "0x" + "3".repeat(64), status: "Paid", amount: "100" }),
      ],
      NOW
    );

    expect(items).toHaveLength(2);
    expect(items[0].progressPercent).toBe(0);
    expect(items[0].remaining).toBe(8200);
    expect(items[1].progressPercent).toBe(100);
  });

  it("caps the list and labels the estimate honestly", () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      invoice({
        id: `0x${String(index).repeat(10)}`.padEnd(66, "0"),
        status: "Verified",
        amount: String(1000 + index),
      })
    );

    const items = fundingProgress(many, NOW, 5);
    expect(items).toHaveLength(5);
    expect(items[0].estimateLabel.toLowerCase()).toContain("bid depth is not included");
  });

  it("reports the due date relative to now", () => {
    const items = fundingProgress(
      [invoice({ status: "Verified", due_date: NOW - 3 * DAY })],
      NOW
    );
    expect(items[0].dueLabel).toBe("3 days overdue");
  });
});

describe("settlementRows", () => {
  it("sorts newest first and splits the fee from the net payout", () => {
    const rows = settlementRows([
      settlement({ id: "old", timestamp: NOW - 5 * DAY, amount: "5000" }),
      settlement({ id: "new", timestamp: NOW - DAY, amount: "3500" }),
    ]);

    expect(rows.map((row) => row.id)).toEqual(["new", "old"]);
    expect(rows[0].fee).toBeCloseTo(105);
    expect(rows[0].net).toBeCloseTo(3395);
    expect(rows[0].date).toBe("12/22/2026");
  });

  it("totals amount, fees and net payout", () => {
    const totals = settlementTotals(
      settlementRows([
        settlement({ id: "a", amount: "5000" }),
        settlement({ id: "b", amount: "3500" }),
      ])
    );

    expect(totals.amount).toBe(8500);
    expect(totals.fees).toBeCloseTo(255);
    expect(totals.net).toBeCloseTo(8245);
  });

  it("totals to zero for no settlements", () => {
    expect(settlementTotals([])).toEqual({ amount: 0, fees: 0, net: 0 });
  });
});

describe("disputeSummary", () => {
  it("counts only unresolved disputes as active and hides the reason text", () => {
    const summary = disputeSummary([
      dispute({ id: "1", status: "Disputed" }),
      dispute({ id: "2", status: "UnderReview" }),
      dispute({ id: "3", status: "Resolved" }),
      dispute({ id: "4", status: "None", reason: "" }),
    ]);

    expect(summary.active).toBe(2);
    expect(summary.total).toBe(4);
    expect(summary.items[0].hasReason).toBe(true);
    expect(summary.items[3].hasReason).toBe(false);
    expect(JSON.stringify(summary)).not.toContain("Quality concern");
  });
});

describe("formatting helpers", () => {
  it("formats amounts with two decimals and grouping", () => {
    expect(formatAmount("5000")).toBe("5,000.00");
    expect(formatAmount("766.5")).toBe("766.50");
    expect(formatAmount("not-a-number")).toBe("0.00");
  });

  it("formats percentages with one decimal", () => {
    expect(formatPercent(42.345)).toBe("42.3%");
    expect(formatPercent(Number.NaN)).toBe("0.0%");
  });

  it("counts whole days and describes due dates", () => {
    expect(daysRemaining(NOW + 2.5 * DAY, NOW)).toBe(2);
    expect(formatDue(NOW + 2 * DAY, NOW)).toBe("2 days remaining");
    expect(formatDue(NOW, NOW)).toBe("due today");
    expect(formatDue(NOW - DAY, NOW)).toBe("1 day overdue");
  });

  it("shortens long invoice ids but leaves short ones alone", () => {
    expect(invoiceRef("short")).toBe("short");
    expect(invoiceRef("0x" + "a".repeat(62))).toBe("0xaaaaaa…aaaa");
  });
});
