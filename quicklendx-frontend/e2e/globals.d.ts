export {};

declare global {
  interface Window {
    __QLX_E2E_WALLET__?: { address: string; networkPassphrase: string };
  }
}
