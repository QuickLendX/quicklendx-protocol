export type CursorPage<T> = {
  data: T[];
  next_cursor: string | null;
  has_more?: boolean;
};

/**
 * Async generator that iterates over pages returned by a paginated endpoint.
 * Stops when `next_cursor` is null, `has_more` is false, or `maxPages` is reached.
 */
export async function* paginate<T>(
  fetchPage: (cursor?: string) => Promise<CursorPage<T>>,
  maxPages = 50
): AsyncGenerator<T[], void, unknown> {
  let cursor: string | undefined = undefined;
  let pagesFetched = 0;
  while (pagesFetched < maxPages) {
    const page = await fetchPage(cursor);
    yield page.data;
    pagesFetched++;
    if (!page.next_cursor || page.has_more === false) break;
    cursor = page.next_cursor;
  }
}
