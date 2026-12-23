/**
 * wallet.ts — Shared Playwright fixture for injecting a test wallet.
 *
 * Usage in specs:
 *
 *   import { test, expect } from "./fixtures/wallet";
 *
 *   test("...", async ({ page, injectWallet }) => {
 *     await injectWallet(page, "GABC...");
 *     await page.goto("/...");
 *   });
 *
 * Or use the `connectedPage` fixture for a page that already has a wallet:
 *
 *   test("...", async ({ connectedPage }) => {
 *     await connectedPage.goto("/...");
 *   });
 *
 * The fixture writes window.__QLX_E2E_WALLET__ before any page scripts run,
 * which the E2E adapter (selected when NEXT_PUBLIC_E2E=1) reads to simulate
 * a connected wallet without prompting Freighter.
 */
/* eslint-disable react-hooks/rules-of-hooks */

import { test as base, expect } from "@playwright/test";

export { expect };

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export type WalletFixtures = {
  /** Inject __QLX_E2E_WALLET__ into the given page before navigation. */
  injectWallet: (
    page: import("@playwright/test").Page,
    address: string,
    networkPassphrase?: string
  ) => Promise<void>;

  /**
   * A Page that already has an auto-connect wallet injected via addInitScript.
   * The address can be overridden via the `walletAddress` fixture.
   */
  connectedPage: import("@playwright/test").Page;

  /** Address used by connectedPage. Override in tests via test.use(). */
  walletAddress: string;
};

export const test = base.extend<WalletFixtures>({
  walletAddress: [
    "GBSXVD727UNXJZ7ZM4VCXBTK3UMPXR7O6LLXS7XVOECGDYH3XFNV7C5K",
    { option: true },
  ],

  injectWallet: async ({}, use) => {
    await use(
      async (
        page: import("@playwright/test").Page,
        address: string,
        networkPassphrase: string = TESTNET_PASSPHRASE
      ) => {
        await page.addInitScript(
          ({ addr, passphrase }: { addr: string; passphrase: string }) => {
            window.__QLX_E2E_WALLET__ = {
              address: addr,
              networkPassphrase: passphrase,
            };
          },
          { addr: address, passphrase: networkPassphrase }
        );
      }
    );
  },

  connectedPage: async ({ page, walletAddress, injectWallet }, use) => {
    await injectWallet(page, walletAddress);
    await use(page);
  },
});
