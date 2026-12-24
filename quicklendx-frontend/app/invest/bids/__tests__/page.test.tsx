import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import InvestBidsPage from "../page";
import * as bidsApi from "../../../lib/api/bids";
import { useWallet } from "../../../lib/wallet/WalletProvider";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

jest.mock("../../../lib/api/bids");
jest.mock("../../../lib/wallet/WalletProvider", () => ({
  useWallet: jest.fn(),
}));

// Suppress interval noise from DeadlineCountdown/countdown logic
jest.useFakeTimers();

const INVESTOR = "GINVESTOR7XQ2ZK4ABCDEF123456789";

function connectWallet() {
  (useWallet as jest.Mock).mockReturnValue({
    state: "CONNECTED",
    address: INVESTOR,
  });
}

function disconnectWallet() {
  (useWallet as jest.Mock).mockReturnValue({
    state: "NOT_CONNECTED",
    address: undefined,
  });
}

const NOW_SECONDS = 1_780_000_000;
const FUTURE_EXPIRY = NOW_SECONDS + 7 * 24 * 3600; // 7 days from now
const PAST_EXPIRY = NOW_SECONDS - 3600; // 1 hour ago

const bid1 = {
  bid_id: "bid-1",
  invoice_id: "0xinvoice1",
  investor: INVESTOR,
  bid_amount: "50000",
  expected_return: "52500",
  timestamp: NOW_SECONDS - 86400,
  status: "Placed" as const,
  expiration_timestamp: FUTURE_EXPIRY,
};

const bid2 = {
  bid_id: "bid-2",
  invoice_id: "0xinvoice2",
  investor: INVESTOR,
  bid_amount: "80000",
  expected_return: "84000",
  timestamp: NOW_SECONDS - 172800,
  status: "Accepted" as const,
  expiration_timestamp: FUTURE_EXPIRY,
};

const bid3 = {
  bid_id: "bid-3",
  invoice_id: "0xinvoice3",
  investor: INVESTOR,
  bid_amount: "30000",
  expected_return: "31500",
  timestamp: NOW_SECONDS - 500,
  status: "Placed" as const,
  expiration_timestamp: PAST_EXPIRY, // already past
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("/invest/bids page", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    connectWallet();
    // Mock Date.now to control "now" for enrichment
    jest.spyOn(Date, "now").mockReturnValue(NOW_SECONDS * 1000);
    (bidsApi.listInvestorBids as jest.Mock).mockResolvedValue({
      data: [bid1, bid2],
    });
    (bidsApi.batchFetchBestBids as jest.Mock).mockResolvedValue({
      "0xinvoice1": { bid_amount: "50000" },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows a wallet-connection gate when no wallet is connected", () => {
    disconnectWallet();
    render(<InvestBidsPage />);
    expect(screen.getByText(/connect your wallet to view your bids/i)).toBeInTheDocument();
    expect(bidsApi.listInvestorBids).not.toHaveBeenCalled();
  });

  it("shows skeleton rows while loading", () => {
    (bidsApi.listInvestorBids as jest.Mock).mockReturnValue(new Promise(() => {}));
    render(<InvestBidsPage />);
    const skeletons = screen.getAllByTestId("bid-skeleton-row");
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it("renders a table row for each bid when loaded", async () => {
    render(<InvestBidsPage />);
    const rows = await screen.findAllByTestId("bid-row");
    expect(rows).toHaveLength(2);
  });

  it("shows the invoice link pointing to the invoice detail page", async () => {
    render(<InvestBidsPage />);
    await screen.findAllByTestId("bid-row");
    const link = screen.getAllByRole("link", { name: /0xinvoice1/i })[0];
    expect(link).toHaveAttribute("href", "/invest/invoices/0xinvoice1");
  });

  it("flags a bid as Expired in the table when client clock says it is past expiry", async () => {
    (bidsApi.listInvestorBids as jest.Mock).mockResolvedValue({
      data: [bid3], // expiration_timestamp in the past
    });
    render(<InvestBidsPage />);
    await screen.findAllByTestId("bid-row");
    // The status badge should show "Expired"
    const expiredBadges = screen.getAllByText("Expired");
    expect(expiredBadges.length).toBeGreaterThan(0);
  });

  it("shows an error alert and a retry button on failure", async () => {
    (bidsApi.listInvestorBids as jest.Mock).mockRejectedValueOnce(
      new Error("Network error")
    );
    render(<InvestBidsPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Network error");
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("retries the fetch when the try-again button is clicked", async () => {
    (bidsApi.listInvestorBids as jest.Mock)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ data: [bid1] });

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<InvestBidsPage />);

    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() =>
      expect(bidsApi.listInvestorBids).toHaveBeenCalledTimes(2)
    );
    expect(await screen.findAllByTestId("bid-row")).toHaveLength(1);
  });

  it("shows the empty state when the investor has no bids", async () => {
    (bidsApi.listInvestorBids as jest.Mock).mockResolvedValue({ data: [] });
    render(<InvestBidsPage />);
    expect(await screen.findByTestId("bids-empty-state")).toBeInTheDocument();
    expect(screen.queryByTestId("bid-row")).not.toBeInTheDocument();
  });

  it("shows a filtered empty state when the status filter matches nothing", async () => {
    (bidsApi.listInvestorBids as jest.Mock).mockResolvedValue({ data: [bid1] });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(<InvestBidsPage />);
    await screen.findAllByTestId("bid-row");

    // Switch filter to "Accepted" — bid1 is "Placed", so nothing matches
    await user.selectOptions(
      screen.getByRole("combobox", { name: /filter by status/i }),
      "accepted"
    );

    expect(await screen.findByTestId("bids-empty-state")).toBeInTheDocument();
    expect(screen.getByText(/no bids match your filters/i)).toBeInTheDocument();
  });

  it("includes a link to the portfolio page", async () => {
    render(<InvestBidsPage />);
    await screen.findAllByTestId("bid-row");
    expect(screen.getByRole("link", { name: /view portfolio/i })).toHaveAttribute(
      "href",
      "/portfolio"
    );
  });

  it("renders the page heading", () => {
    render(<InvestBidsPage />);
    expect(screen.getByRole("heading", { name: /my bids/i })).toBeInTheDocument();
  });
});
