import { z } from "zod";
import { apiClient } from "@/app/lib/api-client";

// ---------------------------------------------------------------------------
// Pagination bound
// ---------------------------------------------------------------------------

/**
 * Maximum number of cursor pages fetched per call.
 * At PAGE_LIMIT rows per page that is up to 2 000 rows — well above what any
 * single wallet is likely to need while keeping round-trips predictable.
 */
export const MAX_PAGES = 20;

/** Rows requested per page. */
export const PAGE_LIMIT = 100;

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const settlementSchema = z.object({
  id: z.string(),
  invoice_id: z.string(),
  amount: z.string().regex(/^-?\d+$/),
  payer: z.string(),
  recipient: z.string(),
  timestamp: z.number().int().nonnegative(),
  // "Processing" is a valid backend status (backend/src/validators/settlements.ts).
  // Omitting it caused settlementsResponseSchema.parse to throw for the whole
  // page whenever a single settlement was in that state.
  status: z.enum(["Pending", "Processing", "Paid", "Defaulted"]),
});

const pageResponseSchema = z.object({
  data: z.array(settlementSchema),
  next_cursor: z.string().nullable().optional(),
  has_more: z.boolean().optional(),
  freshness: z.object({
    indexLagSeconds: z.number().nonnegative(),
  }),
});

export type Settlement = z.infer<typeof settlementSchema>;
export type SettlementsResponse = {
  data: Settlement[];
  freshness: { indexLagSeconds: number };
  /** True when the loop hit MAX_PAGES before exhausting all cursor pages. */
  truncated: boolean;
};

// ---------------------------------------------------------------------------
// Fetcher
// ---------------------------------------------------------------------------

/**
 * Fetches all settlements by following cursor pages up to MAX_PAGES.
 *
 * Bug fixes applied here (issue #3587):
 *  1. Path is `/settlements`, not `/v1/settlements`. apiClient's baseURL
 *     already ends with `/api/v1` (app/lib/env.ts), so the old path
 *     produced `/api/v1/v1/settlements` and returned 404.
 *  2. Schema now accepts `"Processing"` as a valid status.
 *  3. All pages are fetched up to MAX_PAGES; previously only the first page
 *     was read, so settlements beyond it were invisible.
 */
export async function listSettlements(
  _params: Record<string, never> = {}
): Promise<SettlementsResponse> {
  const all: Settlement[] = [];
  let cursor: string | null | undefined = undefined;
  let freshness = { indexLagSeconds: 0 };
  let pagesRead = 0;

  while (pagesRead < MAX_PAGES) {
    const query = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (cursor) query.set("cursor", cursor);

    const raw = await apiClient.get<unknown>(`/settlements?${query}`);
    const page = pageResponseSchema.parse(raw);

    all.push(...page.data);
    freshness = page.freshness;
    pagesRead++;

    if (!page.has_more || !page.next_cursor) break;
    cursor = page.next_cursor;
  }

  return { data: all, freshness, truncated: pagesRead === MAX_PAGES };
}
