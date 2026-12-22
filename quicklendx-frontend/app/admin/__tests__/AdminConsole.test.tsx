import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConfirmAction } from "@/app/components/ConfirmAction";
import { AdminAuthProvider } from "../_lib/AdminAuthContext";
import { AdminShell } from "../_components/AdminShell";

jest.mock("next/navigation", () => ({
  usePathname: () => "/admin/health",
}));

describe("Admin console token gate and ConfirmAction", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("holds token in memory only and never writes to storage", () => {
    render(
      <AdminAuthProvider>
        <AdminShell>
          <div>Protected content</div>
        </AdminShell>
      </AdminAuthProvider>
    );

    expect(screen.queryByText("Protected content")).not.toBeInTheDocument();

    const input = screen.getByLabelText("Admin bearer token");
    fireEvent.change(input, { target: { value: "qlx_admin_ephemeral_token" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock console" }));

    expect(screen.getByText("Protected content")).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Lock console" }));
    expect(screen.queryByText("Protected content")).not.toBeInTheDocument();
  });

  it("requires exact typed confirmation phrase before calling onConfirm", async () => {
    const onConfirm = jest.fn().mockResolvedValue(undefined);
    render(
      <ConfirmAction
        triggerLabel="Trigger backfill"
        title="Trigger bounded backfill"
        description="Replay missing events."
        confirmPhrase="TRIGGER BACKFILL"
        onConfirm={onConfirm}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger backfill" }));
    const confirmBtn = screen.getByRole("button", { name: "Confirm" });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByPlaceholderText("TRIGGER BACKFILL");
    fireEvent.change(input, { target: { value: "WRONG" } });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "TRIGGER BACKFILL" } });
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });
});
