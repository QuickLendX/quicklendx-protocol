import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletConnect, type WalletConnectionState } from "../WalletConnect";
import {
  WalletContext,
  type WalletContextValue,
} from "../../lib/wallet/WalletProvider";
import { expectNoA11yViolations } from "../../../tests/a11y";

const SAMPLE_ADDRESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function renderWithWallet(
  value: Partial<WalletContextValue> & { state: WalletConnectionState }
) {
  const ctx: WalletContextValue = {
    address: undefined,
    connect: jest.fn(),
    disconnect: jest.fn(),
    ...value,
  };

  return render(
    <WalletContext.Provider value={ctx}>
      <WalletConnect expectedNetwork="testnet" />
    </WalletContext.Provider>
  );
}

describe("WalletConnect accessibility", () => {
  it("has no violations in NOT_CONNECTED state (modal closed and open)", async () => {
    const user = userEvent.setup();
    const { container } = renderWithWallet({ state: "NOT_CONNECTED" });

    await expectNoA11yViolations(container);

    await user.click(screen.getByRole("button", { name: /connect wallet/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no violations in CONNECTING (loading) state", async () => {
    const user = userEvent.setup();
    const { container } = renderWithWallet({ state: "CONNECTING" });

    await user.click(screen.getByRole("button", { name: /connect wallet/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no violations in ERROR state", async () => {
    const user = userEvent.setup();
    const { container } = renderWithWallet({ state: "ERROR" });

    await user.click(screen.getByRole("button", { name: /connect wallet/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no violations in CONNECTED state (menu closed and open)", async () => {
    const user = userEvent.setup();
    const { container } = renderWithWallet({
      state: "CONNECTED",
      address: SAMPLE_ADDRESS,
    });

    await expectNoA11yViolations(container);

    await user.click(
      screen.getByRole("button", {
        name: /wallet connected/i,
      })
    );
    expect(
      screen.getByRole("button", { name: /disconnect/i })
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no violations in WRONG_NETWORK state", async () => {
    const { container } = renderWithWallet({
      state: "WRONG_NETWORK",
      address: SAMPLE_ADDRESS,
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
