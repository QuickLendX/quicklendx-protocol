import { act, renderHook, waitFor } from "@testing-library/react";
import { getInvoice, getSettlement } from "./data";
import { useSettlementReceipt } from "./useSettlementReceipt";

jest.mock("./data", () => ({
  getInvoice: jest.fn(),
  getSettlement: jest.fn(),
}));

const mockGetInvoice = jest.mocked(getInvoice);
const mockGetSettlement = jest.mocked(getSettlement);
const settlement = {
  id: "0xsettle1",
  invoice_id: "0xinvoice1",
  amount: "250",
  payer: "GPAYER",
  recipient: "GRECIPIENT",
  timestamp: 1777390800,
  status: "Processing" as const,
};
const invoice = {
  id: "0xinvoice1",
  business: "GBUSINESS",
  amount: "250",
  currency: "USDC",
  due_date: 1778860800,
  status: "Paid" as const,
  description: "Consulting",
  created_at: 1776000000,
  updated_at: 1777390800,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSettlement.mockResolvedValue(settlement);
  mockGetInvoice.mockResolvedValue(invoice);
});

it("fetches and maps a receipt for a participating wallet", async () => {
  const { result } = renderHook(() =>
    useSettlementReceipt("0xsettle1", "GPAYER")
  );

  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(result.current.status === "ready" && result.current.viewModel.statusLabel)
    .toBe("Processing");
  expect(mockGetSettlement).toHaveBeenCalledWith(
    "0xsettle1",
    expect.any(AbortSignal)
  );
  expect(mockGetInvoice).toHaveBeenCalledWith(
    "0xinvoice1",
    expect.any(AbortSignal)
  );
});

it("does not fetch without a valid id and connected address", () => {
  const { result } = renderHook(() => useSettlementReceipt(null, undefined));

  expect(result.current.status).toBe("idle");
  expect(mockGetSettlement).not.toHaveBeenCalled();
  expect(mockGetInvoice).not.toHaveBeenCalled();
});

it("returns not-found for a missing settlement", async () => {
  mockGetSettlement.mockRejectedValue(
    Object.assign(new Error("not found"), { code: "NOT_FOUND" })
  );
  const { result } = renderHook(() =>
    useSettlementReceipt("0xsettle1", "GBUSINESS")
  );

  await waitFor(() => expect(result.current.status).toBe("not-found"));
});

it("denies wallets outside the participating parties", async () => {
  const { result } = renderHook(() =>
    useSettlementReceipt("0xsettle1", "GSTRANGER")
  );

  await waitFor(() => expect(result.current.status).toBe("unauthorized"));
});

it("exposes fetch errors and retries on request", async () => {
  mockGetSettlement
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(settlement);
  const { result } = renderHook(() =>
    useSettlementReceipt("0xsettle1", "GBUSINESS")
  );

  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.status === "error" && result.current.message).toBe(
    "offline"
  );
  await act(async () => result.current.retry());
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(mockGetSettlement).toHaveBeenCalledTimes(2);
});
