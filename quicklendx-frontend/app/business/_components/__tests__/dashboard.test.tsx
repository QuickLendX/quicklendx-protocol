import { fireEvent, render, screen } from "@testing-library/react";
import { AlertsPanel } from "@/app/business/_components/AlertsPanel";
import { MetricCard } from "@/app/business/_components/MetricCard";
import { PipelineStrip } from "@/app/business/_components/PipelineStrip";
import type { DashboardAlert, PipelineSummary } from "@/app/business/_lib/view-model";

const alerts: DashboardAlert[] = [
  {
    id: "dispute-1",
    severity: "urgent",
    title: "Invoice 0xaaaaaaaa…aaaa is disputed",
    detail: "Amount 5,000.00 USDC.",
    actionLabel: "View and respond",
    href: "/business/invoices/0xaaa",
    rank: 0,
  },
  {
    id: "awaiting-bids",
    severity: "info",
    title: "2 invoices awaiting a first bid",
    detail: "Total 3,000.00 USDC.",
    actionLabel: "View pipeline",
    href: "#pipeline",
    rank: 2,
  },
];

describe("AlertsPanel", () => {
  it("renders each alert with its severity and action", () => {
    render(<AlertsPanel alerts={alerts} />);

    expect(screen.getByText("Urgent")).toBeInTheDocument();
    expect(screen.getByText("Action")).toBeInTheDocument();
    expect(screen.getAllByTestId("dashboard-alert")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "View and respond" })).toHaveAttribute(
      "href",
      "/business/invoices/0xaaa"
    );
  });

  it("dismisses an alert without touching the others", () => {
    render(<AlertsPanel alerts={alerts} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Dismiss" })[0]);

    expect(screen.getAllByTestId("dashboard-alert")).toHaveLength(1);
    expect(screen.queryByText("Invoice 0xaaaaaaaa…aaaa is disputed")).not.toBeInTheDocument();
  });

  it("shows a calm empty state", () => {
    render(<AlertsPanel alerts={[]} />);
    expect(screen.getByText("Nothing needs your attention right now.")).toBeInTheDocument();
  });
});

describe("MetricCard", () => {
  it("carries the calculation in the tooltip and links to the drill-down", () => {
    render(
      <MetricCard
        label="Expected payout"
        value="8,245.00 USDC"
        context="Fees of 255.00 already deducted"
        tooltip="Net cash: funded amount minus the 3% platform fee."
        action={{ label: "View schedule", href: "#receipts" }}
      />
    );

    expect(screen.getByText("Expected payout")).toBeInTheDocument();
    expect(screen.getByText("8,245.00 USDC")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View schedule" })).toHaveAttribute(
      "href",
      "#receipts"
    );
    expect(screen.getByTestId("metric-card")).toHaveAttribute(
      "title",
      "Net cash: funded amount minus the 3% platform fee."
    );
  });
});

describe("PipelineStrip", () => {
  const summary: PipelineSummary = {
    counts: { created: 5, pending: 8, funded: 12, settled: 127, disputed: 1 },
    staged: 153,
    total: 156,
    complete: false,
  };

  it("renders every stage count and flags the cancelled remainder", () => {
    render(<PipelineStrip summary={summary} />);

    expect(screen.getByLabelText("Created: 5 invoices")).toBeInTheDocument();
    expect(screen.getByLabelText("Settled: 127 invoices")).toBeInTheDocument();
    expect(
      screen.getByText(/3 cancelled and outside the pipeline/)
    ).toBeInTheDocument();
  });
});
