import { z } from "zod";
import type { CreateBidPayload } from "../../invest/_lib/place-bid";
import type { FreshnessMetadata } from "../../invest/_lib/view-model";
import {
  ApiHttpError,
  BidSchema,
  DisputesListResponseSchema,
  InvoiceSchema,
  RankedBidsResponseSchema,
  SettlementsListResponseSchema,
  getInvoice,
  getRankedBids,
  isNotFoundError,
  listInvoiceDisputes,
  listInvoices,
  listSettlements,
  type Bid,
  type Dispute,
  type Invoice,
  type InvoiceListResponse,
  type ListInvoicesParams,
  type ListSettlementsParams,
  type RankedBidsResponse,
  type Settlement,
  type SettlementsListResponse,
} from "../../business/invoices/_lib/data";
import { apiClient } from "../api-client";
import { getHttpStatus, SystemError } from "../errors";
import {
  ApiBidSchema,
  ApiFreshnessSchema,
  ApiInvoiceSchema,
  BestBidResponseSchema,
  CreateBidResponseSchema,
  InvoicesResponseSchema,
  PortfolioEntrySchema,
  PortfolioPageSchema,
} from "./schemas";

export { ApiNetworkError } from "../api-client";
export {
  ApiHttpError,
  BidSchema,
  DisputesListResponseSchema,
  InvoiceSchema,
  RankedBidsResponseSchema,
  SettlementsListResponseSchema,
  getInvoice,
  getRankedBids,
  isNotFoundError,
  listInvoiceDisputes,
  listInvoices,
  listSettlements,
  type Bid,
  type Dispute,
  type Invoice,
  type InvoiceListResponse,
  type ListInvoicesParams,
  type ListSettlementsParams,
  type RankedBidsResponse,
  type Settlement,
  type SettlementsListResponse,
} from "../../business/invoices/_lib/data";
export {
  ApiBidSchema,
  ApiFreshnessSchema,
  ApiInvoiceSchema,
  BestBidResponseSchema,
  CreateBidResponseSchema,
  InvoicesResponseSchema,
  PortfolioEntrySchema,
  PortfolioPageSchema,
} from "./schemas";

interface GetOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

function queryString(
  params: Record<string, string | number | null | undefined>
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const search = query.toString();
  return search ? `?${search}` : "";
}

function getConfig(options?: GetOptions) {
  return {
    signal: options?.signal,
    ...(options?.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
  };
}

export async function fetchInvoices(params?: {
  status?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<{
  data: z.infer<typeof ApiInvoiceSchema>[];
  next_cursor: string | null;
  has_more: boolean;
  freshness?: FreshnessMetadata;
}> {
  const search = queryString({
    status: params?.status,
    cursor: params?.cursor,
    limit: params?.limit,
  });
  const page = await apiClient.get(
    `/invoices${search}`,
    InvoicesResponseSchema,
    getConfig(params)
  );

  return {
    data: page.data,
    next_cursor: page.next_cursor ?? null,
    has_more: Boolean(page.has_more ?? page.next_cursor),
    freshness: page.freshness,
  };
}

export async function fetchInvoiceById(
  id: string,
  options?: GetOptions
): Promise<z.infer<typeof ApiInvoiceSchema>> {
  const envelope = z.object({ data: ApiInvoiceSchema });
  const response = await apiClient.get(
    `/invoices/${encodeURIComponent(id)}`,
    ApiInvoiceSchema.or(envelope),
    getConfig(options)
  );
  return "id" in response ? response : response.data;
}

export async function fetchBestBid(
  invoiceId: string,
  options?: GetOptions
): Promise<z.infer<typeof ApiBidSchema> | null> {
  try {
    const response = await apiClient.get(
      `/bids/${encodeURIComponent(invoiceId)}/best`,
      BestBidResponseSchema,
      getConfig(options)
    );
    return response.data;
  } catch (error) {
    if (getHttpStatus(error) === 404) return null;
    throw error;
  }
}

export async function fetchRankedBids(
  invoiceId: string,
  options?: GetOptions
): Promise<z.infer<typeof ApiBidSchema>[]> {
  try {
    const response = await apiClient.get(
      `/bids/${encodeURIComponent(invoiceId)}/ranked`,
      RankedBidsResponseSchema,
      getConfig(options)
    );
    return response.data;
  } catch (error) {
    if (getHttpStatus(error) === 404) return [];
    throw error;
  }
}

/**
 * GET /portfolio?investor=&cursor= (cursor-paginated, sorted by invested_at DESC).
 * Pass the previous response's next_cursor to fetch the following page.
 */
export async function listPortfolio(investor: string, cursor?: string | null) {
  const search = queryString({ investor, cursor });
  return apiClient.get(`/portfolio${search}`, PortfolioPageSchema);
}

/**
 * Place a bid: `POST /bids`, sent through the shared {@link apiClient} so it gets
 * the CSRF header, request ID, auth token and error mapping every other write
 * gets.
 *
 * It is sent exactly once (`retry: false`). The client retries every failure by
 * default, which is fine for reads, but a bid is a write: a timeout does not tell
 * you the server did not process it, and a blind resend is a second bid. The
 * caller sees the first failure and decides.
 *
 * The body is `payload` untouched, so what the form validated is what is sent.
 */
export async function placeBid(payload: CreateBidPayload) {
  const json = await apiClient.post("/bids", payload, { retry: false });

  const parsed = CreateBidResponseSchema.safeParse(json);
  if (!parsed.success) {
    // The server answered 2xx, so the bid exists. Reporting this as an ordinary
    // failure would invite the investor to place it again.
    throw new SystemError(
      "The bid may have been placed, but the server's reply was not understood.",
      { action: "POST" },
      "BID_RESPONSE_INVALID"
    );
  }
  return parsed.data.data;
}
