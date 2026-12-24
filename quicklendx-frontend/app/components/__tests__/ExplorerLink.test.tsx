import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExplorerLink, getExplorerUrl } from "../ExplorerLink";
import { truncateAddress } from "../../lib/ids";

jest.mock("../../lib/stellar/network", () => ({
  getNetworkConfig: jest.fn(() => ({
    network: "testnet",
    passphrase: "Test SDF Network ; September 2015",
  })),
}));

import { getNetworkConfig } from "../../lib/stellar/network";

const mockGetNetworkConfig = getNetworkConfig as jest.MockedFunction<
  typeof getNetworkConfig
>;

const ACCOUNT = "GBBXKXYX4J3K4G6W7X8Y9Z0A1B2C3D4E5F6G7H8I9J0K1L2M3N4OR4KZ";
const TX_HASH =
  "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
const CONTRACT = "CDA2HTKRANXYZ7HK4VG6G5IK67YM7DK44KDRTQ4C6NQIQLFKTPBBCGXK";

describe("ExplorerLink", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetNetworkConfig.mockReturnValue({
      network: "testnet",
      passphrase: "Test SDF Network ; September 2015",
      horizonUrl: "https://horizon-testnet.stellar.org",
      sorobanRpcUrl: "https://soroban-testnet.stellar.org",
    } as ReturnType<typeof getNetworkConfig>);
  });

  it("builds testnet URLs for account, tx, and contract", () => {
    expect(getExplorerUrl("account", ACCOUNT)).toBe(
      `https://stellar.expert/explorer/testnet/account/${ACCOUNT}`
    );
    expect(getExplorerUrl("tx", TX_HASH)).toBe(
      `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`
    );
    expect(getExplorerUrl("contract", CONTRACT)).toBe(
      `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`
    );
  });

  it("follows getNetworkConfig().network for public mainnet", () => {
    mockGetNetworkConfig.mockReturnValue({
      network: "public",
      passphrase: "Public Global Stellar Network ; September 2015",
      horizonUrl: "https://horizon.stellar.org",
      sorobanRpcUrl: "https://mainnet.sorobanrpc.com",
    } as ReturnType<typeof getNetworkConfig>);

    render(<ExplorerLink kind="account" value={ACCOUNT} />);

    const link = screen.getByRole("link", {
      name: new RegExp(`View account ${ACCOUNT} on Stellar Expert`),
    });
    expect(link).toHaveAttribute(
      "href",
      `https://stellar.expert/explorer/public/account/${ACCOUNT}`
    );
  });

  it("renders truncated value in mono font with target=_blank and rel=noopener noreferrer", () => {
    render(<ExplorerLink kind="tx" value={TX_HASH} />);

    const link = screen.getByRole("link", {
      name: `View transaction ${TX_HASH} on Stellar Expert (opens in new tab)`,
    });
    expect(link).toHaveTextContent(truncateAddress(TX_HASH));
    expect(link).toHaveAttribute(
      "href",
      `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveClass("font-mono");
  });

  it("supports custom visible link text override", () => {
    render(
      <ExplorerLink kind="contract" value={CONTRACT} text="QuickLendX Contract" />
    );

    const link = screen.getByRole("link", {
      name: `View contract ${CONTRACT} on Stellar Expert (opens in new tab)`,
    });
    expect(link).toHaveTextContent("QuickLendX Contract");
  });

  it("copies the full value to clipboard and shows Copied feedback", async () => {
    const user = userEvent.setup();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<ExplorerLink kind="account" value={ACCOUNT} />);

    const copyBtn = screen.getByRole("button", {
      name: "Copy full account to clipboard",
    });
    await user.click(copyBtn);

    expect(writeText).toHaveBeenCalledWith(ACCOUNT);
    await waitFor(() => {
      expect(screen.getByText("Copied")).toBeInTheDocument();
    });
  });

  it("allows hiding the copy button with showCopy=false", () => {
    render(<ExplorerLink kind="account" value={ACCOUNT} showCopy={false} />);

    expect(
      screen.queryByRole("button", { name: /copy/i })
    ).not.toBeInTheDocument();
  });
});
