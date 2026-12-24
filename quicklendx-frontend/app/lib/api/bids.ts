/**
 * API helpers for the investor bids page (/invest/bids).
 *
 * Provides:
 *  - listInvestorBids: GET /bids?investor=&invoice_id=&limit=
 *  - batchFetchBestBids: deduplicated, concurrency-capped best-bid lookups
 *    backed by the read-through cache in app/invest/_lib/best-bid-cache.ts.
 */

import { RankedBidsResponseSchema, getApiBaseUrl, request } from "./endpoints";
import {
  getBestBid,
} from "../../invest/_lib/best-bid-cache";
import { pLimit } from "../../invest/_lib/limit";
import type { Bid } from "../../invest/_lib/view-model";

// ---------------------------------------------------------------------------
// listInvestorBids
// ---------------------------------------------------------------------------

export interface ListInvestorBidsParams {
  investor: string;
  invoice_id?: string;
  limit?: number;
  signal?: AbortSignal;
}

export interface InvestorBidsResponse {
  data: Bid[];
}

/**
 * GET /bids?investor=&invoice_id=&limit=
 *
 * The backend getBidsQuerySchema accepts investor, invoice_id and limit.
 * There is no cursor parameter, so this call returns a flat list (up to
 * `limit`, default 100).
 */
export async function listInvestorBids(
  params: ListInvestorBidsParams
): Promise<InvestorBidsResponse> {
  const { signal, ...queryParams } = params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(queryParams)) {
    if (value !== undefined && value !== null) {
      query.set(key, String(value));
    }
  }

  const url = `${getApiBaseUrl()}/bids?${query.toString()}`;
  const res = await request(url, {
    signal,
    context: "Failed to fetch investor bids",
  });
  const json = await res!.json();
  return RankedBidsResponseSchema.parse(json);
}

// ---------------------------------------------------------------------------
// batchFetchBestBids
// ---------------------------------------------------------------------------

/** At most this many concurrent best-bid requests are issued for the page. */
const BATCH_CONCURRENCY = 4;

const limiter = pLimit(BATCH_CONCURRENCY);

export interface BestBidMap {
  [invoiceId: string]: Bid | null;
}

/**
 * Fetch the best bid for each distinct invoice ID in `invoiceIds`,
 * using the shared read-through cache so many bids on the same invoice
 * cost only one network request.
 *
 * The AbortController cancels all pending requests on unmount or refetch.
 * Completed cache hits are unaffected by abort.
 */
export async function batchFetchBestBids(
  invoiceIds: string[],
  signal?: AbortSignal
): Promise<BestBidMap> {
  const unique = Array.from(new Set(invoiceIds));
  const results = await Promise.allSettled(
    unique.map((id) =>
      limiter(async () => {
        if (signal?.aborted) {
          return { id, bid: null as Bid | null };
        }
        const result = await getBestBid(id);
        return { id, bid: result.value as Bid | null };
      })
    )
  );

  const map: BestBidMap = {};
  for (const outcome of results) {
    if (outcome.status === "fulfilled") {
      map[outcome.value.id] = outcome.value.bid;
    }
  }
  return map;
}
