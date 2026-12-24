import React from "react";
import { render, screen } from "@testing-library/react";
import { InvoiceCard } from "../InvoiceCard";
import { toPublicInvoice } from "../../invest/_lib/view-model";
import { expectNoA11yViolations } from "../../../tests/a11y";

const baseInvoice = toPublicInvoice({
  id: "INV-2026-001",
  amount: "50000",
  currency: "USDC",
  due_date: 1798675200,
  status: "Verified",
  description: "Net-30 wholesale logistics invoice",
  category: "Logistics",
});

describe("InvoiceCard", () => {
  it("renders invoice details with no accessibility violations", async () => {
    const { container } = render(<InvoiceCard invoice={baseInvoice} />);

    expect(screen.getByText("INV-2026-001")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /view details/i })
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations with a populated bestBidSlot", async () => {
    const { container } = render(
      <InvoiceCard
        invoice={baseInvoice}
        bestBidSlot={
          <div role="status" className="text-xs text-gray-600">
            Best bid: 48,500 USDC
          </div>
        }
      />
    );

    expect(screen.getByText(/best bid/i)).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations when optional fields are omitted", async () => {
    const minimalInvoice = toPublicInvoice({
      id: "INV-2026-002",
      amount: "12500",
      currency: "XLM",
      due_date: 0,
      status: "Pending",
      description: "",
      category: "",
    });

    const { container } = render(<InvoiceCard invoice={minimalInvoice} />);

    expect(screen.getByText(/due n\/a/i)).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
