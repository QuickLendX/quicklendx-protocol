import { ZodError } from "zod";
import { apiClient } from "@/app/lib/api-client";
import { listSettlements, MAX_PAGES, PAGE_LIMIT } from "../data";

jest.mock("@/app/lib/api-client", () => ({
  apiClient: { get: jest.fn() },
}));

const mockGet = jest.mocked(apiClient.get);

function pageResponse(
  data: object[],
  opts: {
    has_more?: boolean;
    next_cursor?: string | null;
    indexLagSeconds?: number;
  } = {}
) {
  return {
    data,
    has_more: opts.has_more ?? false,
    next_cursor: opts.next_cursor ?? null,
    freshness: { indexLagSeconds: opts.indexLagSeconds ?? 0 },
  };
}

const settlement = {
  id: "settlement-1",
  invoice_id: "invoice-1",
  amount: "9007199254740993",
  payer: "GABC",
  recipient: "GXYZ",
  timestamp: 1767225600,
  status: "Paid",
};

describe("listSettlements", () => {
  beforeEach(() => mockGet.mockReset());

  // --- Bug 1: correct path ---

  it("requests /settlements (not /v1/settlements)", async () => {
    mockGet.mockResolvedValue(pageResponse([settlement]));
    await listSettlements();
    const url = mockGet.mock.calls[0][0] as string;
    expect(url).toMatch(/^\/settlements(\?.*)?$/);
    expect(url).not.toContain("/v1/");
  });

  it("fetches and parses a single-page response", async () => {
    mockGet.mockResolvedValue(pageResponse([settlement]));
    const result = await listSettlements();
    expect(result.data).toEqual([settlement]);
    expect(result.freshness).toEqual({ indexLagSeconds: 0 });
    expect(result.truncated).toBe(false);
  });

  // --- Bug 2: Processing status ---

  it("accepts Processing as a valid status", async () => {
    mockGet.mockResolvedValue(
      pageResponse([{ ...settlement, status: "Processing" }])
    );
    const result = await listSettlements();
    expect(result.data[0].status).toBe("Processing");
  });

  it("still rejects an unknown status via ZodError", async () => {
    mockGet.mockResolvedValue(
      pageResponse([{ ...settlement, status: "Unknown" }])
    );
    await expect(listSettlements()).rejects.toBeInstanceOf(ZodError);
  });

  // --- Bug 3: cursor pagination ---

  it("follows next_cursor to fetch a second page", async () => {
    mockGet
      .mockResolvedValueOnce(
        pageResponse([{ ...settlement, id: "s-1" }], {
          has_more: true,
          next_cursor: "cursor-abc",
        })
      )
      .mockResolvedValueOnce(
        pageResponse([{ ...settlement, id: "s-2" }])
      );

    const result = await listSettlements();
    expect(result.data.map((r) => r.id)).toEqual(["s-1", "s-2"]);
    expect(result.truncated).toBe(false);
    expect(mockGet.mock.calls[1][0]).toContain("cursor=cursor-abc");
  });

  it("stops when has_more is false", async () => {
    mockGet.mockResolvedValue(
      pageResponse([settlement], { has_more: false, next_cursor: "stale" })
    );
    await listSettlements();
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it(`sets truncated=true and stops at MAX_PAGES (${MAX_PAGES})`, async () => {
    mockGet.mockResolvedValue(
      pageResponse([settlement], { has_more: true, next_cursor: "next" })
    );
    const result = await listSettlements();
    expect(mockGet).toHaveBeenCalledTimes(MAX_PAGES);
    expect(result.truncated).toBe(true);
  });

  it(`sends limit=${PAGE_LIMIT} on every request`, async () => {
    mockGet
      .mockResolvedValueOnce(
        pageResponse([settlement], { has_more: true, next_cursor: "c1" })
      )
      .mockResolvedValueOnce(pageResponse([settlement]));
    await listSettlements();
    for (const call of mockGet.mock.calls) {
      expect(call[0]).toContain(`limit=${PAGE_LIMIT}`);
    }
  });

  it("uses freshness from the last page fetched", async () => {
    mockGet
      .mockResolvedValueOnce(
        pageResponse([], {
          has_more: true,
          next_cursor: "c",
          indexLagSeconds: 5,
        })
      )
      .mockResolvedValueOnce(pageResponse([], { indexLagSeconds: 42 }));
    const result = await listSettlements();
    expect(result.freshness.indexLagSeconds).toBe(42);
  });

  it("propagates fetch errors", async () => {
    const error = new Error("network unavailable");
    mockGet.mockRejectedValue(error);
    await expect(listSettlements()).rejects.toBe(error);
  });

  it("rejects malformed settlement responses", async () => {
    mockGet.mockResolvedValue(
      pageResponse([
        {
          id: "s",
          invoice_id: "i",
          amount: "not-a-number",
          payer: "GABC",
          recipient: "GXYZ",
          timestamp: -1,
          status: "Unknown",
        },
      ])
    );
    await expect(listSettlements()).rejects.toBeInstanceOf(ZodError);
  });
});
