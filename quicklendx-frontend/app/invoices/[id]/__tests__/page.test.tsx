import { render, screen, waitFor } from "@testing-library/react";
import EmailInvoiceRedirectPage from "../page";
import { getInvoice } from "@/app/lib/api/endpoints";
import { useWallet } from "@/app/lib/wallet/WalletProvider";

const mockReplace = jest.fn();
const mockNotFound = jest.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
let mockInvoiceId = "0x1234";

jest.mock("next/navigation", () => ({
  useParams: () => ({ id: mockInvoiceId }),
  useRouter: () => ({ replace: mockReplace }),
  notFound: () => mockNotFound(),
}));

jest.mock("@/app/lib/api/endpoints", () => ({
  getInvoice: jest.fn(),
}));

jest.mock("@/app/lib/wallet/WalletProvider", () => ({
  useWallet: jest.fn(),
}));

const mockGetInvoice = jest.mocked(getInvoice);
const mockUseWallet = jest.mocked(useWallet) as jest.Mock;

describe("EmailInvoiceRedirectPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInvoiceId = "0x1234";
    mockGetInvoice.mockResolvedValue({
      id: "0x1234",
      business: "G-BUSINESS",
      amount: "1000",
      currency: "USDC",
      due_date: 1,
      status: "Verified",
      description: "",
      category: "Other",
      tags: [],
      created_at: 1,
      updated_at: 1,
    });
    mockUseWallet.mockReturnValue({
      state: "CONNECTED",
      address: "G-BUSINESS",
    });
  });

  it("redirects the invoice business to the business detail page", async () => {
    render(<EmailInvoiceRedirectPage />);

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/business/invoices/0x1234")
    );
  });

  it("redirects other wallets to the investor detail page", async () => {
    mockUseWallet.mockReturnValue({
      state: "CONNECTED",
      address: "G-INVESTOR",
    });

    render(<EmailInvoiceRedirectPage />);

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/invest/invoices/0x1234")
    );
  });

  it("404s malformed invoice ids without requesting invoice data", () => {
    mockInvoiceId = "bad-id";

    expect(() => render(<EmailInvoiceRedirectPage />)).toThrow("NEXT_NOT_FOUND");
    expect(mockGetInvoice).not.toHaveBeenCalled();
  });

  it("shows a visible error if the invoice cannot be loaded", async () => {
    mockGetInvoice.mockRejectedValue(new Error("Invoice API unavailable"));

    render(<EmailInvoiceRedirectPage />);

    expect(
      await screen.findByText(
        "Unable to open this invoice: Invoice API unavailable"
      )
    ).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
