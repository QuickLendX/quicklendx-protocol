/**
 * Business dashboard view model (issue #3436).
 *
 * Pure functions only: everything the dashboard shows is derived here from the
 * invoices and settlements the API already returns, so the page component stays
 * a thin renderer and every rule in `docs/ux/business-dashboard.md` is unit
 * testable without a DOM or a network.
 *
 * Three spec rules are load bearing and are enforced in this file rather than
 * left to the components:
 *
 *  1. Money is never silently invented. The API exposes `amount` and `status`,
 *     not `funded_amount`, so a Funded/Paid invoice counts as fully funded and
 *     nothing else does. `expectedPayout` deducts the platform fee up front,
 *     which the spec calls critical ("shows net cash, not gross").
 *  2. Estimates are labelled as estimates. `expectedFunding` reproduces the
 *     spec's confidence heuristic, but the dashboard has no per-invoice bid
 *     count, so the bid term is honestly zero and the label says so.
 *  3. Disputes never leak their contents. Alerts carry a severity and a link,
 *     never a reason string or an investor identity.
 */

import type {
  Dispute,
  Invoice,
  Settlement,
} from "@/app/business/invoices/_lib/data";

/** Platform fee applied to a funded invoice before payout. */
export const FEE_RATE = 0.03;

const MS_PER_DAY = 86_400_000;

export type PipelineStage =
  | "created"
  | "pending"
  | "funded"
  | "settled"
  | "disputed";

export interface PipelineStageDefinition {
  id: PipelineStage;
  label: string;
  description: string;
  /** Hash the pipeline box links to, so the strip stays URL driven. */
  filter: string;
}

export const PIPELINE_STAGES: readonly PipelineStageDefinition[] = [
  {
    id: "created",
    label: "Created",
    description: "Invoice uploaded, waiting for a first bid",
    filter: "Pending",
  },
  {
    id: "pending",
    label: "Pending",
    description: "Bids received, in evaluation",
    filter: "Verified",
  },
  {
    id: "funded",
    label: "Funded",
    description: "Funds in escrow, awaiting settlement",
    filter: "Funded",
  },
  {
    id: "settled",
    label: "Settled",
    description: "Paid in full, funds transferred",
    filter: "Paid",
  },
  {
    id: "disputed",
    label: "Disputed",
    description: "Disputed or defaulted, under review",
    filter: "Defaulted",
  },
];

/**
 * Map a backend invoice status onto the user-facing pipeline stage.
 * `Cancelled` has no stage of its own: the spec keeps the pipeline
 * forward-only, so a cancelled invoice is counted in the total and nowhere
 * else rather than being forced into a stage it did not reach.
 */
export function stageOf(invoice: Invoice): PipelineStage | null {
  switch (invoice.status) {
    case "Pending":
      return "created";
    case "Verified":
      return "pending";
    case "Funded":
      return "funded";
    case "Paid":
      return "settled";
    case "Defaulted":
      return "disputed";
    default:
      return null;
  }
}

export interface PipelineSummary {
  counts: Record<PipelineStage, number>;
  /** Sum of the stage counts; can be less than `total` for cancelled invoices. */
  staged: number;
  total: number;
  /** True when every invoice landed in a stage. */
  complete: boolean;
}

export function pipelineSummary(invoices: Invoice[]): PipelineSummary {
  const counts: Record<PipelineStage, number> = {
    created: 0,
    pending: 0,
    funded: 0,
    settled: 0,
    disputed: 0,
  };

  for (const invoice of invoices) {
    const stage = stageOf(invoice);
    if (stage) counts[stage] += 1;
  }

  const staged = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return {
    counts,
    staged,
    total: invoices.length,
    complete: staged === invoices.length,
  };
}

// ---------------------------------------------------------------------------
// money and dates
// ---------------------------------------------------------------------------

/** Parse an integer-string amount (stroop-free whole units) into a number. */
export function toNumber(raw: string | number): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

const amountFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatAmount(raw: string | number): string {
  return amountFormatter.format(toNumber(raw));
}

export function formatCurrency(raw: string | number, currency = "USDC"): string {
  return `${formatAmount(raw)} ${currency}`;
}

/** Percentage with one decimal, clamped to 0..100 for progress bars. */
export function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toFixed(1)}%`;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function daysBetween(fromMs: number, toMs: number): number {
  return (toMs - fromMs) / MS_PER_DAY;
}

/** Whole days left before `dueDate`; negative when overdue. */
export function daysRemaining(dueDate: number, now: number): number {
  return Math.floor(daysBetween(now, dueDate));
}

export function formatDue(dueDate: number, now: number): string {
  const days = daysRemaining(dueDate, now);
  if (days === 0) return "due today";
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} remaining`;
  const overdue = Math.abs(days);
  return `${overdue} day${overdue === 1 ? "" : "s"} overdue`;
}

/** Date only, no time: receipts are accounting records, not events. */
export function formatDate(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

/** Truncated invoice reference used in tables, e.g. INV-0x1234…abcd. */
export function invoiceRef(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// section 1: at-a-glance metrics
// ---------------------------------------------------------------------------

export interface DashboardMetrics {
  totalInvoices: number;
  fundedCount: number;
  /** Invoices whose status is Funded or Paid, counted at face value. */
  totalFunded: number;
  openCount: number;
  pendingFunding: number;
  pendingFundingPercent: number;
  fees: number;
  /** Net cash after fees, which is the number the spec calls critical. */
  expectedPayout: number;
  /** Median days from creation to funding, over invoices that have funded. */
  avgTimeToFundDays: number | null;
  activeDisputes: number;
  disputePercent: number;
  settledCount: number;
  settledAmount: number;
  currency: string;
}

function isFunded(invoice: Invoice): boolean {
  return invoice.status === "Funded" || invoice.status === "Paid";
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function computeMetrics(invoices: Invoice[]): DashboardMetrics {
  let totalFunded = 0;
  let fundedCount = 0;
  let pendingFunding = 0;
  let openCount = 0;
  let activeDisputes = 0;
  let settledCount = 0;
  let settledAmount = 0;
  const timeToFund: number[] = [];

  for (const invoice of invoices) {
    const amount = toNumber(invoice.amount);

    if (isFunded(invoice)) {
      totalFunded += amount;
      fundedCount += 1;
      const span = daysBetween(invoice.created_at, invoice.updated_at);
      if (Number.isFinite(span) && span >= 0) timeToFund.push(span);
    } else if (invoice.status === "Pending" || invoice.status === "Verified") {
      pendingFunding += amount;
      openCount += 1;
    }

    if (invoice.status === "Defaulted") activeDisputes += 1;
    if (invoice.status === "Paid") {
      settledCount += 1;
      settledAmount += amount;
    }
  }

  const fees = totalFunded * FEE_RATE;
  const totalInvoices = invoices.length;
  const pipelineValue = totalFunded + pendingFunding;

  return {
    totalInvoices,
    fundedCount,
    totalFunded,
    openCount,
    pendingFunding,
    pendingFundingPercent:
      pipelineValue > 0 ? (pendingFunding / pipelineValue) * 100 : 0,
    fees,
    expectedPayout: totalFunded - fees,
    avgTimeToFundDays: median(timeToFund),
    activeDisputes,
    disputePercent:
      totalInvoices > 0 ? (activeDisputes / totalInvoices) * 100 : 0,
    settledCount,
    settledAmount,
    currency: invoices[0]?.currency ?? "USDC",
  };
}

// ---------------------------------------------------------------------------
// section 2: alerts and next actions
// ---------------------------------------------------------------------------

export type AlertSeverity = "urgent" | "warning" | "info" | "success";

export interface DashboardAlert {
  id: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
  /** Lower sorts first; the spec always shows disputes and overdue items on top. */
  rank: number;
}

/** The spec caps the visible list at five and groups the rest. */
export const MAX_VISIBLE_ALERTS = 5;

/**
 * Alerts are derived, not stored: dismissing one only hides it client side, and
 * it comes back if the underlying invoice state changes, exactly as the spec's
 * behavioural rules require.
 */
export function buildAlerts(
  invoices: Invoice[],
  settlements: Settlement[],
  now: number
): DashboardAlert[] {
  const alerts: DashboardAlert[] = [];

  for (const invoice of invoices) {
    if (invoice.status === "Defaulted") {
      alerts.push({
        id: `dispute-${invoice.id}`,
        severity: "urgent",
        title: `Invoice ${invoiceRef(invoice.id)} is disputed or in default`,
        detail: `Amount ${formatCurrency(invoice.amount, invoice.currency)}. Open the invoice to review and respond; the reason is only shown on the detail page.`,
        actionLabel: "View and respond",
        href: `/business/invoices/${encodeURIComponent(invoice.id)}`,
        rank: 0,
      });
      continue;
    }

    if (invoice.status === "Funded" && daysRemaining(invoice.due_date, now) < 0) {
      const overdue = Math.abs(daysRemaining(invoice.due_date, now));
      alerts.push({
        id: `overdue-${invoice.id}`,
        severity: "warning",
        title: `Invoice ${invoiceRef(invoice.id)} settlement is overdue for ${overdue} day${overdue === 1 ? "" : "s"}`,
        detail: `Amount ${formatCurrency(invoice.amount, invoice.currency)}. Overdue does not mean a payout is guaranteed; contact support if it remains unsettled.`,
        actionLabel: "View invoice",
        href: `/business/invoices/${encodeURIComponent(invoice.id)}`,
        rank: 1,
      });
    }
  }

  const awaitingBids = invoices.filter((invoice) => invoice.status === "Pending");
  if (awaitingBids.length > 0) {
    const total = awaitingBids.reduce(
      (sum, invoice) => sum + toNumber(invoice.amount),
      0
    );
    alerts.push({
      id: "awaiting-bids",
      severity: "info",
      title: `${awaitingBids.length} invoice${awaitingBids.length === 1 ? "" : "s"} awaiting a first bid`,
      detail: `Total ${formatCurrency(total, awaitingBids[0].currency)}. Nothing is required yet; monitor for investor interest.`,
      actionLabel: "View pipeline",
      href: "#pipeline",
      rank: 2,
    });
  }

  const readyToSettle = settlements.filter(
    (settlement) => settlement.status === "Pending" || settlement.status === "Processing"
  );
  if (readyToSettle.length > 0) {
    const total = readyToSettle.reduce(
      (sum, settlement) => sum + toNumber(settlement.amount),
      0
    );
    alerts.push({
      id: "ready-to-settle",
      severity: "info",
      title: `${readyToSettle.length} settlement${readyToSettle.length === 1 ? "" : "s"} in progress`,
      detail: `Total ${formatCurrency(total)}. These move to paid when the transfer confirms.`,
      actionLabel: "View settlements",
      href: "/business/settlements",
      rank: 3,
    });
  }

  const awaitingAcceptance = invoices.filter(
    (invoice) => invoice.status === "Verified"
  );
  if (awaitingAcceptance.length > 0) {
    alerts.push({
      id: "bids-to-review",
      severity: "info",
      title: `${awaitingAcceptance.length} invoice${awaitingAcceptance.length === 1 ? "" : "s"} with bids to review`,
      detail: "Accept a bid to move the invoice into funding.",
      actionLabel: "Review bids",
      href: "#funding",
      rank: 4,
    });
  }

  const settledRecently = settlements.filter(
    (settlement) => settlement.status === "Paid"
  );
  if (settledRecently.length > 0) {
    alerts.push({
      id: "settled-recently",
      severity: "success",
      title: `${settledRecently.length} settlement${settledRecently.length === 1 ? "" : "s"} paid out`,
      detail: "Receipts are available below and can be exported for accounting.",
      actionLabel: "View receipts",
      href: "#receipts",
      rank: 5,
    });
  }

  return alerts.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// section 4: funding progress
// ---------------------------------------------------------------------------

export interface FundingProgressItem {
  invoiceId: string;
  reference: string;
  amount: number;
  currency: string;
  funded: number;
  progressPercent: number;
  remaining: number;
  dueLabel: string;
  dueDate: number;
  /** Heuristic 0..100, never a promise. */
  confidence: number;
  estimateLabel: string;
}

/**
 * The spec's confidence heuristic, minus the term it needs data we do not have:
 *
 *   confidence = min(100, progress + bidCount*15 - daysSinceCreation*5 + match*20)
 *
 * Bid counts per invoice are not on the list endpoint, so that term is 0 and the
 * label says the estimate ignores bids. Returning a number that pretended to
 * know bid depth would be worse than a narrower, honest estimate.
 */
export function fundingConfidence(
  progressPercent: number,
  daysSinceCreation: number
): number {
  const score = progressPercent - Math.max(0, daysSinceCreation) * 5;
  return Math.round(clampPercent(score));
}

export function fundingProgress(
  invoices: Invoice[],
  now: number,
  limit = 5
): FundingProgressItem[] {
  const active = invoices.filter(
    (invoice) => invoice.status === "Funded" || invoice.status === "Verified"
  );

  return active
    .map((invoice) => {
      const amount = toNumber(invoice.amount);
      // Without a funded_amount column, a Funded invoice is fully funded and a
      // Verified invoice (bids open, nothing accepted) is not funded yet.
      const funded = invoice.status === "Funded" ? amount : 0;
      const progressPercent =
        amount > 0 ? clampPercent((funded / amount) * 100) : 0;
      const daysSinceCreation = Math.max(
        0,
        daysBetween(invoice.created_at, now)
      );

      return {
        invoiceId: invoice.id,
        reference: invoiceRef(invoice.id),
        amount,
        currency: invoice.currency,
        funded,
        progressPercent,
        remaining: Math.max(0, amount - funded),
        dueLabel: formatDue(invoice.due_date, now),
        dueDate: invoice.due_date,
        confidence: fundingConfidence(progressPercent, daysSinceCreation),
        estimateLabel:
          "Estimated from progress and age; bid depth is not included.",
      };
    })
    .sort(
      (a, b) =>
        a.progressPercent - b.progressPercent || a.dueDate - b.dueDate
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// section 5: settlement receipts
// ---------------------------------------------------------------------------

export interface SettlementRow {
  id: string;
  invoiceId: string;
  reference: string;
  date: string;
  timestamp: number;
  amount: number;
  fee: number;
  net: number;
  status: Settlement["status"];
}

export function settlementRows(settlements: Settlement[]): SettlementRow[] {
  return [...settlements]
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((settlement) => {
      const amount = toNumber(settlement.amount);
      const fee = amount * FEE_RATE;
      return {
        id: settlement.id,
        invoiceId: settlement.invoice_id,
        reference: invoiceRef(settlement.invoice_id),
        date: formatDate(settlement.timestamp),
        timestamp: settlement.timestamp,
        amount,
        fee,
        net: amount - fee,
        status: settlement.status,
      };
    });
}

export interface SettlementTotals {
  amount: number;
  fees: number;
  net: number;
}

export function settlementTotals(rows: SettlementRow[]): SettlementTotals {
  return rows.reduce<SettlementTotals>(
    (totals, row) => ({
      amount: totals.amount + row.amount,
      fees: totals.fees + row.fee,
      net: totals.net + row.net,
    }),
    { amount: 0, fees: 0, net: 0 }
  );
}

// ---------------------------------------------------------------------------
// section 6: disputes
// ---------------------------------------------------------------------------

export interface DisputeSummary {
  active: number;
  total: number;
  items: Array<{
    id: string;
    invoiceId: string;
    reference: string;
    status: Dispute["status"];
    opened: string;
    /** Reason is present in the API but is deliberately not surfaced in a list. */
    hasReason: boolean;
  }>;
}

const RESOLVED_DISPUTE_STATUSES: ReadonlyArray<Dispute["status"]> = [
  "None",
  "Resolved",
];

export function disputeSummary(disputes: Dispute[]): DisputeSummary {
  const active = disputes.filter(
    (dispute) => !RESOLVED_DISPUTE_STATUSES.includes(dispute.status)
  );

  return {
    active: active.length,
    total: disputes.length,
    items: disputes.map((dispute) => ({
      id: dispute.id,
      invoiceId: dispute.invoice_id,
      reference: invoiceRef(dispute.invoice_id),
      status: dispute.status,
      opened: formatDate(dispute.created_at),
      hasReason: dispute.reason.trim().length > 0,
    })),
  };
}

export function disputeStatusLabel(status: Dispute["status"]): string {
  switch (status) {
    case "Disputed":
      return "Awaiting response";
    case "UnderReview":
      return "Under review";
    case "Resolved":
      return "Resolved";
    default:
      return "No dispute";
  }
}
