jest.mock("../../api-client", () => {
  const actual = jest.requireActual("../../api-client");
  return {
    ...actual,
    apiClient: { get: jest.fn(), post: jest.fn() },
  };
});

import { apiClient, ApiNetworkError } from "../../api-client";
import { BusinessLogicError, SystemError, getHttpStatus } from "../../errors";
import {
  ApiHttpError,
  fetchBestBid,
  fetchInvoiceById,
  fetchInvoices,
  fetchRankedBids,
  getInvoice,
  isNotFoundError,
  listInvoiceDisputes,
  listInvoices,
  listSettlements,
} from "../endpoints";

const mockGet = apiClient.get as jest.Mock;

const invoice = {
  id: "0xabc123",
  business: "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
  amount: "50000000000",
  currency: "USDC",
  due_date: 1778803200,
  status: "Verified",
  description: "Freight invoice",
  category: "Services",
  tags: ["freight"],
  metadata: {
    customer_name: "Acme",
    customer_address: "Road 1",
    tax_id: "TAX-1",
    line_items: [],
    notes: "",
  },
  created_at: 1776211200,
  updated_at: 1776297600,
};

const freshness = {
  lastIndexedLedger: 1042857,
  indexLagSeconds: 10,
  lastUpdatedAt: "2026-06-23T17:00:00Z",
  cursor: "100000_0",
};

const bid = {
  bid_id: "bid-1",
  invoice_id: "0xabc123",
  investor: "GINVESTOR",
  bid_amount: "50000000000",
  expected_return: "52500000000",
  timestamp: 1710000000,
  status: "Placed",
  expiration_timestamp: 1711000000,
};

function httpError(status: number, message = `HTTP ${status}`) {
  return status === 404
    ? new BusinessLogicError(message, { additionalData: { status } })
    : new SystemError(message, { additionalData: { status } });
}

beforeEach(() => mockGet.mockReset());

describe("ApiHttpError and isNotFoundError", () => {
  it("carries message, status and code and is an Error", () => {
    const err = new ApiHttpError("Invoice not found", 404, "INVOICE_NOT_FOUND");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ApiHttpError);
    expect(err.name).toBe("ApiHttpError");
    expect(err.message).toBe("Invoice not found");
    expect(err.status).toBe(404);
    expect(err.code).toBe("INVOICE_NOT_FOUND");
  });

  it("allows omitting the code", () => {
    expect(new ApiHttpError("Server error", 500).code).toBeUndefined();
  });

  it.each([
    ["status", { status: 404 }],
    ["statusCode", { statusCode: 404 }],
    ["response.status", { response: { status: 404 } }],
    ["code NOT_FOUND", { code: "NOT_FOUND" }],
    ["code INVOICE_NOT_FOUND", { code: "INVOICE_NOT_FOUND" }],
    ["message containing 404", new Error("Request failed with 404")],
    ["client error status", httpError(404)],
  ])("recognizes 404 via %s", (_label, err) => {
    expect(isNotFoundError(err)).toBe(true);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "404"],
    ["an empty object", {}],
    ["a generic error", new Error("boom")],
    ["a 500 ApiHttpError", new ApiHttpError("Server error", 500)],
    ["a 400 status object", { status: 400 }],
    ["a 500 client error", httpError(500)],
  ])("returns false for %s", (_label, err) => {
    expect(isNotFoundError(err)).toBe(false);
  });
});

describe("marketplace endpoint wrappers", () => {
  it("fetches invoices through the client with parsed freshness and query params", async () => {
    const controller = new AbortController();
    mockGet.mockResolvedValue({
      data: [invoice],
      next_cursor: "c2",
      has_more: true,
      freshness,
    });

    const page = await fetchInvoices({
      status: "Funded",
      cursor: "c1",
      limit: 20,
      signal: controller.signal,
      timeoutMs: 2500,
    });

    expect(page.data).toEqual([invoice]);
    expect(page.next_cursor).toBe("c2");
    expect(page.has_more).toBe(true);
    expect(page.freshness).toEqual(freshness);
    expect(mockGet).toHaveBeenCalledTimes(1);
    const [path, schema, config] = mockGet.mock.calls[0];
    expect(path).toBe("/invoices?status=Funded&cursor=c1&limit=20");
    expect(schema.safeParse({ data: [] }).success).toBe(true);
    expect(config).toEqual({ signal: controller.signal, timeout: 2500 });
  });

  it("treats a missing cursor as the end of the page", async () => {
    mockGet.mockResolvedValue({ data: [invoice] });
    const page = await fetchInvoices();
    expect(page.next_cursor).toBeNull();
    expect(page.has_more).toBe(false);
    expect(mockGet.mock.calls[0][0]).toBe("/invoices");
  });

  it("surfaces client errors and exposes their status for not-found checks", async () => {
    const error = httpError(500);
    mockGet.mockRejectedValue(error);
    const caught = await fetchInvoices().catch((err) => err);
    expect(caught).toBe(error);
    expect(getHttpStatus(caught)).toBe(500);
    expect(isNotFoundError(caught)).toBe(false);
  });

  it("recognizes a client 404 as not found", async () => {
    const error = httpError(404);
    mockGet.mockRejectedValue(error);
    const caught = await fetchInvoices().catch((err) => err);
    expect(caught).toBe(error);
    expect(isNotFoundError(caught)).toBe(true);
  });

  it("parses both the direct and enveloped invoice detail shapes", async () => {
    mockGet
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ data: invoice });

    await expect(fetchInvoiceById("0xabc123")).resolves.toEqual(invoice);
    await expect(fetchInvoiceById("0xabc123")).resolves.toEqual(invoice);
    expect(mockGet.mock.calls[0][0]).toBe("/invoices/0xabc123");
    expect(mockGet.mock.calls[1][0]).toBe("/invoices/0xabc123");
  });

  it("keeps the 404 semantics of the best bid and ranked bid fetchers", async () => {
    mockGet.mockRejectedValue(httpError(404));
    await expect(fetchBestBid("0xabc123")).resolves.toBeNull();
    await expect(fetchRankedBids("0xabc123")).resolves.toEqual([]);
    expect(mockGet.mock.calls[0][0]).toBe("/bids/0xabc123/best");
    expect(mockGet.mock.calls[1][0]).toBe("/bids/0xabc123/ranked");
  });

  it("rethrows non-404 failures from the bid fetchers", async () => {
    const error = httpError(500, "HTTP 500");
    mockGet.mockRejectedValue(error);
    await expect(fetchBestBid("0xabc123")).rejects.toBe(error);
    await expect(fetchRankedBids("0xabc123")).rejects.toBe(error);
  });

  it("parses bid responses and forwards an abort signal", async () => {
    const controller = new AbortController();
    mockGet
      .mockResolvedValueOnce({ data: bid })
      .mockResolvedValueOnce({ data: [bid] });

    await expect(
      fetchBestBid("0xabc123", { signal: controller.signal })
    ).resolves.toEqual(bid);
    await expect(fetchRankedBids("0xabc123")).resolves.toEqual([bid]);
    expect(mockGet.mock.calls[0][2]).toEqual({
      signal: controller.signal,
    });
  });

  it("passes client abort errors through untouched", async () => {
    const error = new ApiNetworkError("Request was aborted", {
      isAborted: true,
    });
    mockGet.mockRejectedValue(error);
    await expect(fetchInvoices()).rejects.toBe(error);
  });
});

describe("business endpoint wrappers", () => {
  it("forwards business invoice filters and parses the page", async () => {
    mockGet.mockResolvedValue({
      data: [invoice],
      next_cursor: null,
      has_more: false,
      freshness,
    });

    const page = await listInvoices({
      business: "GABC",
      status: "Funded",
      limit: 20,
      cursor: "c1",
    });

    expect(page.data).toEqual([invoice]);
    expect(mockGet.mock.calls[0][0]).toBe(
      "/invoices?business=GABC&status=Funded&limit=20&cursor=c1"
    );
  });

  it("propagates client errors from listInvoices and getInvoice", async () => {
    const error = httpError(404, "Invoice not found");
    mockGet.mockRejectedValue(error);
    await expect(listInvoices()).rejects.toBe(error);
    await expect(getInvoice("0xmissing")).rejects.toBe(error);
    expect(mockGet.mock.calls[1][0]).toBe("/invoices/0xmissing");
  });

  it("passes cursors and limits to disputes and settlements", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({
        data: [],
        next_cursor: null,
        has_more: false,
        freshness,
      });

    await listInvoiceDisputes("invoice-1", {
      cursor: "dispute-cursor",
      limit: 5,
    });
    await listSettlements({
      invoice_id: "invoice-1",
      cursor: "settlement-cursor",
      limit: 10,
    });

    expect(mockGet.mock.calls[0][0]).toBe(
      "/invoices/invoice-1/disputes?cursor=dispute-cursor&limit=5"
    );
    expect(mockGet.mock.calls[1][0]).toBe(
      "/settlements?invoice_id=invoice-1&cursor=settlement-cursor&limit=10"
    );
  });
});
