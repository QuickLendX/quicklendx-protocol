import React from "react";
import { render, screen } from "@testing-library/react";
import { AppHeader } from "../AppHeader";
import { WalletProvider } from "../../lib/wallet/WalletProvider";
import { expectNoA11yViolations } from "../../../tests/a11y";

const SAMPLE_ADDRESS =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

describe("AppHeader", () => {
  it("has no accessibility violations when wallet is disconnected", async () => {
    const { container } = render(
      <WalletProvider initialState="NOT_CONNECTED">
        <AppHeader />
      </WalletProvider>
    );

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /quicklendx/i })
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations when wallet is connected", async () => {
    const { container } = render(
      <WalletProvider initialState="CONNECTED" initialAddress={SAMPLE_ADDRESS}>
        <AppHeader />
      </WalletProvider>
    );

    expect(
      screen.getByRole("button", { name: /wallet connected/i })
    ).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("has no accessibility violations on wrong network", async () => {
    const { container } = render(
      <WalletProvider
        initialState="WRONG_NETWORK"
        initialAddress={SAMPLE_ADDRESS}
      >
        <AppHeader />
      </WalletProvider>
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
