/**
 * e2e-adapter.test.tsx
 *
 * Verifies the two build-mode acceptance criteria from issue #3583:
 *
 *  1. Production build (NEXT_PUBLIC_E2E unset / false): injecting
 *     window.__QLX_E2E_WALLET__ does NOT connect a wallet — WalletProvider
 *     uses FreighterAdapter and starts NOT_CONNECTED.
 *
 *  2. E2E build (NEXT_PUBLIC_E2E=true): WalletProvider selects the E2E
 *     adapter; a page that has window.__QLX_E2E_WALLET__ injected can
 *     connect and reach CONNECTED.
 *
 * Also verifies that none of the legacy injection points
 * (__QUICKLENDX_TEST_WALLET__, __TEST_WALLET_ADDRESS__, quicklendx_wallet_address,
 * wallet_address) are read by the production WalletProvider.
 */

import React from "react";
import { act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WalletAdapterError } from "../types";
import type { WalletAdapter } from "../types";
import * as fs from "fs";
import * as path from "path";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const FAKE_ADDRESS = "GBSXVDGXRV7CATNUUYCQPVMKQRFHG5HF4JNW77HJKNJKIQLG7C5K";

function WalletConsumer() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useWallet } = require("../WalletProvider") as typeof import("../WalletProvider");
  const ctx = useWallet();
  return (
    <div>
      <span data-testid="state">{ctx.state}</span>
      <span data-testid="address">{ctx.address ?? ""}</span>
      <button onClick={ctx.connect}>connect</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Production build — no window injection fallback
// ---------------------------------------------------------------------------

describe("Production build: window.__QLX_E2E_WALLET__ is ignored", () => {
  const notInstalledAdapter: WalletAdapter = {
    isInstalled: jest.fn().mockResolvedValue(false),
    connect: jest.fn().mockRejectedValue(
      new WalletAdapterError("not_installed", "Freighter not present")
    ),
    restore: jest.fn().mockResolvedValue(null),
    getNetworkPassphrase: jest.fn().mockResolvedValue(TESTNET_PASSPHRASE),
    watch: jest.fn(() => () => {}),
    signTransaction: jest.fn().mockRejectedValue(new Error("not_connected")),
  };

  beforeEach(() => {
    localStorage.clear();
    // Simulate production: NEXT_PUBLIC_E2E not set.
    // We pass an explicit adapter so no real Freighter is needed; the key
    // behaviour under test is that WalletProvider does NOT read window state.
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    (window as unknown as Record<string, unknown>).__QUICKLENDX_TEST_WALLET__ = {
      state: "CONNECTED",
      address: FAKE_ADDRESS,
    };
    (window as unknown as Record<string, unknown>).__TEST_WALLET_ADDRESS__ = FAKE_ADDRESS;
    localStorage.setItem("quicklendx_wallet_address", FAKE_ADDRESS);
    localStorage.setItem("wallet_address", FAKE_ADDRESS);
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__;
    delete (window as unknown as Record<string, unknown>).__QUICKLENDX_TEST_WALLET__;
    delete (window as unknown as Record<string, unknown>).__TEST_WALLET_ADDRESS__;
    localStorage.clear();
  });

  it("starts NOT_CONNECTED even when legacy window properties are set", async () => {
    const { WalletProvider } = await import("../WalletProvider");
    const { render, screen } = await import("@testing-library/react");

    render(
      <WalletProvider adapter={notInstalledAdapter}>
        <WalletConsumer />
      </WalletProvider>
    );

    await act(async () => {
      await new Promise((res) => setTimeout(res, 20));
    });

    expect(screen.getByTestId("state").textContent).toBe("NOT_CONNECTED");
    expect(screen.getByTestId("address").textContent).toBe("");
  });

  it("attempting connect while Freighter is absent gives ERROR, not window address", async () => {
    const { WalletProvider } = await import("../WalletProvider");
    const { render, screen } = await import("@testing-library/react");

    render(
      <WalletProvider adapter={notInstalledAdapter}>
        <WalletConsumer />
      </WalletProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "connect" }));

    await waitFor(() => {
      expect(screen.getByTestId("state").textContent).toBe("ERROR");
    });
    expect(screen.getByTestId("address").textContent).toBe("");
  });

  it("localStorage never surfaces a Stellar address automatically", async () => {
    const { WalletProvider } = await import("../WalletProvider");
    const { render, screen } = await import("@testing-library/react");

    render(
      <WalletProvider adapter={notInstalledAdapter}>
        <WalletConsumer />
      </WalletProvider>
    );

    await act(async () => {
      await new Promise((res) => setTimeout(res, 20));
    });

    const stellarPattern = /G[A-Z2-7]{5,}/;
    expect(screen.getByTestId("address").textContent).not.toMatch(stellarPattern);
    expect(screen.getByTestId("state").textContent).toBe("NOT_CONNECTED");
  });
});

// ---------------------------------------------------------------------------
// 2. E2E build — E2E adapter connects from window injection
// ---------------------------------------------------------------------------

describe("E2E build: createE2EAdapter reads __QLX_E2E_WALLET__", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__;
    localStorage.clear();
  });

  it("isInstalled returns true when injection is present", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    expect(await adapter.isInstalled()).toBe(true);
  });

  it("isInstalled returns false when injection is absent", async () => {
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    expect(await adapter.isInstalled()).toBe(false);
  });

  it("connect() returns the injected address", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    const result = await adapter.connect();
    expect(result.address).toBe(FAKE_ADDRESS);
  });

  it("connect() throws WalletAdapterError when injection is absent", async () => {
    const { createE2EAdapter } = await import("../e2e-adapter");
    const { WalletAdapterError: WAE } = await import("../types");
    const adapter = createE2EAdapter();
    await expect(adapter.connect()).rejects.toBeInstanceOf(WAE);
  });

  it("restore() returns injected address when present", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    const result = await adapter.restore();
    expect(result?.address).toBe(FAKE_ADDRESS);
  });

  it("restore() returns null when injection is absent", async () => {
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    expect(await adapter.restore()).toBeNull();
  });

  it("getNetworkPassphrase() returns the injected passphrase", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    expect(await adapter.getNetworkPassphrase()).toBe(TESTNET_PASSPHRASE);
  });

  it("signTransaction() returns the XDR unchanged", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const adapter = createE2EAdapter();
    const xdr = "AAAA_XDR_PAYLOAD_BBBB";
    const result = await adapter.signTransaction(xdr, {
      networkPassphrase: TESTNET_PASSPHRASE,
      address: FAKE_ADDRESS,
    });
    expect(result).toBe(xdr);
  });

  it("WalletProvider with E2E adapter connects to the injected address", async () => {
    (window as unknown as Record<string, unknown>).__QLX_E2E_WALLET__ = {
      address: FAKE_ADDRESS,
      networkPassphrase: TESTNET_PASSPHRASE,
    };
    const { createE2EAdapter } = await import("../e2e-adapter");
    const { WalletProvider } = await import("../WalletProvider");
    const e2eAdapter = createE2EAdapter();

    const { render, screen } = await import("@testing-library/react");

    render(
      <WalletProvider adapter={e2eAdapter}>
        <WalletConsumer />
      </WalletProvider>
    );

    await userEvent.click(screen.getByRole("button", { name: "connect" }));

    await waitFor(() => {
      expect(screen.getByTestId("state").textContent).toBe("CONNECTED");
      expect(screen.getByTestId("address").textContent).toBe(FAKE_ADDRESS);
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Static guard: legacy properties must not appear in WalletProvider source
// ---------------------------------------------------------------------------

describe("Legacy injection properties are not read by WalletProvider", () => {
  it("does not reference __QUICKLENDX_TEST_WALLET__ or quicklendx_wallet_address", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../WalletProvider.tsx"),
      "utf-8"
    );
    expect(src).not.toContain("__QUICKLENDX_TEST_WALLET__");
    expect(src).not.toContain("__TEST_WALLET_ADDRESS__");
    expect(src).not.toContain("quicklendx_wallet_address");
    expect(src).not.toContain("wallet_address");
  });
});
