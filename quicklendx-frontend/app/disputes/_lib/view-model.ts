/**
 * Pure view-model helpers for the disputes center (`/disputes` and
 * `/disputes/[id]`).
 *
 * Everything in this module is deterministic and side-effect free so it can
 * be unit tested without React, the network or the wallet. The rules follow
 * docs/DISPUTE.md, docs/dispute-timeline-invariants.md,
 * docs/ux/dispute-response-composer.md and docs/ux/content-style-guide.md.
 */

import type { Dispute, Invoice } from "@/app/lib/api/endpoints";

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type DisputeUiStatus = "Open" | "UnderReview" | "Resolved" | "Rejected";

export type DisputeFilter = "All" | DisputeUiStatus;

export const DISPUTE_FILTERS: readonly DisputeFilter[] = [
  "All",
  "Open",
  "UnderReview",
  "Resolved",
  "Rejected",
] as const;

export const DISPUTE_FILTER_LABELS: Record<DisputeFilter, string> = {
  All: "All",
  Open: "Open",
  UnderReview: "Under review",
  Resolved: "Resolved",
  Rejected: "Rejected",
};

export interface DisputeStatusMeta {
  status: DisputeUiStatus;
  /** Sentence-case status label per the content style guide. */
  label: string;
  /** Colour classes aligned with app/components/invoice-status.ts. */
  badgeClass: string;
  railClass: string;
  dotClass: string;
}

export const DISPUTE_STATUS_META: Record<DisputeUiStatus, DisputeStatusMeta> = {
  Open: {
    status: "Open",
    label: "Open",
    // amber — mirrors Pending in invoice-status.ts (needs attention / waiting)
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    railClass: "border-l-amber-400",
    dotClass: "bg-amber-500",
  },
  UnderReview: {
    status: "UnderReview",
    label: "Under review",
    // blue — mirrors Verified in invoice-status.ts (in progress)
    badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
    railClass: "border-l-blue-500",
    dotClass: "bg-blue-600",
  },
  Resolved: {
    status: "Resolved",
    label: "Resolved",
    // emerald — mirrors Paid in invoice-status.ts (settled / closed well)
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    railClass: "border-l-emerald-500",
    dotClass: "bg-emerald-600",
  },
  Rejected: {
    status: "Rejected",
    label: "Rejected",
    // rose — mirrors Defaulted in invoice-status.ts (adverse / closed)
    badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
    railClass: "border-l-rose-600",
    dotClass: "bg-rose-600",
  },
};

/**
 * Maps the wire status values onto the four user-facing statuses.
 * The contract uses `Disputed` for a newly opened dispute while newer API
 * surfaces use `Open`; both are presented as `Open`. `None` means no dispute
 * exists and returns null.
 */
export function normalizeDisputeStatus(
  status: string | null | undefined
): DisputeUiStatus | null {
  switch (status) {
    case "Open":
    case "Disputed":
      return "Open";
    case "UnderReview":
      return "UnderReview";
    case "Resolved":
      return "Resolved";
    case "Rejected":
      return "Rejected";
    default:
      return null;
  }
}

export function getDisputeStatusMeta(status: string): DisputeStatusMeta {
  const normalized = normalizeDisputeStatus(status) ?? "Open";
  return DISPUTE_STATUS_META[normalized];
}

export function isActiveDispute(dispute: Pick<Dispute, "status">): boolean {
  const status = normalizeDisputeStatus(dispute.status);
  return status === "Open" || status === "UnderReview";
}

export function isFinalDispute(dispute: Pick<Dispute, "status">): boolean {
  const status = normalizeDisputeStatus(dispute.status);
  return status === "Resolved" || status === "Rejected";
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

export type DisputeRole = "business" | "investor";

export interface RoleInvoiceLike {
  id: string;
  business?: string | null;
  investor?: string | null;
}

function sameAddress(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  return a.trim() === b.trim();
}

/**
 * Detects the connected wallet's relationship to an invoice.
 *
 * - The business is identified by `invoice.business`.
 * - The investor is identified either by `invoice.investor` (when the API
 *   includes it) or by membership in the investor's portfolio invoice ids
 *   returned by `listPortfolio`.
 *
 * Returns null when the wallet is not a party to the invoice.
 */
export function detectDisputeRole(
  invoice: RoleInvoiceLike,
  wallet: string | null | undefined,
  portfolioInvoiceIds?: Iterable<string> | null
): DisputeRole | null {
  if (!wallet || !wallet.trim()) return null;
  if (sameAddress(invoice.business, wallet)) return "business";
  if (sameAddress(invoice.investor, wallet)) return "investor";
  if (portfolioInvoiceIds) {
    for (const id of portfolioInvoiceIds) {
      if (id === invoice.id) return "investor";
    }
  }
  return null;
}

export function isDisputeParty(
  invoice: RoleInvoiceLike,
  wallet: string | null | undefined,
  portfolioInvoiceIds?: Iterable<string> | null
): boolean {
  return detectDisputeRole(invoice, wallet, portfolioInvoiceIds) !== null;
}

// ---------------------------------------------------------------------------
// Deadlines
// ---------------------------------------------------------------------------

export type DeadlineStateKind =
  | "none"
  | "normal"
  | "warning"
  | "urgent"
  | "overdue";

export interface DeadlineState {
  kind: DeadlineStateKind;
  /** Milliseconds remaining (negative when overdue), null when no deadline. */
  msRemaining: number | null;
  /** Exact UTC timestamp formatted per the content style guide. */
  exactLabel: string | null;
  /** Short relative supplement, e.g. "2 days, 4 hours remaining". */
  relativeLabel: string | null;
  /** Full label combining exact date and relative supplement. */
  label: string | null;
  /** Colour classes consistent with the urgency thresholds in the UX spec. */
  textClass: string;
  badgeClass: string;
}

/** Converts unix seconds-or-milliseconds into epoch milliseconds. */
export function toTimestampMs(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  // Timestamps below 10_000_000_000 are in seconds (works until year 2286).
  return value < 10_000_000_000 ? value * 1000 : value;
}

/**
 * Extracts the response deadline from the dispute record. Accepts the field
 * names used by the different API versions.
 */
export function getResponseDeadlineMs(
  dispute: Partial<Dispute> | null | undefined
): number | null {
  if (!dispute) return null;
  const candidates = [
    dispute.response_deadline,
    dispute.deadline,
    dispute.respond_by,
    dispute.response_due_at,
  ];
  for (const candidate of candidates) {
    const ms = toTimestampMs(candidate);
    if (ms !== null) return ms;
  }
  return null;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formats an epoch-ms timestamp as `May 1, 2026, 14:30 UTC` per
 * docs/ux/content-style-guide.md.
 */
export function formatUtcDateTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}, ${pad2(
    date.getUTCHours()
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

/** Formats a unix-seconds/ms date as `May 1, 2026`. */
export function formatUtcDate(timestamp: number | null | undefined): string {
  const ms = toTimestampMs(timestamp);
  if (ms === null) return "—";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(timestamp);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** Human readable remaining/elapsed duration for a deadline. */
export function formatRelativeDuration(msRemaining: number): string {
  const abs = Math.abs(msRemaining);
  const totalMinutes = Math.floor(abs / 60_000);
  if (totalMinutes < 1) {
    return msRemaining >= 0 ? "less than a minute remaining" : "just overdue";
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (days === 0 && hours === 0) {
    parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  }

  const phrase = parts.join(", ");
  if (msRemaining < 0) {
    return `overdue by ${phrase}`;
  }
  return `${phrase} remaining`;
}

export function getDeadlineState(
  deadlineMs: number | null | undefined,
  nowMs: number = Date.now()
): DeadlineState {
  if (deadlineMs === null || deadlineMs === undefined || !Number.isFinite(deadlineMs)) {
    return {
      kind: "none",
      msRemaining: null,
      exactLabel: null,
      relativeLabel: null,
      label: null,
      textClass: "text-[#64748B]",
      badgeClass: "bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]",
    };
  }

  const msRemaining = deadlineMs - nowMs;
  const exactLabel = formatUtcDateTime(deadlineMs);
  const relativeLabel = formatRelativeDuration(msRemaining);
  const label = `${exactLabel} (${relativeLabel})`;

  let kind: DeadlineStateKind;
  let textClass: string;
  let badgeClass: string;

  if (msRemaining <= 0) {
    kind = "overdue";
    textClass = "text-rose-700";
    badgeClass = "bg-rose-50 text-rose-800 border-rose-200";
  } else if (msRemaining <= 12 * 60 * 60 * 1000) {
    kind = "urgent";
    textClass = "text-rose-700";
    badgeClass = "bg-rose-50 text-rose-800 border-rose-200";
  } else if (msRemaining <= 48 * 60 * 60 * 1000) {
    kind = "warning";
    textClass = "text-amber-700";
    badgeClass = "bg-amber-50 text-amber-800 border-amber-200";
  } else {
    kind = "normal";
    textClass = "text-[#64748B]";
    badgeClass = "bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]";
  }

  return { kind, msRemaining, exactLabel, relativeLabel, label, textClass, badgeClass };
}

// ---------------------------------------------------------------------------
// Response eligibility & action-needed marker
// ---------------------------------------------------------------------------

export function hasUserResponded(
  dispute: Partial<Dispute> | null | undefined
): boolean {
  if (!dispute) return false;
  if (dispute.has_responded === true) return true;
  return (
    toTimestampMs(dispute.responded_at) !== null ||
    toTimestampMs(dispute.user_response_submitted_at) !== null
  );
}

export function isDisputeInitiator(
  dispute: Pick<Dispute, "initiator">,
  wallet: string | null | undefined
): boolean {
  return sameAddress(dispute.initiator, wallet);
}

/**
 * A connected party may respond while the dispute is still active, they have
 * not already responded, they are not the original initiator, and the response
 * deadline (when present) has not passed.
 */
export function canRespondToDispute(
  dispute: Dispute,
  wallet: string | null | undefined,
  role: DisputeRole | null,
  nowMs: number = Date.now()
): boolean {
  if (!wallet || !role) return false;
  if (!isActiveDispute(dispute)) return false;
  if (hasUserResponded(dispute)) return false;
  if (isDisputeInitiator(dispute, wallet)) return false;
  const deadlineMs = getResponseDeadlineMs(dispute);
  if (deadlineMs !== null && deadlineMs <= nowMs) return false;
  return true;
}

/**
 * "Action needed" is shown when the connected party can respond and a
 * response deadline is recorded for the dispute.
 */
export function isActionNeeded(
  dispute: Dispute,
  wallet: string | null | undefined,
  role: DisputeRole | null,
  nowMs: number = Date.now()
): boolean {
  if (!canRespondToDispute(dispute, wallet, role, nowMs)) return false;
  const deadlineMs = getResponseDeadlineMs(dispute);
  return deadlineMs !== null && deadlineMs > nowMs;
}

// ---------------------------------------------------------------------------
// Timeline (docs/dispute-timeline-invariants.md)
// ---------------------------------------------------------------------------

export type DisputeTimelineKind = "Opened" | "UnderReview" | "Resolved";

export interface DisputeTimelineEntry {
  kind: DisputeTimelineKind;
  id: string;
  label: string;
  description: string;
  /** Original unix timestamp in seconds (as returned by API). */
  timestamp: number;
  /** Epoch milliseconds used for display/ordering. */
  timestampMs: number;
}

const TIMELINE_RANK: Record<DisputeTimelineKind, number> = {
  Opened: 0,
  UnderReview: 1,
  Resolved: 2,
};

function normalizeTimelineKind(raw: string): DisputeTimelineKind | null {
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");
  if (key === "opened" || key === "open" || key === "created" || key === "disputed") {
    return "Opened";
  }
  if (key === "underreview" || key === "review" || key === "reviewstarted") {
    return "UnderReview";
  }
  if (
    key === "resolved" ||
    key === "resolve" ||
    key === "rejected" ||
    key === "closed" ||
    key === "resolvedispute"
  ) {
    return "Resolved";
  }
  return null;
}

/**
 * Builds the ordered, de-duplicated lifecycle timeline for a dispute.
 *
 * Invariants enforced (docs/dispute-timeline-invariants.md):
 * - Opened is always first and comes from `created_at`.
 * - UnderReview appears at most once and only after Opened.
 * - Resolved appears at most once and only after UnderReview (when an
 *   UnderReview timestamp exists).
 * - Duplicate lifecycle entries are collapsed to the earliest timestamp.
 * - Evidence updates never produce a timeline row.
 */
export function buildDisputeTimeline(dispute: Dispute): DisputeTimelineEntry[] {
  const openedMs = toTimestampMs(dispute.created_at);
  if (openedMs === null) return [];

  const timestamps: Partial<Record<DisputeTimelineKind, number>> = {
    Opened: openedMs,
  };

  const consider = (kind: DisputeTimelineKind, raw: number | undefined) => {
    if (kind === "Opened") return; // Opened always uses created_at
    const ms = toTimestampMs(raw);
    if (ms === null) return;
    const current = timestamps[kind];
    if (current === undefined || ms < current) {
      timestamps[kind] = ms;
    }
  };

  consider("UnderReview", dispute.under_review_at);
  consider("UnderReview", dispute.review_started_at);
  consider("Resolved", dispute.resolved_at);

  if (Array.isArray(dispute.timeline)) {
    for (const event of dispute.timeline) {
      const kind = normalizeTimelineKind(event.kind ?? "");
      if (!kind) continue;
      consider(kind, event.timestamp);
    }
  }

  // Ordering rules.
  if (
    timestamps.UnderReview !== undefined &&
    timestamps.UnderReview < openedMs
  ) {
    delete timestamps.UnderReview;
  }
  if (timestamps.Resolved !== undefined) {
    const floor =
      timestamps.UnderReview !== undefined
        ? timestamps.UnderReview
        : openedMs;
    if (timestamps.Resolved < floor) {
      delete timestamps.Resolved;
    }
  }

  const kinds = (Object.keys(timestamps) as DisputeTimelineKind[]).sort(
    (a, b) => {
      const delta = (timestamps[a] as number) - (timestamps[b] as number);
      if (delta !== 0) return delta;
      return TIMELINE_RANK[a] - TIMELINE_RANK[b];
    }
  );

  // Opened must be first even if a later event shares/underflows its time.
  const ordered = [
    ...kinds.filter((k) => k === "Opened"),
    ...kinds.filter((k) => k !== "Opened"),
  ];

  return ordered.map((kind) => {
    const ms = timestamps[kind] as number;
    const timestamp = ms >= 10_000_000_000 ? Math.floor(ms / 1000) : ms;
    const copy = timelineCopy(kind);
    return {
      kind,
      id: `dispute-timeline-${kind.toLowerCase()}`,
      label: copy.label,
      description: copy.description,
      timestamp,
      timestampMs: ms,
    };
  });
}

function timelineCopy(kind: DisputeTimelineKind): {
  label: string;
  description: string;
} {
  switch (kind) {
    case "Opened":
      return {
        label: "Dispute opened",
        description: "The dispute was opened on this invoice.",
      };
    case "UnderReview":
      return {
        label: "Under review",
        description: "A platform administrator is reviewing the dispute.",
      };
    case "Resolved":
      return {
        label: "Dispute resolved",
        description: "A resolution was recorded and the dispute is closed.",
      };
  }
}

// ---------------------------------------------------------------------------
// Evidence & resolution
// ---------------------------------------------------------------------------

export interface SanitizedEvidence {
  fileName: string;
  fileType: string;
  fileHash: string;
}

/**
 * Evidence is exposed only as file name, type and hash. No uploader identity,
 * timestamps or free-form metadata are rendered.
 */
export function sanitizeEvidence(
  dispute: Partial<Dispute> | null | undefined
): SanitizedEvidence[] {
  if (!dispute) return [];
  const raw = [...(dispute.evidence ?? []), ...(dispute.attachments ?? [])];
  const seen = new Set<string>();
  const result: SanitizedEvidence[] = [];
  for (const item of raw) {
    if (!item) continue;
    const fileName = String(item.file_name ?? "Unnamed file");
    const fileType = String(item.file_type ?? "unknown");
    const fileHash = String(item.file_hash ?? "");
    const key = `${fileName}\u0000${fileType}\u0000${fileHash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ fileName, fileType, fileHash });
  }
  return result;
}

export interface ResolutionView {
  isFinal: true;
  heading: string;
  outcomeLabel: string;
  note: string | null;
  finalityMessage: string;
}

const OUTCOME_LABELS: Record<string, string> = {
  favorbusiness: "In favor of the business",
  favorinvestor: "In favor of the investor",
  split: "Split outcome",
  dismissed: "Dismissed",
};

function formatOutcome(raw: string): string {
  const key = raw.replace(/[\s_-]+/g, "").toLowerCase();
  if (OUTCOME_LABELS[key]) return OUTCOME_LABELS[key];
  // Fall back to a readable version of the raw outcome.
  return raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function isOutcomeCode(value: string): boolean {
  const key = value.replace(/[\s_-]+/g, "").toLowerCase();
  return key in OUTCOME_LABELS || ["favorbusiness", "favorinvestor", "split", "dismissed"].includes(key);
}

/**
 * Returns resolution copy for closed disputes (Resolved / Rejected), or null
 * while the dispute is still active.
 */
export function getResolutionView(
  dispute: Partial<Dispute> | null | undefined
): ResolutionView | null {
  if (!dispute) return null;
  const status = normalizeDisputeStatus(dispute.status);
  if (status !== "Resolved" && status !== "Rejected") return null;

  if (status === "Rejected") {
    return {
      isFinal: true,
      heading: "Dispute rejected",
      outcomeLabel: "Rejected",
      note: dispute.resolution_note ?? null,
      finalityMessage:
        "This dispute was rejected and is now closed. The decision is final and the dispute cannot be reopened.",
    };
  }

  const outcomeRaw = dispute.resolution_outcome;
  const outcomeLabel = outcomeRaw
    ? formatOutcome(outcomeRaw)
    : "Resolved";
  let note: string | null = dispute.resolution_note ?? null;
  if (!note && dispute.resolution && !isOutcomeCode(dispute.resolution)) {
    note = dispute.resolution;
  }

  return {
    isFinal: true,
    heading: "Dispute resolved",
    outcomeLabel,
    note,
    finalityMessage:
      "This resolution is final. A resolved dispute cannot be reopened, and the recorded outcome determines how the invoice proceeds.",
  };
}

// ---------------------------------------------------------------------------
// List item view model
// ---------------------------------------------------------------------------

export interface DisputeInvoiceSummary {
  id: string;
  amount: string;
  currency: string;
  dueDateMs: number | null;
  status: string;
  description: string;
  category: string;
}

export interface DisputeListItem {
  key: string;
  dispute: Dispute;
  invoice: Invoice;
  role: DisputeRole;
  status: DisputeUiStatus;
  statusMeta: DisputeStatusMeta;
  deadlineMs: number | null;
  deadline: DeadlineState;
  actionNeeded: boolean;
  canRespond: boolean;
  href: string;
  invoiceSummary: DisputeInvoiceSummary;
}

export interface DisputeWithInvoice {
  dispute: Dispute;
  invoice: Invoice;
}

export function toPublicInvoiceSummary(
  invoice: Invoice
): DisputeInvoiceSummary {
  return {
    id: invoice.id,
    amount: invoice.amount,
    currency: invoice.currency || "USDC",
    dueDateMs: toTimestampMs(invoice.due_date),
    status: invoice.status,
    description: invoice.description || "",
    category: invoice.category || "",
  };
}

/**
 * Builds the list-row view model for a dispute on an invoice the wallet is a
 * party to. Returns null for non-parties and for statuses with no dispute
 * (`None`).
 */
export function buildDisputeListItem(
  input: DisputeWithInvoice,
  wallet: string | null | undefined,
  options: {
    portfolioInvoiceIds?: Iterable<string> | null;
    nowMs?: number;
  } = {}
): DisputeListItem | null {
  const { dispute, invoice } = input;
  const status = normalizeDisputeStatus(dispute.status);
  if (!status) return null;
  const role = detectDisputeRole(
    invoice,
    wallet,
    options.portfolioInvoiceIds
  );
  if (!role) return null;

  const nowMs = options.nowMs ?? Date.now();
  const deadlineMs = getResponseDeadlineMs(dispute);
  const deadline = getDeadlineState(deadlineMs, nowMs);
  const canRespond = canRespondToDispute(dispute, wallet, role, nowMs);
  const actionNeeded = isActionNeeded(dispute, wallet, role, nowMs);

  return {
    key: dispute.id,
    dispute,
    invoice,
    role,
    status,
    statusMeta: DISPUTE_STATUS_META[status],
    deadlineMs,
    deadline,
    actionNeeded,
    canRespond,
    href: `/disputes/${encodeURIComponent(dispute.id)}`,
    invoiceSummary: toPublicInvoiceSummary(invoice),
  };
}

export function buildDisputeListItems(
  entries: DisputeWithInvoice[],
  wallet: string | null | undefined,
  options: {
    portfolioInvoiceIds?: Iterable<string> | null;
    nowMs?: number;
  } = {}
): DisputeListItem[] {
  const items: DisputeListItem[] = [];
  for (const entry of entries) {
    const item = buildDisputeListItem(entry, wallet, options);
    if (item) items.push(item);
  }
  return sortDisputeListItems(items);
}

/**
 * Deterministic order: action-needed items first, then nearest deadline,
 * then most recently created.
 */
export function sortDisputeListItems(
  items: DisputeListItem[]
): DisputeListItem[] {
  return [...items].sort((a, b) => {
    if (a.actionNeeded !== b.actionNeeded) return a.actionNeeded ? -1 : 1;
    if (a.deadlineMs !== null && b.deadlineMs !== null) {
      if (a.deadlineMs !== b.deadlineMs) return a.deadlineMs - b.deadlineMs;
    } else if (a.deadlineMs !== null) {
      return -1;
    } else if (b.deadlineMs !== null) {
      return 1;
    }
    return (b.dispute.created_at ?? 0) - (a.dispute.created_at ?? 0);
  });
}

export function filterDisputeListItems(
  items: DisputeListItem[],
  filter: DisputeFilter
): DisputeListItem[] {
  if (filter === "All") return items;
  return items.filter((item) => item.status === filter);
}

export function parseDisputeFilter(
  raw: string | null | undefined
): DisputeFilter {
  if (!raw) return "All";
  const match = DISPUTE_FILTERS.find(
    (filter) => filter.toLowerCase() === raw.toLowerCase()
  );
  return match ?? "All";
}

export function roleLabel(role: DisputeRole): string {
  return role === "business" ? "Business" : "Investor";
}

export function getDashboardInvoiceHref(
  role: DisputeRole,
  invoiceId: string
): string {
  return role === "business"
    ? `/business/invoices/${encodeURIComponent(invoiceId)}`
    : `/invest/invoices/${encodeURIComponent(invoiceId)}`;
}
