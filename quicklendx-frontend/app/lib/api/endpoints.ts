import { z } from "zod";
import type { CreateBidPayload } from "../../invest/_lib/place-bid";
import { apiClient } from "../api-client";
import {
  AppError,
  ErrorCategory,
  ErrorSeverity,
  NetworkError,
  SystemError,
} from "../errors";
import { DEFAULT_API_URL } from "../env";
import {
  BidSchema,
  DisputesListResponseSchema,
  InvoiceListResponseSchema,
  InvoiceSchema,
  RankedBidsResponseSchema,
  SettlementsListResponseSchema,
  type DisputesListResponse,
  type Invoice,
  type InvoiceListResponse,
  type InvoiceStatus,
  type RankedBidsResponse,
  type SettlementsListResponse,
} from "./models";

export * from "./models";
export {
  InvoiceSchema as ApiInvoiceSchema,
  InvoiceListResponseSchema as InvoicesResponseSchema,
  FreshnessMetadataSchema as FreshnessSchema,
} from "./models";

export const DEFAULT_TIMEOUT_MS = 10_000;

export function getApiBaseUrl(): string {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL;
  return baseUrl.replace(/\/+$/, "");
}

function mapHttpStatusToErrorMeta(status: number): {
  category: ErrorCategory;
  severity: ErrorSeverity;
  code: string;
  retryable: boolean;
} {
  if (status === 401) {
    return {
      category: ErrorCategory.AUTHENTICATION,
      severity: ErrorSeverity.HIGH,
      code: "HTTP_401",
      retryable: true,
    };
  }
  if (status === 403) {
    return {
      category: ErrorCategory.AUTHORIZATION,
      severity: ErrorSeverity.HIGH,
      code: "HTTP_403",
      retryable: false,
    };
  }
  if (status === 404) {
    return {
      category: ErrorCategory.BUSINESS_LOGIC,
      severity: ErrorSeverity.MEDIUM,
      code: "HTTP_404",
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      category: ErrorCategory.NETWORK,
      severity: ErrorSeverity.MEDIUM,
      code: "HTTP_429",
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      category: ErrorCategory.SYSTEM,
      severity: ErrorSeverity.CRITICAL,
      code: `HTTP_${status}`,
      retryable: true,
    };
  }
  return {
    category: ErrorCategory.VALIDATION,
    severity: ErrorSeverity.MEDIUM,
    code: `HTTP_${status}`,
    retryable: false,
  };
}

export class ApiHttpError extends AppError {
  public readonly status: number;
  public readonly body: unknown;
  public readonly retryAfter?: string;

  constructor(
    status: number,
    body: unknown,
    message?: string,
    retryAfter?: string,
    code?: string
  ) {
    const meta = mapHttpStatusToErrorMeta(status);
    const defaultMessage =
      status === 429 && retryAfter
        ? `Rate limited (HTTP 429). Retry after ${retryAfter}`
        : `HTTP ${status}`;
    const errorCode = code ?? getErrorCode(body) ?? meta.code;
    super(
      message ?? defaultMessage,
      meta.category,
      meta.severity,
      errorCode,
      { additionalData: { status, body, retryAfter } },
      meta.retryable
    );
    this.name = "ApiHttpError";
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
    Object.setPrototypeOf(this, ApiHttpError.prototype);
  }
}

function getErrorCode(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as {
    code?: unknown;
    error?: { code?: unknown } | unknown;
  };
  const envelopeCode =
    record.error &&
    typeof record.error === "object" &&
    "code" in record.error
      ? record.error.code
      : undefined;
  if (typeof envelopeCode === "string") return envelopeCode;
  return typeof record.code === "string" ? record.code : undefined;
}

function getErrorMessage(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as {
    message?: unknown;
    error?: { message?: unknown } | unknown;
  };
  const envelopeMessage =
    record.error &&
    typeof record.error === "object" &&
    "message" in record.error
      ? record.error.message
      : undefined;
  if (typeof envelopeMessage === "string") return envelopeMessage;
  return typeof record.message === "string" ? record.message : undefined;
}

export function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if (err instanceof ApiHttpError && err.status === 404) return true;

  const record = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    response?: { status?: unknown };
    message?: unknown;
  };
  if (
    record.status === 404 ||
    record.statusCode === 404 ||
    record.response?.status === 404 ||
    record.code === "INVOICE_NOT_FOUND" ||
    record.code === "NOT_FOUND"
  ) {
    return true;
  }
  return typeof record.message === "string" && /\b404\b/i.test(record.message);
}

export class ApiNetworkError extends NetworkError {
  public readonly isTimeout: boolean;
  public readonly isAborted: boolean;
  public readonly cause?: unknown;

  constructor(
    message: string,
    options?: { isTimeout?: boolean; isAborted?: boolean; cause?: unknown }
  ) {
    const isTimeout = Boolean(options?.isTimeout);
    const isAborted = Boolean(options?.isAborted);
    const code = isTimeout
      ? "REQUEST_TIMEOUT"
      : isAborted
        ? "REQUEST_ABORTED"
        : "NETWORK_ERROR";
    super(message, { additionalData: { isTimeout, isAborted } }, 0, code);
    this.name = "ApiNetworkError";
    this.isTimeout = isTimeout;
    this.isAborted = isAborted;
    this.cause = options?.cause;
    Object.setPrototypeOf(this, ApiNetworkError.prototype);
  }
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  allow404?: boolean;
  context?: string;
}

async function parseErrorBody(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch {
    return null;
  }
}

export async function request(
  url: string,
  options?: RequestOptions
): Promise<Response | null> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const externalSignal = options?.signal;
  const controller = new AbortController();

  let timedOut = false;
  let onExternalAbort: (() => void) | undefined;

  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new ApiNetworkError("Request was aborted", { isAborted: true });
    }
    onExternalAbort = () => controller.abort();
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });

    if (options?.allow404 && res.status === 404) {
      return null;
    }

    if (!res.ok) {
      const body = await parseErrorBody(res);
      const retryAfter =
        res.headers?.get?.("Retry-After") ??
        res.headers?.get?.("retry-after") ??
        undefined;
      const prefix = options?.context ? `${options.context}: ` : "";
      const bodyMessage = getErrorMessage(body);
      const message = bodyMessage
        ? `${prefix}${bodyMessage}`
        : res.status === 429
          ? retryAfter
            ? `${prefix}Too many requests (HTTP 429). Retry after ${retryAfter}`
            : `${prefix}Too many requests (HTTP 429)`
          : `${prefix}HTTP ${res.status}`;
      throw new ApiHttpError(
        res.status,
        body,
        message,
        retryAfter,
        getErrorCode(body)
      );
    }

    return res;
  } catch (err) {
    if (err instanceof ApiHttpError || err instanceof ApiNetworkError) {
      throw err;
    }
    if (timedOut) {
      throw new ApiNetworkError(`Request timed out after ${timeoutMs}ms`, {
        isTimeout: true,
        cause: err,
      });
    }
    if (
      externalSignal?.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      throw new ApiNetworkError("Request was aborted", {
        isAborted: true,
        cause: err,
      });
    }
    throw new ApiNetworkError(
      err instanceof Error ? err.message : "Network request failed",
      { cause: err }
    );
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}
export const BestBidResponseSchema = z.object({
  data: BidSchema,
});

// Mirrors PortfolioEntry in backend/src/controllers/v1/portfolio.ts and
// the PortfolioEntry / PortfolioPageResult schemas in backend/openapi.yaml.
export const PortfolioEntrySchema = z.object({
  id: z.string(),
  investor: z.string(),
  invoice_id: z.string(),
  invested_amount: z.string(),
  expected_return: z.string(),
  status: z.enum(["Active", "Completed", "Defaulted", "Refunded"]),
  invested_at: z.number(),
});

export const PortfolioPageSchema = z.object({
  data: z.array(PortfolioEntrySchema),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
});

export type PortfolioEntry = z.infer<typeof PortfolioEntrySchema>;

export const CreateBidResponseSchema = z.object({
  data: BidSchema,
});

function addQueryParams(
  url: string,
  params?: Record<string, string | number | null | undefined>
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) {
      query.set(key, String(value));
    }
  }
  const queryString = query.toString();
  return queryString ? `${url}?${queryString}` : url;
}

export interface ListInvoicesParams {
  business?: string;
  status?: InvoiceStatus;
  limit?: number;
  cursor?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ListSettlementsParams {
  invoice_id?: string;
  limit?: number;
  cursor?: string;
}

export async function fetchInvoices(params?: {
  business?: string;
  status?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<InvoiceListResponse> {
  const query = new URLSearchParams();
  if (params?.business) query.set("business", params.business);
  if (params?.status) query.set("status", params.status);
  if (params?.cursor !== undefined && params.cursor !== null) {
    query.set("cursor", params.cursor);
  }
  if (params?.limit) query.set("limit", String(params.limit));

  const url = `${getApiBaseUrl()}/invoices?${query.toString()}`;
  const res = await request(url, {
    signal: params?.signal,
    timeoutMs: params?.timeoutMs,
    context: "Failed to fetch invoices",
  });
  const parsed = InvoiceListResponseSchema.parse(await res!.json());

  return {
    ...parsed,
    next_cursor: parsed.next_cursor ?? null,
    has_more: parsed.has_more ?? Boolean(parsed.next_cursor),
  };
}

export async function fetchInvoiceById(
  id: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<Invoice> {
  const url = `${getApiBaseUrl()}/invoices/${encodeURIComponent(id)}`;
  const res = await request(url, {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    context: `Failed to fetch invoice ${id}`,
  });
  const json = await res!.json();
  const rawData =
    json && typeof json === "object" && "data" in json && !("id" in json)
      ? json.data
      : json;
  return InvoiceSchema.parse(rawData);
}

export async function listInvoices(
  params: ListInvoicesParams = {},
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<InvoiceListResponse> {
  return fetchInvoices({
    ...params,
    signal: options?.signal ?? params.signal,
    timeoutMs: options?.timeoutMs ?? params.timeoutMs,
  });
}

export async function getInvoice(
  id: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<Invoice> {
  return fetchInvoiceById(id, options);
}

export async function fetchBestBid(
  invoiceId: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<z.infer<typeof BidSchema> | null> {
  const url = `${getApiBaseUrl()}/bids/${encodeURIComponent(invoiceId)}/best`;
  const res = await request(url, {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    allow404: true,
    context: `Failed to fetch best bid for ${invoiceId}`,
  });
  if (!res) {
    return null;
  }
  const json = await res.json();
  const parsed = BestBidResponseSchema.parse(json);
  return parsed.data;
}

export async function fetchRankedBids(
  invoiceId: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<z.infer<typeof BidSchema>[]> {
  const url = `${getApiBaseUrl()}/bids/${encodeURIComponent(invoiceId)}/ranked`;
  const res = await request(url, {
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    allow404: true,
    context: `Failed to fetch ranked bids for ${invoiceId}`,
  });
  if (!res) {
    return [];
  }
  const json = await res.json();
  const parsed = RankedBidsResponseSchema.parse(json);
  return parsed.data;
}

export async function getRankedBids(
  invoiceId: string,
  options?: { signal?: AbortSignal }
): Promise<RankedBidsResponse> {
  return { data: await fetchRankedBids(invoiceId, options) };
}

export async function listInvoiceDisputes(
  invoiceId: string,
  params?: { cursor?: string | null; limit?: number; signal?: AbortSignal }
): Promise<DisputesListResponse> {
  const baseUrl = `${getApiBaseUrl()}/invoices/${encodeURIComponent(invoiceId)}/disputes`;
  const { signal, ...queryParams } = params ?? {};
  const url = addQueryParams(baseUrl, queryParams);
  const res = await request(url, {
    signal,
    context: `Failed to fetch disputes for ${invoiceId}`,
  });
  return DisputesListResponseSchema.parse(await res!.json());
}

export async function listSettlements(
  params: ListSettlementsParams & { signal?: AbortSignal } = {}
): Promise<SettlementsListResponse> {
  const { signal, ...queryParams } = params;
  const url = addQueryParams(`${getApiBaseUrl()}/settlements`, queryParams);
  const res = await request(url, {
    signal,
    context: "Failed to fetch settlements",
  });
  return SettlementsListResponseSchema.parse(await res!.json());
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
export async function placeBid(
  payload: CreateBidPayload
): Promise<z.infer<typeof BidSchema>> {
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

/**
 * GET /portfolio?investor=&cursor= (cursor-paginated, sorted by invested_at DESC).
 * Pass the previous response's next_cursor to fetch the following page.
 */
export async function listPortfolio(
  investor: string,
  cursor?: string | null,
  options?: { signal?: AbortSignal }
): Promise<z.infer<typeof PortfolioPageSchema>> {
  const query = new URLSearchParams({ investor });
  if (cursor) query.set("cursor", cursor);

  const res = await request(`${getApiBaseUrl()}/portfolio?${query.toString()}`, {
    signal: options?.signal,
    context: "Failed to fetch portfolio",
  });
  const json = await res!.json();
  return PortfolioPageSchema.parse(json);
}
