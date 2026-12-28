import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { notFound } from "next/navigation";
import SettlementReceiptPage from "./page";
import * as dataFetcher from "./_lib/data";
import { toJsonExport, toReceiptViewModel } from "./_lib/view-model";
import {
  useWallet,
  type WalletContextValue,
} from "@/app/lib/wallet/WalletProvider";

const SETTLEMENT_ID = "0x5e7711e123";
const mockUseParams = jest.fn();
jest.mock("next/navigation", () => ({
  useParams: () => mockUseParams(),
  notFound: jest.fn(),
}));
jest.mock("@/app/lib/wallet/WalletProvider", () => ({
  useWallet: jest.fn(),
}));

const mockNotFound = notFound as jest.Mock;
const mockUseWallet = jest.mocked(useWallet);
const mockSettlement: dataFetcher.Settlement = {
  id: SETTLEMENT_ID,
  invoice_id: "0xinv8201",
  amount: "50000000000",
  payer: "GBBXKXTNVC3QDNK7LVHRWCNVMCLK4QNKR4IQHZXR4IQHZXR4KZ",
  recipient: "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
  timestamp: 1777390800,
  status: "Paid",
};
const mockInvoice: dataFetcher.Invoice = {
  id: "0xinv8201",
  business: "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
  amount: "50000000000",
  currency: "USDC",
  due_date: 1778860800,
  status: "Paid",
  description: "Professional Services, April 2024",
  category: "Services",
  created_at: 1776000000,
  updated_at: 1777390800,
};

const createObjectURL = jest.fn((_blob: Blob) => "blob:receipt");
const revokeObjectURL = jest.fn();

function makeWallet(address?: string): WalletContextValue {
  return {
    state: address ? "CONNECTED" : "NOT_CONNECTED",
    address,
    network: "testnet",
    connect: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    signTransaction: jest.fn(async () => ""),
  };
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe("SettlementReceiptPage component", () => {
  let getSettlementSpy: jest.SpyInstance;
  let getInvoiceSpy: jest.SpyInstance;

  beforeAll(() => {
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURL,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectURL,
      writable: true,
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseParams.mockReturnValue({ id: SETTLEMENT_ID });
    mockUseWallet.mockReturnValue(makeWallet());
    getSettlementSpy = jest
      .spyOn(dataFetcher, "getSettlement")
      .mockResolvedValue(mockSettlement);
    getInvoiceSpy = jest
      .spyOn(dataFetcher, "getInvoice")
      .mockResolvedValue(mockInvoice);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("without a wallet, prompts to connect and does not fetch", () => {
    render(<SettlementReceiptPage />);

    expect(
      screen.getByText("Connect Wallet to View Receipt")
    ).toBeInTheDocument();
    expect(getSettlementSpy).not.toHaveBeenCalled();
    expect(getInvoiceSpy).not.toHaveBeenCalled();
  });

  it("uses the real wallet hook and shows receipt to an invoice business participant", async () => {
    mockUseWallet.mockReturnValue(makeWallet(mockInvoice.business));
    render(<SettlementReceiptPage />);

    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    await screen.findByText("Professional Services, April 2024");

    expect(getSettlementSpy).toHaveBeenCalledWith(
      SETTLEMENT_ID,
      expect.any(AbortSignal)
    );
    expect(getInvoiceSpy).toHaveBeenCalledWith(
      "0xinv8201",
      expect.any(AbortSignal)
    );
    expect(screen.getByText("50000000000 USDC")).toBeInTheDocument();
    expect(screen.getByText("Settled")).toBeInTheDocument();
  });

  it("does not expose receipt details to a wallet outside the participating parties", async () => {
    mockUseWallet.mockReturnValue(
      makeWallet("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
    );
    render(<SettlementReceiptPage />);

    expect(
      await screen.findByText("You don't have access to this receipt.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/50000000000/)).toBeNull();
  });

  it("calls notFound for an invalid id before fetching", () => {
    mockUseParams.mockReturnValue({ id: "not-hex" });
    mockUseWallet.mockReturnValue(makeWallet(mockInvoice.business));
    render(<SettlementReceiptPage />);

    expect(mockNotFound).toHaveBeenCalled();
    expect(getSettlementSpy).not.toHaveBeenCalled();
    expect(getInvoiceSpy).not.toHaveBeenCalled();
  });

  it("renders a not-found state with a settlements link", async () => {
    mockUseWallet.mockReturnValue(makeWallet(mockInvoice.business));
    getSettlementSpy.mockRejectedValue({
      name: "BusinessLogicError",
      message: "The requested resource was not found.",
    });
    render(<SettlementReceiptPage />);

    expect(await screen.findByText("Receipt not found")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Settlements" })
    ).toHaveAttribute("href", "/business/settlements");
  });

  it("shows a fetch error and retries the request", async () => {
    mockUseWallet.mockReturnValue(makeWallet(mockInvoice.business));
    getSettlementSpy
      .mockRejectedValueOnce(new Error("Internal Server Error"))
      .mockResolvedValueOnce(mockSettlement);
    render(<SettlementReceiptPage />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Internal Server Error")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Professional Services, April 2024");
    expect(getSettlementSpy).toHaveBeenCalledTimes(2);
  });

  it("exports the exact JSON view model without fabricated fields", async () => {
    mockUseWallet.mockReturnValue(makeWallet(mockInvoice.business));
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    render(<SettlementReceiptPage />);
    await screen.findByText("Professional Services, April 2024");

    await userEvent.click(
      screen.getByRole("button", {
        name: `Download settlement receipt ${SETTLEMENT_ID} as JSON`,
      })
    );
    await waitFor(() =>
      expect(screen.getByText("JSON downloaded.")).toBeInTheDocument()
    );

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:receipt");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe("application/json");
    await expect(readBlob(blob)).resolves.toBe(
      JSON.stringify(
        toJsonExport(toReceiptViewModel(mockSettlement, mockInvoice)),
        null,
        2
      )
    );
  });
});
