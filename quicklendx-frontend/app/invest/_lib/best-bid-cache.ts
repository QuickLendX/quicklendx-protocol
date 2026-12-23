import {
  bidKeyPrefix,
  InMemoryCacheStore,
  ReadThroughCache,
  type CacheGetResult,
} from "../../lib/cache/read-through-cache";
import { fetchBestBid } from "../../lib/api/endpoints";
import { pLimit } from "./limit";
import type { Bid } from "./view-model";

/** How long a best bid is served from the cache before it is refetched. */
export const BEST_BID_TTL_MS = 30_000;

/** At most this many best-bid requests are in flight at once. */
const BEST_BID_CONCURRENCY = 4;

const limiter = pLimit(BEST_BID_CONCURRENCY);

/** Shared by the marketplace (reads) and the invoice detail view (invalidates). */
export const bestBidCache = new ReadThroughCache(new InMemoryCacheStore(), {
  default_ttl_ms: BEST_BID_TTL_MS,
});

/**
 * Read an invoice's best bid through the cache. A `null` value means the
 * invoice has no bids; a failed fetch rejects and is never cached.
 *
 * `onFetch` runs only when this call starts a request, not on a cache hit.
 */
export function getBestBid(
  invoiceId: string,
  onFetch?: () => void
): Promise<CacheGetResult<Bid | null>> {
  return bestBidCache.get<Bid | null>(bidKeyPrefix(invoiceId), () => {
    onFetch?.();
    return limiter(() => fetchBestBid(invoiceId));
  });
}

/** Drop an invoice's cached best bid, so the next view refetches it. */
export function invalidateBestBid(invoiceId: string): Promise<void> {
  // Not `bestBidCache.invalidateBestBid`: that one targets the key without the
  // trailing delimiter, which is not the key used here.
  return bestBidCache.invalidate(bidKeyPrefix(invoiceId));
}
