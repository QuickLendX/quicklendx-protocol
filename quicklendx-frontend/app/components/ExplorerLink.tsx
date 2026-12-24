"use client";

import React from "react";
import { truncateAddress } from "../lib/ids";
import { getNetworkConfig, type StellarNetwork } from "../lib/stellar/network";
import { CopyButton } from "./CopyButton";

export type ExplorerKind = "account" | "tx" | "contract";

export interface ExplorerLinkProps {
  /** Resource kind on Stellar Expert. */
  kind: ExplorerKind;
  /** Full address, transaction hash, or contract ID. */
  value: string;
  /** Optional custom link text; defaults to truncateAddress(value). */
  text?: string;
  /** Whether to render the adjacent copy button. Defaults to true. */
  showCopy?: boolean;
  /** Optional network override; defaults to getNetworkConfig().network. */
  network?: StellarNetwork;
  /** Optional extra classes on the outer wrapper. */
  className?: string;
}

const KIND_LABELS: Record<ExplorerKind, string> = {
  account: "account",
  tx: "transaction",
  contract: "contract",
};

/**
 * Builds the Stellar Expert explorer URL for the given resource kind and value.
 */
export function getExplorerUrl(
  kind: ExplorerKind,
  value: string,
  network: StellarNetwork = getNetworkConfig().network
): string {
  return `https://stellar.expert/explorer/${network}/${kind}/${value}`;
}

/**
 * ExplorerLink — reusable Stellar Expert block explorer link with middle
 * truncation, mono typography, external-link icon, keyboard focus ring, and
 * an adjacent copy-to-clipboard button.
 *
 * Spec: docs/ux/explorer-link.md
 */
export const ExplorerLink: React.FC<ExplorerLinkProps> = ({
  kind,
  value,
  text,
  showCopy = true,
  network,
  className = "",
}) => {
  const activeNetwork = network ?? getNetworkConfig().network;
  const href = getExplorerUrl(kind, value, activeNetwork);
  const displayText = text ?? truncateAddress(value);
  const kindLabel = KIND_LABELS[kind];
  const ariaLabel = `View ${kindLabel} ${value} on Stellar Expert (opens in new tab)`;

  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex items-center gap-1 font-mono text-[#2563EB] hover:underline focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] rounded"
      >
        <span>{displayText}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <path
            d="M7 3H3a1 1 0 00-1 1v9a1 1 0 001 1h9a1 1 0 001-1V9"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M10 2h4v4M14 2l-6 6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </a>
      {showCopy && (
        <CopyButton
          value={value}
          label={`Copy full ${kindLabel} to clipboard`}
        />
      )}
    </span>
  );
};

export default ExplorerLink;
