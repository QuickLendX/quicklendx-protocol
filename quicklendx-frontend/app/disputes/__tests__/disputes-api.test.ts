import type { Dispute, Invoice, PortfolioEntry } from "@/app/lib/api/endpoints";
import * as endpoints from "@/app/lib/api/endpoints";
import {
  DEFAULT_CONCURRENCY,
  clearDisputesCache,
  createAbortError,
  fetchDisputeDetailForWallet,
  fetchDisputesForWallet,
  mapWithConcurrency,
} from "@/app/lib/api/disputes";

jest.mock("@/app/lib/api/endpoints", () => ({
  listInvoices: jest.fn(),
  listPortfolio: jest.fn(),
  getInvoice: jest.fn(),
  listInvoiceDisputes: jest.fn(),
  isNotFoundError: jest.fn(
    (err: unknown) =>
      Boolean(err && typeof err === "object" && (err as { status?: number }).status === 404)
  ),
}));

const BUSINESS = "GBUSINESS0000000000000000000000000000000000000000000000000";
const INVESTOR = "GINVESTOR00000000000000000000000000000000000000000000000000";
const OTHER = "GOTHER0000000000000000000000000000000000000000000000000000";

const INVOICE_1 =
  "0x1111111111111111111111111111111111111111111111111111111111111111";
const INVOICE_2 =
  "0x2222222222222222222222222222222222222222222222222222222222222222";
const DISPUTE_1 =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const DISPUTE_2 =
  "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const mockedListInvoices = endpoints.listInvoices as jest.MockedFunction<
  typeof endpoints.listInvoices
>;
const mockedListPortfolio = endpoints.listPortfolio as jest.MockedFunction<
  typeof endpoints.listPortfolio
>;
const mockedGetInvoice = endpoints.getInvoice as jest.MockedFunction<
  typeof endpoints.getInvoice
>;
const mockedListInvoiceDisputes =
  endpoints.listInvoiceDisputes as jest.MockedFunction<
    typeof endpoints.listInvoiceDisputes
  >;

function makeInvoice(id: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    id,
    business: BUSINESS,
    investor: "",
    amount: "50000000000",
    currency: "USDC",
    due_date: 1780000000,
    status: "Funded",
    description: "Freight services",
    category: "Services",
    tags: [],
    created_at: 1777000000,
    updated_at: 1777100000,
    ...overrides,
  };
}

function makeDispute(id: string, invoiceId: string, overrides: Partial<Dispute> = {}): Dispute {
  return {
    id,
    invoice_id: invoiceId,
    initiator: INVESTOR,
    reason: "Goods not delivered",
    status: "Open",
    created_at: 1777200000,
    evidence: [],
    attachments: [],
    timeline: [],
    ...overrides,
  };
}

function listResponse<T>(data: T[], overrides: Record<string, unknown> = {}) {
  return {
    data,
    next_cursor: null,
    has_more: false,
    ...overrides,
  };
}

function portfolioEntry(invoiceId: string): PortfolioEntry {
  return {
    id: `pos-${invoiceId}`,
    investor: INVESTOR,
    invoice_id: invoiceId,
    invested_amount: "10000000000",
    expected_return: "500000000",
    status: "Active",
    invested_at: 1777100000,
  };
}

beforeEach(async () => {
  await clearDisputesCache();
  jest.clearAllMocks();
  mockedListInvoices.mockResolvedValue(listResponse<Invoice>([]));
  mockedListPortfolio.mockResolvedValue(listResponse<PortfolioEntry>([]));
  mockedListInvoiceDisputes.mockResolvedValue(
    listResponse<Dispute>([])
  );
});

afterAll(async () => {
  await clearDisputesCache();
});

describe("mapWithConcurrency", () => {
  it("preserves input order", async () => {
    const result = await mapWithConcurrency(
      [30, 10, 20, 5],
      2,
      async (ms, index) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return `${index}:${ms}`;
      }
    );
    expect(result).toEqual(["0:30", "1:10", "2:20", "3:5"]);
  });

  it("never exceeds the concurrency cap", async () => {
    let active = 0;
    let peak = 0;
    const items = Array.from({ length: 10 }, (_, i) => i);
    await mapWithConcurrency(items, 3, async (item) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return item;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(0);
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const mapper = jest.fn();
    await expect(
      mapWithConcurrency([1, 2], 2, mapper, controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mapper).not.toHaveBeenCalled();
  });

  it("clamps invalid concurrency values down to one", async () => {
    let active = 0;
    let peak = 0;
    await mapWithConcurrency(
      [1, 2, 3],
      0,
      async (value) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active--;
        return value;
      }
    );
    expect(peak).toBe(1);
  });
});

describe("fetchDisputesForWallet fan-out", () => {
  it("combines business invoices and investor portfolio invoices and fetches disputes per invoice", async () => {
    const businessInvoice = makeInvoice(INVOICE_1);
    const portfolioInvoice = makeInvoice(INVOICE_2, {
      business: OTHER,
      investor: INVESTOR,
      amount: "75000000000",
    });
    mockedListInvoices.mockResolvedValue(
      listResponse([businessInvoice], {
        freshness: {
          lastIndexedLedger: 100,
          indexLagSeconds: 5,
          lastUpdatedAt: "2026-04-26T14:30:00Z",
          cursor: "c1",
        },
      })
    );
    mockedListPortfolio.mockResolvedValue(
      listResponse([portfolioEntry(INVOICE_2)])
    );
    mockedGetInvoice.mockResolvedValue(portfolioInvoice);
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) {
        return listResponse([makeDispute(DISPUTE_1, INVOICE_1)]);
      }
      if (invoiceId === INVOICE_2) {
        return listResponse([
          makeDispute(DISPUTE_2, INVOICE_2, {
            initiator: OTHER,
            status: "Resolved",
          }),
        ]);
      }
      return listResponse<Dispute>([]);
    });

    const snapshot = await fetchDisputesForWallet(BUSINESS);

    expect(mockedListInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ business: BUSINESS }),
      expect.objectContaining({ signal: undefined })
    );
    expect(mockedListPortfolio).toHaveBeenCalledWith(
      expect.objectContaining({ investor: BUSINESS }),
      expect.objectContaining({ signal: undefined })
    );
    expect(mockedGetInvoice).toHaveBeenCalledWith(
      INVOICE_2,
      expect.objectContaining({ signal: undefined })
    );
    expect(mockedListInvoiceDisputes).toHaveBeenCalledTimes(2);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items.map((item) => item.dispute.id).sort()).toEqual([
      DISPUTE_1,
      DISPUTE_2,
    ]);
    expect(snapshot.portfolioInvoiceIds).toEqual([INVOICE_2]);
    expect(snapshot.freshness?.indexLagSeconds).toBe(5);
    expect(snapshot.isStale).toBe(false);
  });

  it("paginates both sources and does not hydrate invoices already loaded as business invoices", async () => {
    const inv1 = makeInvoice(INVOICE_1);
    const inv2 = makeInvoice(INVOICE_2);
    mockedListInvoices
      .mockResolvedValueOnce(
        listResponse([inv1], { next_cursor: "page-2", has_more: true })
      )
      .mockResolvedValueOnce(listResponse([inv2]));
    mockedListPortfolio
      .mockResolvedValueOnce(
        listResponse([portfolioEntry(INVOICE_1)], {
          next_cursor: "p2",
          has_more: true,
        })
      )
      .mockResolvedValueOnce(listResponse([portfolioEntry(INVOICE_1)]));
    mockedListInvoiceDisputes.mockResolvedValue(
      listResponse([makeDispute(DISPUTE_1, INVOICE_1)])
    );

    const snapshot = await fetchDisputesForWallet(BUSINESS);

    expect(mockedListInvoices).toHaveBeenCalledTimes(2);
    expect(mockedListInvoices).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "page-2" }),
      expect.anything()
    );
    expect(mockedListPortfolio).toHaveBeenCalledTimes(2);
    expect(mockedGetInvoice).not.toHaveBeenCalled();
    // Portfolio invoice INVOICE_1 is already a business invoice and is deduped.
    expect(mockedListInvoiceDisputes).toHaveBeenCalledTimes(2);
    expect(snapshot.portfolioInvoiceIds).toEqual([INVOICE_1]);
    // Duplicate dispute rows for the same invoice aren't created by pagination.
    expect(snapshot.items).toHaveLength(2);
  });

  it("caps the number of concurrent listInvoiceDisputes requests", async () => {
    const invoices = Array.from({ length: 9 }, (_, i) =>
      makeInvoice(`0x${String(i + 1).padStart(64, "0")}`)
    );
    mockedListInvoices.mockResolvedValue(listResponse(invoices));

    let active = 0;
    let peak = 0;
    mockedListInvoiceDisputes.mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 8));
      active--;
      return listResponse<Dispute>([]);
    });

    await fetchDisputesForWallet(BUSINESS, { concurrency: 2 });

    expect(peak).toBeLessThanOrEqual(2);
    expect(mockedListInvoiceDisputes).toHaveBeenCalledTimes(9);
    expect(DEFAULT_CONCURRENCY).toBe(4);
  });

  it("treats a per-invoice 404 as no disputes and keeps the rest", async () => {
    const inv1 = makeInvoice(INVOICE_1);
    const inv2 = makeInvoice(INVOICE_2);
    mockedListInvoices.mockResolvedValue(listResponse([inv1, inv2]));
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) {
        throw Object.assign(new Error("Not found"), { status: 404 });
      }
      return listResponse([makeDispute(DISPUTE_2, INVOICE_2)]);
    });

    const snapshot = await fetchDisputesForWallet(BUSINESS);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0].dispute.id).toBe(DISPUTE_2);
  });

  it("falls back to a placeholder invoice summary when portfolio hydration fails", async () => {
    mockedListPortfolio.mockResolvedValue(
      listResponse([portfolioEntry(INVOICE_2)])
    );
    mockedGetInvoice.mockRejectedValue(
      Object.assign(new Error("Not found"), { status: 404 })
    );
    mockedListInvoiceDisputes.mockResolvedValue(
      listResponse([makeDispute(DISPUTE_2, INVOICE_2)])
    );

    const snapshot = await fetchDisputesForWallet(BUSINESS);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0].invoice.id).toBe(INVOICE_2);
    expect(snapshot.items[0].dispute.id).toBe(DISPUTE_2);
    expect(snapshot.portfolioInvoiceIds).toEqual([INVOICE_2]);
  });

  it("caches results per wallet and serves subsequent reads from the cache", async () => {
    mockedListInvoices.mockResolvedValue(listResponse([makeInvoice(INVOICE_1)]));
    mockedListInvoiceDisputes.mockResolvedValue(
      listResponse([makeDispute(DISPUTE_1, INVOICE_1)])
    );

    const first = await fetchDisputesForWallet(BUSINESS);
    const second = await fetchDisputesForWallet(BUSINESS);

    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(mockedListInvoices).toHaveBeenCalledTimes(1);
    expect(mockedListPortfolio).toHaveBeenCalledTimes(1);
    expect(mockedListInvoiceDisputes).toHaveBeenCalledTimes(1);
    expect(second.isStale).toBe(false);
    expect(second.cachedAt).toEqual(expect.any(Number));

    await clearDisputesCache();
    await fetchDisputesForWallet(BUSINESS);
    expect(mockedListInvoices).toHaveBeenCalledTimes(2);
  });

  it("returns an empty result for an empty wallet without calling the API", async () => {
    const snapshot = await fetchDisputesForWallet("   ");
    expect(snapshot.items).toEqual([]);
    expect(mockedListInvoices).not.toHaveBeenCalled();
    expect(mockedListPortfolio).not.toHaveBeenCalled();
  });

  it("rejects immediately when called with an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchDisputesForWallet(BUSINESS, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mockedListInvoices).not.toHaveBeenCalled();
  });

  it("aborts in-flight work when the signal aborts", async () => {
    mockedListInvoices.mockImplementation(
      () => new Promise(() => undefined) as ReturnType<typeof endpoints.listInvoices>
    );
    mockedListPortfolio.mockImplementation(
      () => new Promise(() => undefined) as ReturnType<typeof endpoints.listPortfolio>
    );

    const controller = new AbortController();
    const pending = fetchDisputesForWallet(BUSINESS, {
      signal: controller.signal,
    });
    // Let the cache lookup settle and the fetch start.
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("propagates non-404 fan-out errors", async () => {
    mockedListInvoices.mockResolvedValue(listResponse([makeInvoice(INVOICE_1)]));
    mockedListInvoiceDisputes.mockRejectedValue(
      Object.assign(new Error("Server error"), { status: 500 })
    );

    await expect(fetchDisputesForWallet(BUSINESS)).rejects.toThrow(
      "Server error"
    );
  });
});

describe("fetchDisputeDetailForWallet", () => {
  function setupOwnedDispute() {
    mockedListInvoices.mockResolvedValue(
      listResponse([makeInvoice(INVOICE_1)])
    );
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) {
        return listResponse([makeDispute(DISPUTE_1, INVOICE_1)]);
      }
      return listResponse<Dispute>([]);
    });
  }

  it("returns ok for a dispute on the wallet's invoice", async () => {
    setupOwnedDispute();
    const result = await fetchDisputeDetailForWallet(BUSINESS, DISPUTE_1);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.item.dispute.id).toBe(DISPUTE_1);
      expect(result.item.invoice.id).toBe(INVOICE_1);
    }
  });

  it("returns not_found for an unknown dispute id", async () => {
    setupOwnedDispute();
    const result = await fetchDisputeDetailForWallet(BUSINESS, DISPUTE_2);
    expect(result).toEqual({ status: "not_found" });
  });

  it("returns forbidden when the probe finds a dispute on an invoice the wallet does not own", async () => {
    mockedListInvoices.mockResolvedValue(
      listResponse([makeInvoice(INVOICE_1)])
    );
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) return listResponse<Dispute>([]);
      // Probe by dispute id (contract disputes are keyed by invoice id).
      if (invoiceId === DISPUTE_2) {
        return listResponse([makeDispute(DISPUTE_2, INVOICE_2)]);
      }
      return listResponse<Dispute>([]);
    });

    const result = await fetchDisputeDetailForWallet(BUSINESS, DISPUTE_2);
    expect(result).toEqual({ status: "forbidden" });
  });

  it("returns forbidden when the probe is rejected with 403", async () => {
    mockedListInvoices.mockResolvedValue(
      listResponse([makeInvoice(INVOICE_1)])
    );
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) return listResponse<Dispute>([]);
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    });
    const result = await fetchDisputeDetailForWallet(BUSINESS, DISPUTE_2);
    expect(result).toEqual({ status: "forbidden" });
  });

  it("returns not_found when the probe is rejected with 404", async () => {
    mockedListInvoices.mockResolvedValue(
      listResponse([makeInvoice(INVOICE_1)])
    );
    mockedListInvoiceDisputes.mockImplementation(async (invoiceId) => {
      if (invoiceId === INVOICE_1) return listResponse<Dispute>([]);
      throw Object.assign(new Error("Not found"), { status: 404 });
    });
    const result = await fetchDisputeDetailForWallet(BUSINESS, DISPUTE_2);
    expect(result).toEqual({ status: "not_found" });
  });

  it("returns not_found for an empty or missing wallet/id without calling the API", async () => {
    await expect(
      fetchDisputeDetailForWallet(null, DISPUTE_1)
    ).resolves.toEqual({ status: "not_found" });
    await expect(
      fetchDisputeDetailForWallet(BUSINESS, "")
    ).resolves.toEqual({ status: "not_found" });
    expect(mockedListInvoices).not.toHaveBeenCalled();
  });

  it("rejects with AbortError when aborted", async () => {
    setupOwnedDispute();
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchDisputeDetailForWallet(BUSINESS, DISPUTE_1, {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("abort helpers", () => {
  it("creates an error named AbortError", () => {
    expect(createAbortError().name).toBe("AbortError");
  });
});
