/**
 * e2e-adapter.ts — WalletAdapter for Playwright E2E tests.
 *
 * Selected by WalletProvider only when NEXT_PUBLIC_E2E=1.
 * Reads window.__QLX_E2E_WALLET__ = { address, networkPassphrase }, which
 * Playwright specs inject via page.addInitScript() through the shared
 * e2e/fixtures/wallet.ts fixture.
 *
 * Production builds never include this adapter in the active code path.
 */

import type { WalletAdapter } from "./types";
import { WalletAdapterError } from "./types";

declare global {
  interface Window {
    __QLX_E2E_WALLET__?: { address: string; networkPassphrase: string };
  }
}

function readInjection(): { address: string; networkPassphrase: string } | null {
  if (typeof window === "undefined") return null;
  const val = window.__QLX_E2E_WALLET__;
  if (val && typeof val.address === "string" && typeof val.networkPassphrase === "string") {
    return val;
  }
  return null;
}

export function createE2EAdapter(): WalletAdapter {
  const watchCallbacks = new Set<
    (event: { address: string; networkPassphrase: string }) => void
  >();

  return {
    async isInstalled(): Promise<boolean> {
      return readInjection() !== null;
    },

    async connect(): Promise<{ address: string }> {
      const injection = readInjection();
      if (!injection) {
        throw new WalletAdapterError(
          "not_installed",
          "No __QLX_E2E_WALLET__ injection found."
        );
      }
      return { address: injection.address };
    },

    async restore(): Promise<{ address: string } | null> {
      const injection = readInjection();
      return injection ? { address: injection.address } : null;
    },

    async getNetworkPassphrase(): Promise<string> {
      const injection = readInjection();
      if (!injection) {
        throw new WalletAdapterError(
          "unknown",
          "No __QLX_E2E_WALLET__ injection found."
        );
      }
      return injection.networkPassphrase;
    },

    watch(
      cb: (event: { address: string; networkPassphrase: string }) => void
    ): () => void {
      watchCallbacks.add(cb);
      // Immediately emit current state so watchers are primed.
      const injection = readInjection();
      if (injection) {
        // Defer so callers have time to register before the first event.
        Promise.resolve().then(() => cb(injection));
      }
      return () => {
        watchCallbacks.delete(cb);
      };
    },

    async signTransaction(
      xdr: string,
      _opts: { networkPassphrase: string; address: string }  // eslint-disable-line @typescript-eslint/no-unused-vars
    ): Promise<string> {
      const injection = readInjection();
      if (!injection) {
        throw new WalletAdapterError("not_installed", "E2E wallet not injected.");
      }
      // Return the XDR unchanged — E2E tests do not submit real transactions.
      return xdr;
    },
  };
}
