import { render, screen } from "@testing-library/react";
import { ReceiptExportActions } from "./ReceiptExportActions";
import { ReceiptParties } from "./ReceiptParties";
import { ReceiptShell } from "./ReceiptShell";
import { ReceiptSummary } from "./ReceiptSummary";
import type { ReceiptViewModel } from "../_lib/view-model";

const viewModel: ReceiptViewModel = {
  id: "0xsettle123",
  settlementDate: "2026-04-28T15:45:00.000Z",
  rawTimestamp: 1777390800,
  status: "Processing",
  statusLabel: "Processing",
  settledAmount: "500",
  payer: "GPAYER",
  recipient: "GRECIPIENT",
  invoice: {
    id: "0xinvoice123",
    amount: "500",
    currency: "USDC",
    dueDate: "2026-05-15T00:00:00.000Z",
    rawDueDate: 1778860800,
    description: "Consulting services",
    business: "GBUSINESS",
  },
};

describe("receipt components", () => {
  it("renders a shared shell with heading and settlements back link", () => {
    render(
      <ReceiptShell>
        <p>Receipt body</p>
      </ReceiptShell>
    );

    expect(
      screen.getByRole("heading", { name: "Settlement Receipt" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to settlements" })
    ).toHaveAttribute("href", "/business/settlements");
  });

  it("renders invoice details and a plain-text Processing badge", () => {
    render(<ReceiptSummary viewModel={viewModel} />);

    expect(screen.getByText("Processing")).toBeInTheDocument();
    expect(screen.getByText("500 USDC")).toBeInTheDocument();
    expect(screen.getByText("Consulting services")).toBeInTheDocument();
  });

  it("builds party explorer links from the configured network", () => {
    const previousNetwork = process.env.NEXT_PUBLIC_NETWORK;
    process.env.NEXT_PUBLIC_NETWORK = "public";
    try {
      render(<ReceiptParties viewModel={viewModel} />);
      expect(
        screen.getByRole("link", { name: /View account GPAYER/ })
      ).toHaveAttribute(
        "href",
        "https://stellar.expert/explorer/public/account/GPAYER"
      );
    } finally {
      if (previousNetwork === undefined) {
        delete process.env.NEXT_PUBLIC_NETWORK;
      } else {
        process.env.NEXT_PUBLIC_NETWORK = previousNetwork;
      }
    }
  });

  it("shows all receipt export actions", () => {
    render(<ReceiptExportActions viewModel={viewModel} />);

    expect(
      screen.getByRole("button", {
        name: "Download settlement receipt 0xsettle123 as JSON",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Print settlement receipt 0xsettle123" })
    ).toBeInTheDocument();
  });
});
