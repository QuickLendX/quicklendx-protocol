/**
 * Contract error catalogue for the transaction relay (issue #3433).
 *
 * The numeric codes and short symbols mirror `quicklendx-contracts/src/errors.rs`
 * (`#[contracterror] enum QuickLendXError`). Simulate/submit failures returned by
 * the Soroban RPC carry the contract error code (for example
 * `Error(Contract, #1401)`); this table maps that code to the canonical variant
 * name so API consumers see `InvalidStatus` instead of an opaque number.
 */

export interface ContractErrorInfo {
  /** Numeric contract error code as declared in errors.rs. */
  code: number;
  /** Canonical Rust variant name, e.g. `InvalidStatus`. */
  name: string;
  /** Short contract symbol, e.g. `INV_ST`. */
  symbol: string;
}

const CONTRACT_ERRORS: ContractErrorInfo[] = [
  { code: 1000, name: "InvoiceNotFound", symbol: "INV_NF" },
  { code: 1001, name: "InvoiceNotAvailableForFunding", symbol: "INV_NAF" },
  { code: 1002, name: "InvoiceAlreadyFunded", symbol: "INV_AF" },
  { code: 1003, name: "InvoiceAmountInvalid", symbol: "INV_AI" },
  { code: 1004, name: "InvoiceDueDateInvalid", symbol: "INV_DI" },
  { code: 1005, name: "InvoiceNotFunded", symbol: "INV_NFD" },
  { code: 1006, name: "InvoiceAlreadyDefaulted", symbol: "INV_AD" },
  { code: 1007, name: "InvoiceFrozen", symbol: "INV_FRZ" },
  { code: 1008, name: "InvalidFreezeReason", symbol: "FRZ_RSN" },
  { code: 1009, name: "InvoiceLockExpired", symbol: "LK_EXP" },
  { code: 1010, name: "NotArbiter", symbol: "NOT_ARB" },
  { code: 1100, name: "Unauthorized", symbol: "UNAUTH" },
  { code: 1101, name: "NotBusinessOwner", symbol: "NOT_OWN" },
  { code: 1102, name: "NotInvestor", symbol: "NOT_INV" },
  { code: 1103, name: "NotAdmin", symbol: "NOT_ADM" },
  { code: 1104, name: "SelfCallNotAllowed", symbol: "SELF_NA" },
  { code: 1200, name: "InvalidAmount", symbol: "INV_AMT" },
  { code: 1201, name: "InvalidAddress", symbol: "INV_ADR" },
  { code: 1202, name: "InvalidCurrency", symbol: "INV_CR" },
  { code: 1203, name: "InvalidTimestamp", symbol: "INV_TM" },
  { code: 1204, name: "InvalidDescription", symbol: "INV_DS" },
  { code: 1205, name: "SelfTransfer", symbol: "SLF_XFR" },
  { code: 1206, name: "InvalidCursor", symbol: "INV_CUR" },
  { code: 1300, name: "StorageError", symbol: "STORE" },
  { code: 1301, name: "StorageKeyNotFound", symbol: "KEY_NF" },
  { code: 1400, name: "InsufficientFunds", symbol: "INSUF" },
  { code: 1401, name: "InvalidStatus", symbol: "INV_ST" },
  { code: 1402, name: "OperationNotAllowed", symbol: "OP_NA" },
  { code: 1403, name: "PaymentTooLow", symbol: "PAY_LOW" },
  { code: 1404, name: "PlatformAccountNotConfigured", symbol: "PLT_NC" },
  { code: 1405, name: "InvalidCoveragePercentage", symbol: "INS_CV" },
  { code: 1406, name: "MaxBidsPerInvoiceExceeded", symbol: "MAX_BIDS" },
  { code: 1407, name: "MaxActiveBidsPerInvestorExceeded", symbol: "MAX_ACT" },
  { code: 1408, name: "MaxInvoicesPerBusinessExceeded", symbol: "MAX_INV" },
  { code: 1409, name: "InvalidBidTtl", symbol: "INV_TTL" },
  { code: 1410, name: "InsuranceClaimWindowClosed", symbol: "INS_WIN" },
  { code: 1500, name: "InvalidRating", symbol: "INV_RT" },
  { code: 1501, name: "NotFunded", symbol: "NOT_FD" },
  { code: 1502, name: "AlreadyRated", symbol: "ALR_RT" },
  { code: 1503, name: "NotRater", symbol: "NOT_RT" },
  { code: 1504, name: "InvalidRatingOverrideReason", symbol: "RT_OV_RSN" },
  { code: 1600, name: "BusinessNotVerified", symbol: "BUS_NV" },
  { code: 1601, name: "KYCAlreadyPending", symbol: "KYC_PD" },
  { code: 1602, name: "KYCAlreadyVerified", symbol: "KYC_VF" },
  { code: 1603, name: "KYCNotFound", symbol: "KYC_NF" },
  { code: 1604, name: "InvalidKYCStatus", symbol: "KYC_IS" },
  { code: 1605, name: "InvestorNotVerified", symbol: "INV_NV" },
  { code: 1610, name: "InvestorFrozen", symbol: "INV_FRZ" },
  { code: 1660, name: "BusinessDeleted", symbol: "BUS_DEL" },
  { code: 1700, name: "AuditLogNotFound", symbol: "AUD_NF" },
  { code: 1701, name: "AuditIntegrityError", symbol: "AUD_IE" },
  { code: 1702, name: "AuditQueryError", symbol: "AUD_QE" },
  { code: 1800, name: "InvalidTag", symbol: "INV_TAG" },
  { code: 1801, name: "TagLimitExceeded", symbol: "TAG_LIM" },
  { code: 1850, name: "InvalidFeeConfiguration", symbol: "FEE_CFG" },
  { code: 1851, name: "TreasuryNotConfigured", symbol: "TRS_NC" },
  { code: 1852, name: "InvalidFeeBasisPoints", symbol: "FEE_BPS" },
  { code: 1853, name: "RotationAlreadyPending", symbol: "ROT_PND" },
  { code: 1854, name: "RotationNotFound", symbol: "ROT_NF" },
  { code: 1855, name: "RotationExpired", symbol: "ROT_EXP" },
  { code: 1856, name: "ArithmeticOverflow", symbol: "ARITH_OF" },
  { code: 1857, name: "RotationTimelockNotElapsed", symbol: "ROT_TLK" },
  { code: 1858, name: "NoPendingTreasuryRotation", symbol: "ROT_NOPND" },
  { code: 1900, name: "DisputeNotFound", symbol: "DSP_NF" },
  { code: 1901, name: "DisputeAlreadyExists", symbol: "DSP_EX" },
  { code: 1902, name: "DisputeNotAuthorized", symbol: "DSP_NA" },
  { code: 1903, name: "DisputeAlreadyResolved", symbol: "DSP_RS" },
  { code: 1904, name: "DisputeNotUnderReview", symbol: "DSP_UR" },
  { code: 1905, name: "InvalidDisputeReason", symbol: "DSP_RN" },
  { code: 1906, name: "InvalidDisputeEvidence", symbol: "DSP_EV" },
  { code: 1907, name: "DisputeActive", symbol: "DSP_ACT" },
  { code: 1908, name: "DisputeResolutionBlocksSettlement", symbol: "DSP_RBLK" },
  { code: 2000, name: "NotificationNotFound", symbol: "NOT_NF" },
  { code: 2001, name: "NotificationBlocked", symbol: "NOT_BL" },
  { code: 2002, name: "NotificationDuplicate", symbol: "NOT_DUP" },
  { code: 2100, name: "ContractPaused", symbol: "PAUSED" },
  { code: 2101, name: "EmergencyWithdrawNotFound", symbol: "EMG_NF" },
  { code: 2102, name: "EmergencyWithdrawTimelockNotElapsed", symbol: "EMG_TLK" },
  { code: 2103, name: "EmergencyWithdrawExpired", symbol: "EMG_EXP" },
  { code: 2104, name: "EmergencyWithdrawCancelled", symbol: "EMG_CNL" },
  { code: 2105, name: "EmergencyWithdrawAlreadyExists", symbol: "EMG_EX" },
  { code: 2106, name: "EmergencyWithdrawInsufficientBalance", symbol: "EMG_BAL" },
  { code: 2200, name: "TokenTransferFailed", symbol: "TKN_FAIL" },
  { code: 2201, name: "MaintenanceModeActive", symbol: "MAINT" },
  { code: 2202, name: "DuplicateDefaultTransition", symbol: "DEF_DUP" },
  { code: 2203, name: "BackfillInProgress", symbol: "BKF_IP" },
  { code: 2204, name: "DuplicateBid", symbol: "DUP_BID" },
  { code: 2205, name: "InvalidLedgerSequence", symbol: "INV_LS" },
  { code: 2206, name: "InsuranceNotActive", symbol: "INS_NACT" },
  { code: 2207, name: "ActiveDisputeExists", symbol: "DSP_ACT" },
  { code: 2208, name: "StaleInvestmentSnapshot", symbol: "STL_INV" },
  { code: 2209, name: "DuplicateNonce", symbol: "DUP_NONCE" },
  { code: 2210, name: "InsufficientKYCTier", symbol: "TIER_LOW" },
  { code: 2211, name: "PendingGovernanceProposal", symbol: "GOV_PROP" },
  { code: 2212, name: "UnstableCursor", symbol: "UNSTABLE" },
  { code: 2213, name: "SettlementCurrencyNotAllowed", symbol: "SETL_CR" },
  { code: 2214, name: "UpgradePending", symbol: "UPG_PEND" },
  { code: 2215, name: "PerInvestorPositionCapExceeded", symbol: "POS_CAP" },
  { code: 2216, name: "BidBelowTierMinimum", symbol: "TIER_BID" },
  { code: 2217, name: "InvalidTransactionHash", symbol: "TX_HASH" },
  { code: 2218, name: "BatchSizeExceeded", symbol: "BATCH_SZ" },
  { code: 2219, name: "BidStale", symbol: "BID_STL" },
  { code: 2220, name: "MutationLimitExceeded", symbol: "MUT_LIM" },
  { code: 2221, name: "InputTooLarge", symbol: "IN_TOO_L" },
  { code: 2222, name: "UpgradeTimelockNotElapsed", symbol: "UPG_TLK" },
  { code: 2223, name: "InvalidDisputeQuorum", symbol: "DSP_QRM" },
  { code: 2224, name: "DuplicateArbiterVote", symbol: "DSP_VOTE" },
];

const BY_CODE = new Map<number, ContractErrorInfo>();
const BY_SYMBOL = new Map<string, ContractErrorInfo>();
for (const entry of CONTRACT_ERRORS) {
  BY_CODE.set(entry.code, entry);
  BY_SYMBOL.set(entry.symbol.toUpperCase(), entry);
}

/** Look up a contract error by numeric code. */
export function contractErrorByCode(code: number): ContractErrorInfo | null {
  return BY_CODE.get(code) ?? null;
}

/** Look up a contract error by its short symbol (e.g. `INV_ST`). */
export function contractErrorBySymbol(symbol: string): ContractErrorInfo | null {
  return BY_SYMBOL.get(symbol.trim().toUpperCase()) ?? null;
}

/** Read-only snapshot of the catalogue — used by docs/tests. */
export function listContractErrors(): ContractErrorInfo[] {
  return CONTRACT_ERRORS.slice();
}

/**
 * Extract a contract error from a simulation/submit failure payload.
 *
 * Recognized shapes (all defensive — the RPC may return strings, nested
 * objects, or XDR-flavoured diagnostic text):
 *   - explicit `contract_error_code` / `contractErrorCode` numbers
 *   - diagnostic strings such as `Error(Contract, #1401)` or `host fn failed: #1901`
 *   - short symbols such as `INV_ST` (matched only against known symbols)
 */
export function extractContractError(payload: unknown): ContractErrorInfo | null {
  if (payload === null || payload === undefined) return null;

  const direct = readDirectCode(payload);
  if (direct) return direct;

  const text = flattenToText(payload);
  return scanText(text);
}

function readDirectCode(payload: unknown): ContractErrorInfo | null {
  if (typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  for (const key of ["contract_error_code", "contractErrorCode", "code"]) {
    const value = record[key];
    if (typeof value === "number" && Number.isInteger(value)) {
      const found = contractErrorByCode(value);
      if (found) return found;
    }
  }
  const nested = record.contract_error ?? record.error ?? record.diagnostics;
  if (nested !== undefined && nested !== record) {
    const found = extractContractError(nested);
    if (found) return found;
  }
  return null;
}

function flattenToText(value: unknown): string {
  const parts: string[] = [];
  const visit = (node: unknown): void => {
    if (node === null || node === undefined) return;
    if (typeof node === "string") {
      parts.push(node);
      return;
    }
    if (typeof node === "number" || typeof node === "boolean") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node === "object") {
      for (const child of Object.values(node as Record<string, unknown>)) visit(child);
    }
  };
  visit(value);
  return parts.join(" ");
}

function scanText(text: string): ContractErrorInfo | null {
  const codeMatches = text.matchAll(/#(\d{3,4})/g);
  for (const match of codeMatches) {
    const found = contractErrorByCode(Number(match[1]));
    if (found) return found;
  }
  const symbolMatches = text.matchAll(/\b([A-Z][A-Z0-9_]{2,9})\b/g);
  for (const match of symbolMatches) {
    const found = contractErrorBySymbol(match[1]);
    if (found) return found;
  }
  return null;
}
