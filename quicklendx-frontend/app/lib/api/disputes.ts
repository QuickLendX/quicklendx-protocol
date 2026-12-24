/**
 * Disputes data access for the disputes center.
 *
 * There is no "list all of my disputes" endpoint: disputes are looked up per
 * invoice. This module fans out over every invoice the connected wallet is
 * associated with:
 *
 * - invoices where the wallet is the business (`listInvoices({ business })`)
 * - invoices in the investor's portfolio (`listPortfolio({ investor })`,
 *   hydrated with `getInvoice` when the invoice was not already loaded)
 *
 * Each invoice then calls `listInvoiceDisputes`. Fan-out is bounded by a
 * concurrency cap, honours an AbortSignal, and results are held in a
 * read-through cache so navigating between the list and detail views does not
 * repeat the fan-out.
 */

import {
  ReadThroughCache,
  InMemoryCacheStore,
} from "@/app/lib/cache/read-through-cache";
import {
  getInvoice,
  isNotFoundError,
  listInvoiceDisputes,
  listInvoices,
  listPortfolio,
  type Dispute,
  type Invoice,
} from "./endpoints";
import type { FreshnessMetadata } from "@/app/invest/_lib/view-model";
import type { DisputeWithInvoice } from "@/app/disputes/_lib/view-model";

export const DEFAULT_CONCURRENCY = 4;
export const DEFAULT_MAX_PAGES = 10;
export const DISPUTES_CACHE_TTL_MS = 30_000;
const PAGE_LIMIT = 100;

export interface DisputeFanOutOptions {
  signal?: AbortSignal;
  /** Maximum number of in-flight requests. Clamped to >= 1. */
  concurrency?: number;
  /** Safety cap on paginated list requests per source. */
  maxPages?: number;
}

export interface UserDisputesResult {
  /** Disputes on invoices the wallet is a party to, with the invoice context. */
  items: DisputeWithInvoice[];
  /** Invoice ids from the investor's portfolio; needed for role detection. */
  portfolioInvoiceIds: string[];
  freshness?: FreshnessMetadata;
  fetchedAt: number;
}

export interface UserDisputesSnapshot extends UserDisputesResult {
  /** True when the read-through cache could not vouch for freshness. */
  isStale: boolean;
  /** Unix ms at which the snapshot was fetched. */
  cachedAt?: number;
}

export type DisputeDetailResult =
  | { status: "ok"; item: DisputeWithInvoice; rolePortfolioInvoiceIds: string[] }
  | { status: "forbidden" }
  | { status: "not_found" };

/** Shared read-through cache for the disputes fan-out. */
export const disputesCache = new ReadThroughCache(new InMemoryCacheStore(), {
  default_ttl_ms: DISPUTES_CACHE_TTL_MS,
  // Financial / dispute state must never be served silently stale.
  serve_stale: false,
});

export function disputesCacheKey(wallet: string): string {
  return `disputes:${wallet.trim()}:list`;
}

/** Clears cached dispute snapshots (used after mutations and by tests). */
export async function clearDisputesCache(): Promise<void> {
  await disputesCache.flush();
}

// ---------------------------------------------------------------------------
// Abort + concurrency primitives
// ---------------------------------------------------------------------------

export function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: string }).name;
  const code = (error as { code?: string }).code;
  return name === "AbortError" || name === "CanceledError" || code === "ERR_CANCELED";
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

/**
 * Runs `mapper` over `items` with at most `concurrency` in-flight calls.
 * Results keep their input order, and the operation rejects with an
 * AbortError as soon as `signal` aborts.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const limit = Math.max(
    1,
    Math.floor(Number.isFinite(concurrency) ? concurrency : 1)
  );
  throwIfAborted(signal);
  if (items.length === 0) return [];

  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let stopped = false;

  const worker = async () => {
    while (!stopped) {
      throwIfAborted(signal);
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        const value = await withAbort(
          Promise.resolve().then(() => mapper(items[index], index)),
          signal
        );
        throwIfAborted(signal);
        results[index] = value;
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };

  const workerCount = Math.min(limit, items.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i++) workers.push(worker());
  try {
    await Promise.all(workers);
    throwIfAborted(signal);
  } catch (error) {
    // Signal any remaining workers to stop before surfacing the failure.
    stopped = true;
    throw error;
  }
  return results;
}

// ---------------------------------------------------------------------------
// Pagination helpers
// ---------------------------------------------------------------------------

interface PageLike<T> {
  data: T[];
  next_cursor?: string | null;
  has_more?: boolean;
  freshness?: FreshnessMetadata;
}

async function collectPages<T>(
  fetchPage: (
    cursor: string | undefined
  ) => Promise<PageLike<T>>,
  maxPages: number,
  signal?: AbortSignal
): Promise<{ data: T[]; freshness?: FreshnessMetadata }> {
  const data: T[] = [];
  let freshness: FreshnessMetadata | undefined;
  let cursor: string | undefined;
  const cap = Math.max(1, Math.floor(maxPages || 1));

  for (let page = 0; page < cap; page++) {
    throwIfAborted(signal);
    const response = await withAbort(fetchPage(cursor), signal);
    throwIfAborted(signal);
    if (Array.isArray(response?.data)) {
      for (const item of response.data) data.push(item);
      if (response.data.length === 0) break;
    } else {
      break;
    }
    if (response.freshness && !freshness) {
      freshness = response.freshness;
    }
    const nextCursor = response.next_cursor ?? undefined;
    const hasMore =
      response.has_more === undefined
        ? Boolean(nextCursor)
        : Boolean(response.has_more);
    if (!hasMore || !nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  return { data, freshness };
}

function placeholderInvoice(id: string): Invoice {
  return {
    id,
    business: "",
    investor: "",
    amount: "",
    currency: "",
    due_date: 0,
    status: "Pending",
    description: "",
    category: "",
    tags: [],
    created_at: 0,
    updated_at: 0,
  };
}

function mergeFreshness(
  a?: FreshnessMetadata,
  b?: FreshnessMetadata
): FreshnessMetadata | undefined {
  const left = a as unknown as Record<string, unknown> | undefined;
  const right = b as unknown as Record<string, unknown> | undefined;
  const leftLag = Number(left?.indexLagSeconds ?? NaN);
  const rightLag = Number(right?.indexLagSeconds ?? NaN);
  if (!a) return b;
  if (!b) return a;
  // Prefer the more conservative (larger) index lag.
  return leftLag >= rightLag ? a : b;
}

// ---------------------------------------------------------------------------
// Fan-out
// ---------------------------------------------------------------------------

async function fetchUserDisputesUncached(
  wallet: string,
  options: DisputeFanOutOptions
): Promise<UserDisputesResult> {
  const address = wallet.trim();
  const signal = options.signal;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  throwIfAborted(signal);

  // Load the user's business invoices and investor portfolio concurrently.
  const [business, portfolio] = await Promise.all([
    collectPages(
      (cursor) =>
        listInvoices(
          { business: address, limit: PAGE_LIMIT, cursor },
          { signal }
        ),
      maxPages,
      signal
    ),
    collectPages(
      (cursor) =>
        listPortfolio(
          { investor: address, limit: PAGE_LIMIT, cursor },
          { signal }
        ),
      maxPages,
      signal
    ),
  ]);
  throwIfAborted(signal);

  const invoicesById = new Map<string, Invoice>();
  for (const invoice of business.data) {
    invoicesById.set(invoice.id, invoice);
  }

  const portfolioInvoiceIds = Array.from(
    new Set(
      portfolio.data
        .map((entry) => entry.invoice_id)
        .filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
    )
  );

  // Hydrate portfolio invoices that are not already in the business list.
  // A failure to hydrate a single invoice must not hide its disputes; the
  // list still renders with the invoice id and a neutral placeholder summary.
  const missingPortfolioIds = portfolioInvoiceIds.filter(
    (id) => !invoicesById.has(id)
  );
  const hydrated = await mapWithConcurrency(
    missingPortfolioIds,
    concurrency,
    async (id) => {
      try {
        const invoice = await getInvoice(id, { signal });
        return invoice;
      } catch (error) {
        if (isAbortError(error)) throw error;
        return null;
      }
    },
    signal
  );
  for (let i = 0; i < missingPortfolioIds.length; i++) {
    const invoice = hydrated[i];
    const id = missingPortfolioIds[i];
    invoicesById.set(id, invoice ?? placeholderInvoice(id));
  }

  // Fetch disputes for every invoice id in parallel, bounded by the cap.
  const invoiceIds = Array.from(invoicesById.keys());
  const disputePages = await mapWithConcurrency(
    invoiceIds,
    concurrency,
    async (invoiceId) => {
      try {
        const response = await listInvoiceDisputes(invoiceId, { signal });
        return response.data ?? [];
      } catch (error) {
        if (isAbortError(error)) throw error;
        // An invoice with no disputes record can 404; treat it as no disputes.
        if (isNotFoundError(error)) return [];
        throw error;
      }
    },
    signal
  );
  throwIfAborted(signal);

  const items: DisputeWithInvoice[] = [];
  for (let i = 0; i < invoiceIds.length; i++) {
    const invoice = invoicesById.get(invoiceIds[i]) as Invoice;
    for (const dispute of disputePages[i]) {
      items.push({ dispute, invoice });
    }
  }

  const freshness = mergeFreshness(business.freshness, portfolio.freshness);
  return {
    items,
    portfolioInvoiceIds,
    freshness,
    fetchedAt: Date.now(),
  };
}

/**
 * Returns all disputes on invoices where `wallet` is the business or investor.
 * Uses the shared read-through cache keyed by wallet.
 */
export async function fetchDisputesForWallet(
  wallet: string | null | undefined,
  options: DisputeFanOutOptions = {}
): Promise<UserDisputesSnapshot> {
  const address = (wallet ?? "").trim();
  if (!address) {
    return {
      items: [],
      portfolioInvoiceIds: [],
      fetchedAt: Date.now(),
      isStale: false,
    };
  }

  throwIfAborted(options.signal);
  const key = disputesCacheKey(address);
  const result = await disputesCache.get<UserDisputesResult>(
    key,
    () => fetchUserDisputesUncached(address, options),
    DISPUTES_CACHE_TTL_MS
  );
  throwIfAborted(options.signal);

  return {
    ...(result.value as UserDisputesResult),
    isStale: Boolean(result.is_stale),
    cachedAt: result.cached_at,
  };
}

/**
 * Resolves a single dispute for the detail page.
 *
 * - `ok` when the dispute is on one of the wallet's invoices.
 * - `not_found` when no such dispute exists.
 * - `forbidden` when the dispute exists on an invoice the wallet is not a
 *   party to. The caller must show an access message and no dispute data.
 */
export async function fetchDisputeDetailForWallet(
  wallet: string | null | undefined,
  disputeId: string,
  options: DisputeFanOutOptions = {}
): Promise<DisputeDetailResult> {
  const address = (wallet ?? "").trim();
  const id = (disputeId ?? "").trim();
  throwIfAborted(options.signal);

  if (!address || !id) return { status: "not_found" };

  const snapshot = await fetchDisputesForWallet(address, options);
  throwIfAborted(options.signal);

  const owned = snapshot.items.find(({ dispute }) => dispute.id === id);
  if (owned) {
    return {
      status: "ok",
      item: owned,
      rolePortfolioInvoiceIds: snapshot.portfolioInvoiceIds,
    };
  }

  // Not on the wallet's invoices. Determine whether the dispute exists at all
  // without leaking it: contract dispute ids are keyed by invoice id, so probe
  // the disputes list for that invoice. If something exists there, the wallet
  // is not a party and gets the access message instead of a 404.
  try {
    const probe = await listInvoiceDisputes(id, { signal: options.signal });
    throwIfAborted(options.signal);
    if (probe.data && probe.data.length > 0) {
      return { status: "forbidden" };
    }
  } catch (error) {
    if (isAbortError(error)) throw error;
    const status = (error as { status?: number; response?: { status?: number } })
      ?.status ?? (error as { response?: { status?: number } })?.response?.status;
    if (status === 403) {
      return { status: "forbidden" };
    }
    // 404 or malformed means no dispute with this id.
  }

  return { status: "not_found" };
}
