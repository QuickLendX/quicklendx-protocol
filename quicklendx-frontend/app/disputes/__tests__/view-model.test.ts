import type { Dispute, Invoice } from "@/app/lib/api/endpoints";
import {
  buildDisputeListItem,
  buildDisputeListItems,
  buildDisputeTimeline,
  canRespondToDispute,
  detectDisputeRole,
  filterDisputeListItems,
  formatUtcDateTime,
  getDeadlineState,
  getResolutionView,
  getResponseDeadlineMs,
  isActionNeeded,
  normalizeDisputeStatus,
  parseDisputeFilter,
  sanitizeEvidence,
  sortDisputeListItems,
  type DisputeTimelineEntry,
} from "../_lib/view-model";

const BUSINESS = "GBUSINESSOWNER000000000000000000000000000000000000000000";
const INVESTOR = "GINVESTOR0000000000000000000000000000000000000000000000000";
const OTHER = "GOTHERWALLET0000000000000000000000000000000000000000000000";
const INVOICE_ID =
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const DISPUTE_ID =
  "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890";

const NOW = Date.UTC(2026, 4, 1, 12, 0, 0); // May 1, 2026, 12:00 UTC
const NOW_SECONDS = Math.floor(NOW / 1000);

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: INVOICE_ID,
    business: BUSINESS,
    investor: "",
    amount: "50000000000",
    currency: "USDC",
    due_date: Math.floor(Date.UTC(2026, 5, 1) / 1000),
    status: "Funded",
    description: "Freight services for Q2",
    category: "Services",
    tags: [],
    created_at: NOW_SECONDS - 86_400,
    updated_at: NOW_SECONDS - 3_600,
    ...overrides,
  };
}

function makeDispute(overrides: Partial<Dispute> = {}): Dispute {
  return {
    id: DISPUTE_ID,
    invoice_id: INVOICE_ID,
    initiator: INVESTOR,
    reason: "Goods were not delivered as described",
    status: "Open",
    created_at: NOW_SECONDS - 7_200,
    evidence: [],
    attachments: [],
    timeline: [],
    ...overrides,
  };
}

function hours(n: number): number {
  return n * 60 * 60 * 1000;
}

describe("dispute status normalisation", () => {
  it.each([
    ["Open", "Open"],
    ["Disputed", "Open"],
    ["UnderReview", "UnderReview"],
    ["Resolved", "Resolved"],
    ["Rejected", "Rejected"],
  ])("maps %s to %s", (input, expected) => {
    expect(normalizeDisputeStatus(input)).toBe(expected);
  });

  it("returns null for None and unknown statuses", () => {
    expect(normalizeDisputeStatus("None")).toBeNull();
    expect(normalizeDisputeStatus("SomethingElse")).toBeNull();
    expect(normalizeDisputeStatus(undefined)).toBeNull();
  });

  it("parses filter query params case-insensitively with an All fallback", () => {
    expect(parseDisputeFilter("underreview")).toBe("UnderReview");
    expect(parseDisputeFilter("Open")).toBe("Open");
    expect(parseDisputeFilter("rejected")).toBe("Rejected");
    expect(parseDisputeFilter("bogus")).toBe("All");
    expect(parseDisputeFilter(null)).toBe("All");
  });
});

describe("role detection", () => {
  it("detects the business from invoice.business", () => {
    expect(detectDisputeRole(makeInvoice(), BUSINESS)).toBe("business");
  });

  it("detects the investor from invoice.investor when present", () => {
    expect(
      detectDisputeRole(makeInvoice({ investor: INVESTOR }), INVESTOR)
    ).toBe("investor");
  });

  it("detects the investor from portfolio invoice ids", () => {
    const invoice = makeInvoice({ investor: "" });
    expect(
      detectDisputeRole(invoice, INVESTOR, new Set([INVOICE_ID]))
    ).toBe("investor");
  });

  it("returns null for non-parties, disconnected wallets and other invoices", () => {
    const invoice = makeInvoice({ investor: INVESTOR });
    expect(detectDisputeRole(invoice, OTHER)).toBeNull();
    expect(detectDisputeRole(invoice, null)).toBeNull();
    expect(detectDisputeRole(invoice, "   ")).toBeNull();
    expect(
      detectDisputeRole(invoice, INVESTOR, new Set(["0xanother"]))
    ).toBe("investor");
    expect(detectDisputeRole(makeInvoice(), INVESTOR, new Set(["0xother"]))).toBeNull();
  });

  it("trims whitespace when comparing addresses", () => {
    expect(detectDisputeRole(makeInvoice(), `  ${BUSINESS}  `)).toBe("business");
  });
});

describe("response deadlines", () => {
  it("reads the deadline from all supported field names and normalises seconds/ms", () => {
    const seconds = NOW_SECONDS + 3600;
    expect(getResponseDeadlineMs(makeDispute({ response_deadline: seconds }))).toBe(
      seconds * 1000
    );
    expect(getResponseDeadlineMs(makeDispute({ deadline: seconds }))).toBe(
      seconds * 1000
    );
    expect(getResponseDeadlineMs(makeDispute({ respond_by: seconds }))).toBe(
      seconds * 1000
    );
    expect(getResponseDeadlineMs(makeDispute({ response_due_at: seconds }))).toBe(
      seconds * 1000
    );
    expect(
      getResponseDeadlineMs(makeDispute({ response_deadline: seconds * 1000 }))
    ).toBe(seconds * 1000);
    expect(getResponseDeadlineMs(makeDispute())).toBeNull();
  });

  it("formats exact timestamps in UTC per the content style guide", () => {
    expect(formatUtcDateTime(Date.UTC(2026, 4, 1, 14, 30))).toBe(
      "May 1, 2026, 14:30 UTC"
    );
  });

  it("applies normal, warning, urgent and overdue thresholds", () => {
    const normal = getDeadlineState(NOW + hours(72), NOW);
    const warning = getDeadlineState(NOW + hours(24), NOW);
    const urgent = getDeadlineState(NOW + hours(1), NOW);
    const boundary12 = getDeadlineState(NOW + hours(12), NOW);
    const boundary48 = getDeadlineState(NOW + hours(48), NOW);
    const overdue = getDeadlineState(NOW - 60_000, NOW);
    const none = getDeadlineState(null, NOW);

    expect(normal.kind).toBe("normal");
    expect(warning.kind).toBe("warning");
    expect(urgent.kind).toBe("urgent");
    expect(boundary12.kind).toBe("urgent");
    expect(boundary48.kind).toBe("warning");
    expect(overdue.kind).toBe("overdue");
    expect(none.kind).toBe("none");

    expect(normal.label).toContain("May 4, 2026, 12:00 UTC");
    expect(normal.relativeLabel).toBe("3 days remaining");
    expect(urgent.relativeLabel).toBe("1 hour remaining");
    expect(overdue.relativeLabel).toBe("overdue by 1 minute");
    expect(none.label).toBeNull();
  });
});

describe("response eligibility and action-needed rule", () => {
  const activeWithDeadline = () =>
    makeDispute({ response_deadline: NOW_SECONDS + 7200 });

  it("allows the non-initiating party to respond while active before the deadline", () => {
    const dispute = activeWithDeadline();
    expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(true);
    expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(true);
  });

  it("does not allow the initiator to respond", () => {
    const dispute = activeWithDeadline();
    expect(canRespondToDispute(dispute, INVESTOR, "investor", NOW)).toBe(false);
    expect(isActionNeeded(dispute, INVESTOR, "investor", NOW)).toBe(false);
  });

  it("does not allow responses for closed disputes", () => {
    for (const status of ["Resolved", "Rejected", "None"] as const) {
      const dispute = activeWithDeadline();
      dispute.status = status;
      expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(false);
      expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(false);
    }
  });

  it("does not allow or mark action once the deadline has passed", () => {
    const dispute = makeDispute({ response_deadline: NOW_SECONDS - 60 });
    expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(false);
    expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(false);
  });

  it("allows responding without a deadline but does not mark action needed", () => {
    const dispute = makeDispute();
    expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(true);
    expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(false);
  });

  it("treats any recorded user response as already submitted", () => {
    const withFlag = makeDispute({
      response_deadline: NOW_SECONDS + 7200,
      has_responded: true,
    });
    const withTimestamp = makeDispute({
      response_deadline: NOW_SECONDS + 7200,
      responded_at: NOW_SECONDS - 10,
    });
    const withSubmitted = makeDispute({
      response_deadline: NOW_SECONDS + 7200,
      user_response_submitted_at: NOW_SECONDS - 10,
    });
    for (const dispute of [withFlag, withTimestamp, withSubmitted]) {
      expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(false);
      expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(false);
    }
  });

  it("never allows or flags a non-party or missing role", () => {
    const dispute = activeWithDeadline();
    expect(canRespondToDispute(dispute, BUSINESS, null, NOW)).toBe(false);
    expect(canRespondToDispute(dispute, OTHER, "business", NOW)).toBe(true); // role is decided upstream
    expect(canRespondToDispute(dispute, null, null, NOW)).toBe(false);
    // At the list-item level a non-party is filtered out entirely.
    expect(
      buildDisputeListItem(
        { dispute, invoice: makeInvoice() },
        OTHER,
        { nowMs: NOW }
      )
    ).toBeNull();
  });

  it("still allows responses while under review", () => {
    const dispute = makeDispute({
      status: "UnderReview",
      response_deadline: NOW_SECONDS + 7200,
    });
    expect(canRespondToDispute(dispute, BUSINESS, "business", NOW)).toBe(true);
    expect(isActionNeeded(dispute, BUSINESS, "business", NOW)).toBe(true);
  });
});

describe("dispute timeline ordering (docs/dispute-timeline-invariants.md)", () => {
  const opened = NOW_SECONDS - 10_000;
  const review = NOW_SECONDS - 5_000;
  const resolved = NOW_SECONDS - 1_000;

  it("always puts Opened first and orders UnderReview before Resolved", () => {
    const entries = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        under_review_at: review,
        resolved_at: resolved,
        status: "Resolved",
      })
    );
    expect(entries.map((e) => e.kind)).toEqual([
      "Opened",
      "UnderReview",
      "Resolved",
    ]);
    expect(entries.map((e) => e.timestampMs)).toEqual(
      [...entries.map((e) => e.timestampMs)].sort((a, b) => a - b)
    );
  });

  it("sorts unordered timeline events and collapses duplicates to the earliest", () => {
    const entries = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        timeline: [
          { kind: "Resolved", timestamp: resolved },
          { kind: "UnderReview", timestamp: review },
          { kind: "UnderReview", timestamp: review + 500 },
          { kind: "Opened", timestamp: opened },
          { kind: "Resolved", timestamp: resolved + 500 },
        ],
      })
    );
    expect(entries.map((e) => e.kind)).toEqual([
      "Opened",
      "UnderReview",
      "Resolved",
    ]);
    expect(entries[1].timestampMs).toBe(review * 1000);
    expect(entries[2].timestampMs).toBe(resolved * 1000);
  });

  it("ignores evidence updates and unknown timeline kinds", () => {
    const entries = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        timeline: [
          { kind: "evidence", timestamp: review },
          { kind: "EvidenceUpdated", timestamp: review + 1 },
          { kind: "unknown", timestamp: review + 2 },
        ],
      })
    );
    expect(entries.map((e) => e.kind)).toEqual(["Opened"]);
  });

  it("drops UnderReview when it predates Opened and Resolved before UnderReview", () => {
    const beforeOpen = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        under_review_at: opened - 100,
        resolved_at: resolved,
      })
    );
    expect(beforeOpen.map((e) => e.kind)).toEqual(["Opened", "Resolved"]);

    const resolvedTooEarly = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        under_review_at: review,
        resolved_at: review - 100,
      })
    );
    expect(resolvedTooEarly.map((e) => e.kind)).toEqual([
      "Opened",
      "UnderReview",
    ]);
  });

  it("keeps Opened first even when other events are recorded at the same time", () => {
    const entries = buildDisputeTimeline(
      makeDispute({
        created_at: opened,
        under_review_at: opened,
        resolved_at: opened,
      })
    );
    expect(entries.map((e) => e.kind)).toEqual([
      "Opened",
      "UnderReview",
      "Resolved",
    ]);
  });

  it("includes UnderReview from review_started_at alias", () => {
    const entries = buildDisputeTimeline(
      makeDispute({ created_at: opened, review_started_at: review })
    );
    expect(entries.map((e) => e.kind)).toEqual(["Opened", "UnderReview"]);
  });

  it("returns an empty timeline when created_at is unusable", () => {
    expect(
      buildDisputeTimeline(makeDispute({ created_at: 0 }))
    ).toEqual([] as DisputeTimelineEntry[]);
  });
});

describe("evidence sanitisation", () => {
  it("exposes only file name, type and hash and strips extra fields", () => {
    const dispute = makeDispute();
    // Simulate extra fields that a loose backend might include.
    dispute.evidence = [
      {
        file_name: "invoice.pdf",
        file_type: "application/pdf",
        file_hash: "0xabc",
        uploaded_by: "GPRIVATE",
        customer_email: "debtor@example.com",
      } as unknown as NonNullable<Dispute["evidence"]>[number],
    ];
    dispute.attachments = [
      {
        file_name: "invoice.pdf",
        file_type: "application/pdf",
        file_hash: "0xabc",
      },
    ];

    const result = sanitizeEvidence(dispute);
    expect(result).toEqual([
      {
        fileName: "invoice.pdf",
        fileType: "application/pdf",
        fileHash: "0xabc",
      },
    ]);
    expect(Object.keys(result[0]).sort()).toEqual([
      "fileHash",
      "fileName",
      "fileType",
    ]);
    expect(JSON.stringify(result)).not.toContain("GPRIVATE");
    expect(JSON.stringify(result)).not.toContain("debtor@example.com");
  });

  it("returns an empty list when there is no evidence", () => {
    expect(sanitizeEvidence(makeDispute())).toEqual([]);
    expect(sanitizeEvidence(null)).toEqual([]);
  });
});

describe("resolution view", () => {
  it("returns null while the dispute is still active", () => {
    expect(getResolutionView(makeDispute({ status: "Open" }))).toBeNull();
    expect(getResolutionView(makeDispute({ status: "UnderReview" }))).toBeNull();
  });

  it("describes resolved outcomes with finality messaging", () => {
    const view = getResolutionView(
      makeDispute({
        status: "Resolved",
        resolution_outcome: "FavorInvestor",
        resolution_note: "The evidence supports the investor's claim.",
      })
    );
    expect(view).not.toBeNull();
    expect(view?.heading).toBe("Dispute resolved");
    expect(view?.outcomeLabel).toBe("In favor of the investor");
    expect(view?.note).toBe("The evidence supports the investor's claim.");
    expect(view?.finalityMessage.toLowerCase()).toContain("final");
  });

  it("describes rejected disputes with finality messaging", () => {
    const view = getResolutionView(makeDispute({ status: "Rejected" }));
    expect(view?.heading).toBe("Dispute rejected");
    expect(view?.outcomeLabel).toBe("Rejected");
    expect(view?.finalityMessage.toLowerCase()).toContain("final");
  });

  it("does not echo an outcome code as a note", () => {
    const view = getResolutionView(
      makeDispute({ status: "Resolved", resolution: "FavorBusiness" })
    );
    expect(view?.note).toBeNull();
  });
});

describe("list items", () => {
  const dispute = makeDispute({
    id: DISPUTE_ID,
    status: "Open",
    response_deadline: NOW_SECONDS + 7200,
  });

  it("builds only rows for parties and deduplicates status None", () => {
    const invoice = makeInvoice();
    const item = buildDisputeListItem({ dispute, invoice }, BUSINESS, {
      nowMs: NOW,
    });
    expect(item).not.toBeNull();
    expect(item?.role).toBe("business");
    expect(item?.actionNeeded).toBe(true);
    expect(item?.href).toBe(`/disputes/${encodeURIComponent(DISPUTE_ID)}`);
    expect(item?.invoiceSummary.dueDateMs).toBe(
      Math.floor(Date.UTC(2026, 5, 1) / 1000) * 1000
    );

    const none = buildDisputeListItem(
      { dispute: makeDispute({ status: "None" }), invoice },
      BUSINESS,
      { nowMs: NOW }
    );
    expect(none).toBeNull();
    expect(
      buildDisputeListItem({ dispute, invoice }, OTHER, { nowMs: NOW })
    ).toBeNull();
  });

  it("filters by status and sorts action-needed first then nearest deadline", () => {
    const invoice = makeInvoice();
    const openUrgent = buildDisputeListItem(
      {
        dispute: makeDispute({
          id: "d-open-urgent",
          status: "Open",
          response_deadline: NOW_SECONDS + 600,
        }),
        invoice,
      },
      BUSINESS,
      { nowMs: NOW }
    )!;
    const openLater = buildDisputeListItem(
      {
        dispute: makeDispute({
          id: "d-open-later",
          status: "Open",
          response_deadline: NOW_SECONDS + 7200,
        }),
        invoice,
      },
      BUSINESS,
      { nowMs: NOW }
    )!;
    const resolved = buildDisputeListItem(
      {
        dispute: makeDispute({
          id: "d-resolved",
          status: "Resolved",
          response_deadline: NOW_SECONDS + 100,
        }),
        invoice,
      },
      BUSINESS,
      { nowMs: NOW }
    )!;

    const sorted = sortDisputeListItems([resolved, openLater, openUrgent]);
    expect(sorted.map((i) => i.dispute.id)).toEqual([
      "d-open-urgent",
      "d-open-later",
      "d-resolved",
    ]);
    expect(filterDisputeListItems(sorted, "Open").map((i) => i.dispute.id)).toEqual([
      "d-open-urgent",
      "d-open-later",
    ]);
    expect(
      filterDisputeListItems(sorted, "Resolved").map((i) => i.dispute.id)
    ).toEqual(["d-resolved"]);
    expect(filterDisputeListItems(sorted, "Rejected")).toEqual([]);
  });

  it("builds list items for investor portfolio invoices", () => {
    const investorInvoice = makeInvoice({ investor: "" });
    const items = buildDisputeListItems(
      [{ dispute, invoice: investorInvoice }],
      INVESTOR,
      { portfolioInvoiceIds: new Set([INVOICE_ID]), nowMs: NOW }
    );
    expect(items).toHaveLength(1);
    expect(items[0].role).toBe("investor");
  });
});
