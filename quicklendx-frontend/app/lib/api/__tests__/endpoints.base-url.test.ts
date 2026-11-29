jest.mock("../../api-client", () => {
  const actual = jest.requireActual("../../api-client");
  return {
    ...actual,
    apiClient: { get: jest.fn(), post: jest.fn() },
  };
});

import { apiClient } from "../../api-client";
import {
  fetchBestBid,
  fetchInvoiceById,
  fetchInvoices,
  fetchRankedBids,
  listPortfolio,
} from "../endpoints";

const mockGet = apiClient.get as jest.Mock;

const invoice = {
  id: "inv_1",
  business: "GABC",
  amount: "1000",
  currency: "USDC",
  due_date: 1700000000,
  status: "Verified",
  description: "",
  category: "General",
  tags: [],
  created_at: 1700000000,
  updated_at: 1700000000,
};

const bid = {
  bid_id: "bid-1",
  invoice_id: "inv_1",
  investor: "GABC",
  bid_amount: "1000",
  expected_return: "1200",
  timestamp: 1700000000,
  status: "Placed",
  expiration_timestamp: 1800000000,
};

beforeEach(() => mockGet.mockReset());

describe("endpoint path ownership", () => {
  it("passes only relative /api/v1-relative paths to the shared client", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [invoice] })
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ data: bid })
      .mockResolvedValueOnce({ data: [bid] })
      .mockResolvedValueOnce({
        data: [],
        next_cursor: null,
        has_more: false,
      });

    await fetchInvoices({ status: "Verified", limit: 10 });
    await fetchInvoiceById("inv_1");
    await fetchBestBid("inv_1");
    await fetchRankedBids("inv_1");
    await listPortfolio("GINVESTOR", "cursor-1");

    expect(mockGet.mock.calls.map(([path]) => path)).toEqual([
      "/invoices?status=Verified&limit=10",
      "/invoices/inv_1",
      "/bids/inv_1/best",
      "/bids/inv_1/ranked",
      "/portfolio?investor=GINVESTOR&cursor=cursor-1",
    ]);
    for (const [path] of mockGet.mock.calls) {
      expect(path).toMatch(/^\//);
      expect(path).not.toContain("/v1/");
      expect(path).not.toMatch(/^https?:\/\//);
    }
  });

  it("encodes path parameters before handing them to the client", async () => {
    mockGet.mockResolvedValueOnce(invoice);

    await fetchInvoiceById("inv/1 ?#");

    expect(mockGet.mock.calls[0][0]).toBe("/invoices/inv%2F1%20%3F%23");
  });
});
