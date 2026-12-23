import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletProvider } from "@/app/lib/wallet/WalletProvider";

const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

jest.mock("@/app/lib/api-client", () => ({
  createInvoice: jest.fn(),
}));

jest.mock("@/app/lib/env", () => ({
  env: { NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: true },
}));

import { createInvoice } from "@/app/lib/api-client";
import { env } from "@/app/lib/env";
import NewInvoiceForm from "@/app/business/invoices/new/_components/NewInvoiceForm";
import NewInvoicePage from "@/app/business/invoices/new/page";

const mockedCreateInvoice = createInvoice as jest.MockedFunction<
  typeof createInvoice
>;

const BUSINESS_ADDRESS =
  "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K";

function renderForm() {
  return render(
    <WalletProvider
      initialState="CONNECTED"
      initialAddress={BUSINESS_ADDRESS}
    >
      <NewInvoiceForm />
    </WalletProvider>
  );
}

describe("NewInvoiceForm", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("shows validation errors for empty required fields", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: /submit invoice/i }));

    expect(
      screen.getByText("Enter an amount greater than 0 (max 7 decimals).")
    ).toBeInTheDocument();
    expect(screen.getByText("Choose a due date.")).toBeInTheDocument();
    expect(document.getElementById("currency-error")).not.toBeNull();
    expect(mockedCreateInvoice).not.toHaveBeenCalled();
  });

  it("shows validation errors for oversized fields", async () => {
    const user = userEvent.setup();
    renderForm();

    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Currency"), {
      target: { value: "USD" },
    });
    fireEvent.change(screen.getByLabelText("Due date"), {
      target: { value: "2099-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "a".repeat(501) },
    });
    fireEvent.change(screen.getByLabelText("Customer name"), {
      target: { value: "b".repeat(201) },
    });
    fireEvent.change(screen.getByLabelText("Customer address"), {
      target: { value: "c".repeat(501) },
    });

    await user.click(screen.getByRole("button", { name: /submit invoice/i }));

    expect(document.getElementById("description-error")).toHaveTextContent(
      /at most 500/i
    );
    expect(document.getElementById("customer_name-error")).toHaveTextContent(
      /at most 200/i
    );
    expect(document.getElementById("customer_address-error")).toHaveTextContent(
      /at most 500/i
    );
    expect(mockedCreateInvoice).not.toHaveBeenCalled();
  });

  it("submits base-unit amounts to createInvoice for a valid form", async () => {
    const user = userEvent.setup();
    mockedCreateInvoice.mockResolvedValueOnce({});
    renderForm();

    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "12.5" },
    });
    fireEvent.change(screen.getByLabelText("Currency"), {
      target: { value: "USD" },
    });
    fireEvent.change(screen.getByLabelText("Due date"), {
      target: { value: "2099-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Freight invoice" },
    });
    fireEvent.change(screen.getByLabelText("Customer name"), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText("Customer address"), {
      target: {
        value:
          "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
      },
    });

    await user.click(screen.getByRole("button", { name: /submit invoice/i }));

    await waitFor(() => {
      expect(mockedCreateInvoice).toHaveBeenCalledTimes(1);
    });
    expect(mockedCreateInvoice).toHaveBeenCalledWith({
      business: BUSINESS_ADDRESS,
      amount: "125000000",
      currency: "USD",
      due_date: Math.floor(Date.parse("2099-01-01") / 1000),
      description: "Freight invoice",
      category: "Services",
      metadata: {
        customer_name: "Acme",
        customer_address:
          "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
      },
    });
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/business/invoices");
    });
  });
});

describe("NewInvoicePage route gate", () => {
  afterEach(() => {
    (
      env as { NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: boolean }
    ).NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE = true;
  });

  it("renders the form when the route flag is enabled", () => {
    (env as { NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: boolean }).NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE =
      true;

    render(
      <WalletProvider
        initialState="CONNECTED"
        initialAddress={BUSINESS_ADDRESS}
      >
        <NewInvoicePage />
      </WalletProvider>
    );

    expect(
      screen.getByRole("heading", { name: "New Invoice" })
    ).toBeInTheDocument();
  });

  it("calls notFound when the route flag is disabled", () => {
    (
      env as { NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE: boolean }
    ).NEXT_PUBLIC_ENABLE_NEW_INVOICE_ROUTE = false;
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<NewInvoicePage />)).toThrow("NEXT_NOT_FOUND");

    errorSpy.mockRestore();
  });
});
