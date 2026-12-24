import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DisputesPage from "@/app/disputes/page";
import DisputeDetailPage from "@/app/disputes/[id]/page";
import { DisputeStatusChip } from "@/app/disputes/_components/DisputeStatusChip";
import * as disputesApi from "@/app/lib/api/disputes";
import type { Dispute, Invoice } from "@/app/lib/api/endpoints";
import { WalletProvider } from "@/app/lib/wallet/WalletProvider";

const mockNotFound = jest.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockSearchParams = new URLSearchParams();

jest.mock("next/navigation", () => ({
  useParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => "/disputes",
  useSearchParams: () => mockSearchParams,
  notFound: () => mockNotFound(),
}));

jest.mock("@/app/lib/api/disputes", () => {
  const actual = jest.requireActual("@/app/lib/api/disputes");
  return {
    ...actual,
    fetchDisputesForWallet: jest.fn(),
    fetchDisputeDetailForWallet: jest.fn(),
  };
});

const mockedFetchDisputes =
  disputesApi.fetchDisputesForWallet as jest.MockedFunction<
    typeof disputesApi.fetchDisputesForWallet
  >;
const mockedFetchDetail =
  disputesApi.fetchDisputeDetailForWallet as jest.MockedFunction<
    typeof disputesApi.fetchDisputeDetailForWallet
  >;

const BUSINESS = "GBUSINESSOWNER000000000000000000000000000000000000000000";
const INVESTOR = "GINVESTOR0000000000000000000000000000000000000000000000000";
const OTHER = "GOTHERWALLET0000000000000000000000000000000000000000000000";

const INVOICE_ID =
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const INVOICE_2 =
  "0x9999999999999999999999999999999999999999999999999999999999999999";
const INVOICE_3 =
  "0x7777777777777777777777777777777777777777777777777777777777777777";
const DISPUTE_OPEN = "0xopen0000000000000000000000000000000000000000000000000000000";
const DISPUTE_RESOLVED =
  "0xresolved00000000000000000000000000000000000000000000000000000";
const DISPUTE_REJECTED =
  "0xrejected00000000000000000000000000000000000000000000000000000";
const DISPUTE_ACTIVE =
  "0xactive0000000000000000000000000000000000000000000000000000000";

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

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
    metadata: {
      customer_name: "Debtor Customer LLC",
      customer_address: "123 Debtor Street, Suite 9",
      tax_id: "TAX-SECRET-42",
    },
    created_at: nowSeconds() - 86_400,
    updated_at: nowSeconds() - 3_600,
    ...overrides,
  };
}

function makeDispute(overrides: Partial<Dispute> = {}): Dispute {
  return {
    id: DISPUTE_OPEN,
    invoice_id: INVOICE_ID,
    initiator: INVESTOR,
    reason: "Goods were not delivered as described",
    status: "Open",
    created_at: nowSeconds() - 7_200,
    evidence: [],
    attachments: [],
    timeline: [],
    ...overrides,
  };
}

function renderWithWallet(
  ui: React.ReactElement,
  options: { address?: string; connected?: boolean } = {}
) {
  const { address = BUSINESS, connected = true } = options;
  return render(
    <WalletProvider
      initialState={connected ? "CONNECTED" : "NOT_CONNECTED"}
      initialAddress={connected ? address : undefined}
    >
      {ui}
    </WalletProvider>
  );
}

class NotFoundBoundary extends React.Component<
  { children: React.ReactNode },
  { message: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { message: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch() {
    // Suppress React's default logging in tests; the boundary is the assertion.
  }

  render() {
    if (this.state.message) {
      return <div data-testid="not-found-boundary">{this.state.message}</div>;
    }
    return this.props.children;
  }
}

beforeEach(() => {
  mockParams = {};
  mockSearchParams = new URLSearchParams();
  mockReplace.mockReset();
  mockPush.mockReset();
  mockNotFound.mockClear();
  mockedFetchDisputes.mockReset();
  mockedFetchDetail.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("DisputeStatusChip", () => {
  it("renders the normalised label and status attribute", () => {
    const { rerender } = render(<DisputeStatusChip status="Disputed" />);
    expect(screen.getByTestId("dispute-status-chip")).toHaveTextContent("Open");
    expect(screen.getByTestId("dispute-status-chip")).toHaveAttribute(
      "data-status",
      "Open"
    );
    rerender(<DisputeStatusChip status="UnderReview" />);
    expect(screen.getByTestId("dispute-status-chip")).toHaveTextContent(
      "Under review"
    );
    expect(screen.getByTestId("dispute-status-chip")).toHaveAttribute(
      "data-status",
      "UnderReview"
    );
  });
});

describe("Disputes list page", () => {
  function buildSnapshot() {
    const invoiceA = makeInvoice();
    const invoiceB = makeInvoice({ id: INVOICE_2, business: BUSINESS });
    const invoiceC = makeInvoice({
      id: INVOICE_3,
      business: OTHER,
      investor: OTHER,
    });
    return {
      items: [
        {
          dispute: makeDispute({
            id: DISPUTE_OPEN,
            invoice_id: INVOICE_ID,
            status: "Open",
            response_deadline: nowSeconds() + 7200,
          }),
          invoice: invoiceA,
        },
        {
          dispute: makeDispute({
            id: DISPUTE_RESOLVED,
            invoice_id: INVOICE_2,
            status: "Resolved",
            resolution_outcome: "FavorBusiness",
            response_deadline: nowSeconds() + 7200,
          }),
          invoice: invoiceB,
        },
        {
          dispute: makeDispute({
            id: "0xhidden",
            invoice_id: INVOICE_3,
            status: "Open",
            response_deadline: nowSeconds() + 7200,
          }),
          invoice: invoiceC,
        },
        {
          dispute: makeDispute({
            id: "0xnone",
            invoice_id: INVOICE_ID,
            status: "None",
          }),
          invoice: invoiceA,
        },
      ],
      portfolioInvoiceIds: [] as string[],
      fetchedAt: Date.now(),
      isStale: false,
    };
  }

  it("lists only disputes on the wallet's invoices with status, deadline and action-needed markers", async () => {
    mockedFetchDisputes.mockResolvedValue(buildSnapshot());

    const { container } = renderWithWallet(<DisputesPage />);

    const openHeading = await screen.findByText(`Dispute #${DISPUTE_OPEN}`);
    expect(openHeading).toBeInTheDocument();

    const rows = screen.getAllByTestId("dispute-row");
    expect(rows).toHaveLength(2);

    const openRow = rows.find((row) =>
      row.textContent?.includes(DISPUTE_OPEN)
    ) as HTMLElement;
    const resolvedRow = rows.find((row) =>
      row.textContent?.includes(DISPUTE_RESOLVED)
    ) as HTMLElement;

    expect(within(openRow).getByTestId("dispute-status-chip")).toHaveTextContent(
      "Open"
    );
    expect(within(openRow).getByTestId("action-needed")).toHaveTextContent(
      "Action needed"
    );
    expect(within(openRow).getByText(/Response deadline/i)).toBeInTheDocument();
    expect(within(openRow).getByText(/remaining/i)).toBeInTheDocument();
    expect(within(openRow).getByRole("link")).toHaveAttribute(
      "href",
      `/disputes/${DISPUTE_OPEN}`
    );

    expect(
      within(resolvedRow).getByTestId("dispute-status-chip")
    ).toHaveTextContent("Resolved");
    expect(within(resolvedRow).queryByTestId("action-needed")).toBeNull();
    expect(within(resolvedRow).getByRole("link")).toHaveAttribute(
      "href",
      `/disputes/${DISPUTE_RESOLVED}`
    );

    // Non-party and None rows are filtered out.
    expect(screen.queryByText(/0xhidden/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0xnone/)).not.toBeInTheDocument();

    // No debtor PII from invoice metadata is rendered.
    expect(container.textContent).not.toContain("Debtor Customer LLC");
    expect(container.textContent).not.toContain("123 Debtor Street");
    expect(container.textContent).not.toContain("TAX-SECRET-42");

    // Deadlines show the invoice amount formatting.
    expect(within(openRow).getByText("5000.0000000 USDC")).toBeInTheDocument();
    expect(within(openRow).getByText("Business")).toBeInTheDocument();
  });

  it("filters by status and syncs the selected filter to the URL", async () => {
    mockedFetchDisputes.mockResolvedValue(buildSnapshot());
    const user = userEvent.setup();

    renderWithWallet(<DisputesPage />);
    await screen.findByText(`Dispute #${DISPUTE_OPEN}`);

    await user.click(screen.getByRole("button", { name: "Resolved" }));

    expect(screen.getByText(`Dispute #${DISPUTE_RESOLVED}`)).toBeInTheDocument();
    expect(screen.queryByText(`Dispute #${DISPUTE_OPEN}`)).not.toBeInTheDocument();
    expect(mockReplace).toHaveBeenCalledWith("/disputes?status=Resolved");

    await user.click(screen.getByRole("button", { name: "Rejected" }));
    expect(screen.getByText("No disputes match this filter")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all disputes" }));
    expect(screen.getByText(`Dispute #${DISPUTE_OPEN}`)).toBeInTheDocument();
    expect(screen.getByText(`Dispute #${DISPUTE_RESOLVED}`)).toBeInTheDocument();
    expect(mockReplace).toHaveBeenLastCalledWith("/disputes");
  });

  it("honours an initial status query parameter", async () => {
    mockSearchParams = new URLSearchParams("status=Resolved");
    mockedFetchDisputes.mockResolvedValue(buildSnapshot());

    renderWithWallet(<DisputesPage />);

    expect(
      await screen.findByText(`Dispute #${DISPUTE_RESOLVED}`)
    ).toBeInTheDocument();
    expect(screen.queryByText(`Dispute #${DISPUTE_OPEN}`)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resolved" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("shows the empty state when there are no disputes", async () => {
    mockedFetchDisputes.mockResolvedValue({
      items: [],
      portfolioInvoiceIds: [],
      fetchedAt: Date.now(),
      isStale: false,
    });

    renderWithWallet(<DisputesPage />);
    expect(
      await screen.findByText(/You have no active disputes at this time/i)
    ).toBeInTheDocument();
  });

  it("shows an error alert and retries the fetch", async () => {
    mockedFetchDisputes
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValueOnce(buildSnapshot());
    const user = userEvent.setup();

    renderWithWallet(<DisputesPage />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Network down");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(`Dispute #${DISPUTE_OPEN}`)).toBeInTheDocument();
    expect(mockedFetchDisputes).toHaveBeenCalledTimes(2);
  });

  it("shows a cached-data warning when the cache marks the snapshot stale", async () => {
    mockedFetchDisputes.mockResolvedValue({
      ...buildSnapshot(),
      isStale: true,
    });
    renderWithWallet(<DisputesPage />);
    expect(
      await screen.findByText(/Showing cached dispute data/i)
    ).toBeInTheDocument();
  });

  it("asks disconnected users to connect a wallet without fetching", () => {
    renderWithWallet(<DisputesPage />, { connected: false });
    expect(screen.getByText("Connect your wallet")).toBeInTheDocument();
    expect(mockedFetchDisputes).not.toHaveBeenCalled();
  });

  it("aborts the in-flight request on unmount", async () => {
    let capturedSignal: AbortSignal | undefined;
    mockedFetchDisputes.mockImplementation((_wallet, options) => {
      capturedSignal = options?.signal;
      return new Promise(() => undefined);
    });

    const { unmount } = renderWithWallet(<DisputesPage />);
    await waitFor(() => expect(capturedSignal).toBeDefined());
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe("Dispute detail page", () => {
  function ownedResult(dispute: Dispute, invoice: Invoice = makeInvoice()) {
    return {
      status: "ok" as const,
      item: { dispute, invoice },
      rolePortfolioInvoiceIds: [] as string[],
    };
  }

  it("shows an active dispute with timeline, evidence metadata and respond CTA", async () => {
    mockParams = { id: DISPUTE_ACTIVE };
    const opened = nowSeconds() - 10_000;
    const review = nowSeconds() - 5_000;
    const dispute = makeDispute({
      id: DISPUTE_ACTIVE,
      status: "UnderReview",
      initiator: INVESTOR,
      created_at: opened,
      under_review_at: review,
      response_deadline: nowSeconds() + 7200,
      evidence: [
        {
          file_name: "delivery-receipt.pdf",
          file_type: "application/pdf",
          file_hash: "0xevidencehash",
          uploaded_by: "uploader-secret@example.com",
        } as unknown as NonNullable<Dispute["evidence"]>[number],
      ],
    });
    mockedFetchDetail.mockResolvedValue(ownedResult(dispute));

    const { container } = renderWithWallet(<DisputeDetailPage />);

    expect(
      await screen.findByRole("heading", {
        name: `Dispute #${DISPUTE_ACTIVE}`,
      })
    ).toBeInTheDocument();
    expect(screen.getByTestId("dispute-status-chip")).toHaveTextContent(
      "Under review"
    );
    expect(screen.getByTestId("action-needed")).toHaveTextContent(
      "Action needed"
    );
    expect(screen.getByText(/Goods were not delivered/i)).toBeInTheDocument();

    // Invoice summary (no debtor PII) and link to the role's invoice page.
    const summaryHeading = screen.getByRole("heading", {
      name: "Invoice summary",
    });
    expect(summaryHeading).toBeInTheDocument();
    expect(screen.getByRole("link", { name: INVOICE_ID })).toHaveAttribute(
      "href",
      `/business/invoices/${encodeURIComponent(INVOICE_ID)}`
    );
    expect(screen.getByText("5000.0000000 USDC")).toBeInTheDocument();
    expect(screen.getByText("Freight services for Q2")).toBeInTheDocument();
    expect(container.textContent).not.toContain("Debtor Customer LLC");
    expect(container.textContent).not.toContain("123 Debtor Street");
    expect(container.textContent).not.toContain("TAX-SECRET-42");

    // Timeline order: Opened before UnderReview.
    const timeline = screen.getByTestId("dispute-timeline");
    const timelineItems = within(timeline).getAllByRole("listitem");
    expect(timelineItems).toHaveLength(2);
    expect(timelineItems[0]).toHaveTextContent("Dispute opened");
    expect(timelineItems[1]).toHaveTextContent("Under review");

    // Evidence shows only name, type and hash.
    const evidence = screen.getByTestId("evidence-list");
    expect(evidence).toHaveTextContent("delivery-receipt.pdf");
    expect(evidence).toHaveTextContent("Type: application/pdf");
    expect(evidence).toHaveTextContent("Hash: 0xevidencehash");
    expect(evidence.textContent).not.toContain("uploader-secret@example.com");

    // Active dispute: no resolution section, respond CTA allowed.
    expect(screen.queryByTestId("resolution-outcome")).toBeNull();
    const cta = screen.getByTestId("respond-cta");
    expect(cta).toHaveTextContent("Respond to dispute");
    expect(cta).toHaveAttribute(
      "href",
      `/disputes/${encodeURIComponent(DISPUTE_ACTIVE)}/respond`
    );
  });

  it("shows the resolution outcome and finality messaging for resolved disputes without a respond link", async () => {
    mockParams = { id: DISPUTE_RESOLVED };
    const opened = nowSeconds() - 20_000;
    const review = nowSeconds() - 10_000;
    const resolved = nowSeconds() - 1_000;
    const dispute = makeDispute({
      id: DISPUTE_RESOLVED,
      status: "Resolved",
      created_at: opened,
      under_review_at: review,
      resolved_at: resolved,
      resolution_outcome: "FavorInvestor",
      resolution_note: "The evidence supports the claim.",
      response_deadline: nowSeconds() + 7200,
    });
    mockedFetchDetail.mockResolvedValue(ownedResult(dispute));

    const { container } = renderWithWallet(<DisputeDetailPage />);

    expect(
      await screen.findByRole("heading", {
        name: `Dispute #${DISPUTE_RESOLVED}`,
      })
    ).toBeInTheDocument();

    const timelineItems = within(
      screen.getByTestId("dispute-timeline")
    ).getAllByRole("listitem");
    expect(timelineItems.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Dispute opened"),
      expect.stringContaining("Under review"),
      expect.stringContaining("Dispute resolved"),
    ]);

    const outcome = screen.getByTestId("resolution-outcome");
    expect(within(outcome).getByText("Dispute resolved")).toBeInTheDocument();
    expect(
      within(outcome).getByText("Outcome: In favor of the investor")
    ).toBeInTheDocument();
    expect(
      within(outcome).getByText("The evidence supports the claim.")
    ).toBeInTheDocument();
    expect(screen.getByTestId("resolution-finality")).toHaveTextContent(
      /final/i
    );
    expect(screen.getByText("Responses are closed")).toBeInTheDocument();
    expect(screen.queryByTestId("respond-cta")).toBeNull();
    expect(container.querySelectorAll('a[href*="/respond"]')).toHaveLength(0);

    expect(screen.queryByTestId("action-needed")).toBeNull();
    expect(screen.getByText("No evidence has been attached.")).toBeInTheDocument();
  });

  it("shows finality messaging for rejected disputes without a respond link", async () => {
    mockParams = { id: DISPUTE_REJECTED };
    const dispute = makeDispute({
      id: DISPUTE_REJECTED,
      status: "Rejected",
      resolution_note: "The claim was not supported by the attached evidence.",
      response_deadline: nowSeconds() + 7200,
    });
    mockedFetchDetail.mockResolvedValue(ownedResult(dispute));

    renderWithWallet(<DisputeDetailPage />);

    expect(
      await screen.findByRole("heading", {
        name: `Dispute #${DISPUTE_REJECTED}`,
      })
    ).toBeInTheDocument();
    const outcome = screen.getByTestId("resolution-outcome");
    expect(within(outcome).getByText("Dispute rejected")).toBeInTheDocument();
    expect(within(outcome).getByText("Outcome: Rejected")).toBeInTheDocument();
    expect(screen.getByTestId("resolution-finality")).toHaveTextContent(
      /final/i
    );
    expect(screen.queryByTestId("respond-cta")).toBeNull();
  });

  it("shows an access message and no dispute data to non-parties", async () => {
    mockParams = { id: DISPUTE_OPEN };
    mockedFetchDetail.mockResolvedValue({ status: "forbidden" });

    const { container } = renderWithWallet(<DisputeDetailPage />);

    expect(
      await screen.findByText("You do not have access to this dispute")
    ).toBeInTheDocument();
    expect(screen.getByTestId("dispute-access-denied")).toBeInTheDocument();
    expect(screen.queryByTestId("dispute-detail")).toBeNull();
    expect(container.textContent).not.toContain(INVOICE_ID);
    expect(container.textContent).not.toContain("Goods were not delivered");
    expect(container.textContent).not.toContain("Debtor Customer LLC");
    expect(container.querySelectorAll('a[href*="/respond"]')).toHaveLength(0);
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it("calls notFound for unknown dispute ids", async () => {
    mockParams = { id: "0xunknown" };
    mockedFetchDetail.mockResolvedValue({ status: "not_found" });

    renderWithWallet(
      <NotFoundBoundary>
        <DisputeDetailPage />
      </NotFoundBoundary>
    );

    expect(await screen.findByTestId("not-found-boundary")).toHaveTextContent(
      "NEXT_NOT_FOUND"
    );
    expect(mockNotFound).toHaveBeenCalled();
    expect(screen.queryByTestId("dispute-detail")).toBeNull();
  });

  it("shows an error alert and retries loading the detail", async () => {
    mockParams = { id: DISPUTE_ACTIVE };
    const dispute = makeDispute({ id: DISPUTE_ACTIVE, status: "Open" });
    mockedFetchDetail
      .mockRejectedValueOnce(new Error("Detail unavailable"))
      .mockResolvedValueOnce(ownedResult(dispute));
    const user = userEvent.setup();

    renderWithWallet(<DisputeDetailPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Detail unavailable");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", { name: `Dispute #${DISPUTE_ACTIVE}` })
    ).toBeInTheDocument();
    expect(mockedFetchDetail).toHaveBeenCalledTimes(2);
  });

  it("asks disconnected users to connect a wallet without fetching", () => {
    mockParams = { id: DISPUTE_OPEN };
    renderWithWallet(<DisputeDetailPage />, { connected: false });
    expect(screen.getByText("Connect your wallet")).toBeInTheDocument();
    expect(mockedFetchDetail).not.toHaveBeenCalled();
  });

  it("allows investor portfolio parties to view and respond to a dispute", async () => {
    mockParams = { id: DISPUTE_ACTIVE };
    const dispute = makeDispute({
      id: DISPUTE_ACTIVE,
      status: "Open",
      initiator: OTHER,
      response_deadline: nowSeconds() + 7200,
    });
    const invoice = makeInvoice({
      business: OTHER,
      investor: INVESTOR,
    });
    mockedFetchDetail.mockResolvedValue({
      status: "ok",
      item: { dispute, invoice },
      rolePortfolioInvoiceIds: [invoice.id],
    });

    renderWithWallet(<DisputeDetailPage />, { address: INVESTOR });

    expect(
      await screen.findByRole("heading", { name: `Dispute #${DISPUTE_ACTIVE}` })
    ).toBeInTheDocument();
    expect(
      screen.getByText("You are the investor on this invoice.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: invoice.id })).toHaveAttribute(
      "href",
      `/invest/invoices/${encodeURIComponent(invoice.id)}`
    );
    expect(screen.getByTestId("action-needed")).toBeInTheDocument();
    expect(screen.getByTestId("respond-cta")).toHaveAttribute(
      "href",
      `/disputes/${encodeURIComponent(DISPUTE_ACTIVE)}/respond`
    );
  });

  it("does not offer a respond CTA when the user already responded", async () => {
    mockParams = { id: DISPUTE_ACTIVE };
    const dispute = makeDispute({
      id: DISPUTE_ACTIVE,
      status: "UnderReview",
      has_responded: true,
      response_deadline: nowSeconds() + 7200,
    });
    mockedFetchDetail.mockResolvedValue(ownedResult(dispute));

    const { container } = renderWithWallet(<DisputeDetailPage />);

    expect(
      await screen.findByText("Your response has been submitted")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("respond-cta")).toBeNull();
    expect(container.querySelectorAll('a[href*="/respond"]')).toHaveLength(0);
  });
});
