import { paginate } from "../pagination";

type FetchPage = Parameters<typeof paginate<number>>[0];

function mockFetchPage() {
  return jest.fn<ReturnType<FetchPage>, Parameters<FetchPage>>();
}

async function collectPages(
  pages: AsyncIterable<number[]>
): Promise<number[][]> {
  const results: number[][] = [];
  for await (const page of pages) {
    results.push(page);
  }
  return results;
}

describe("paginate", () => {
  it("yields a single page and starts without a cursor", async () => {
    const fetchPage = mockFetchPage().mockResolvedValueOnce({
      data: [11, 12],
      next_cursor: null,
      has_more: false,
    });

    await expect(collectPages(paginate(fetchPage))).resolves.toEqual([
      [11, 12],
    ]);
    expect(fetchPage.mock.calls).toEqual([[undefined]]);
  });

  it("follows each cursor and yields the pages in order", async () => {
    const fetchPage = mockFetchPage()
      .mockResolvedValueOnce({
        data: [11],
        next_cursor: "after-11",
        has_more: true,
      })
      .mockResolvedValueOnce({
        data: [12],
        next_cursor: "after-12",
        has_more: true,
      })
      .mockResolvedValueOnce({
        data: [13],
        next_cursor: null,
        has_more: false,
      });

    await expect(collectPages(paginate(fetchPage))).resolves.toEqual([
      [11],
      [12],
      [13],
    ]);
    expect(fetchPage.mock.calls).toEqual([
      [undefined],
      ["after-11"],
      ["after-12"],
    ]);
  });

  it("stops on a null cursor even when the page is empty and has_more is true", async () => {
    const fetchPage = mockFetchPage().mockResolvedValueOnce({
      data: [],
      next_cursor: null,
      has_more: true,
    });

    await expect(collectPages(paginate(fetchPage))).resolves.toEqual([[]]);
    expect(fetchPage.mock.calls).toEqual([[undefined]]);
  });

  it("stops when has_more is false even if next_cursor is present", async () => {
    const fetchPage = mockFetchPage().mockResolvedValueOnce({
      data: [11],
      next_cursor: "after-11",
      has_more: false,
    });

    await expect(collectPages(paginate(fetchPage))).resolves.toEqual([[11]]);
    expect(fetchPage.mock.calls).toEqual([[undefined]]);
  });

  it("stops after maxPages even when every page provides another cursor", async () => {
    let page = 0;
    const fetchPage = mockFetchPage().mockImplementation(async () => {
      page += 1;
      return { data: [page], next_cursor: `after-${page}`, has_more: true };
    });

    const iterator = paginate(fetchPage, 2);
    await expect(iterator.next()).resolves.toEqual({ done: false, value: [1] });
    await expect(iterator.next()).resolves.toEqual({ done: false, value: [2] });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
    expect(fetchPage.mock.calls).toEqual([[undefined], ["after-1"]]);
  });

  it("propagates a fetch failure after yielding earlier pages", async () => {
    const error = new Error("fetch failed");
    const fetchPage = mockFetchPage()
      .mockResolvedValueOnce({
        data: [11],
        next_cursor: "after-11",
        has_more: true,
      })
      .mockRejectedValueOnce(error);
    const iterator = paginate(fetchPage);

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: [11],
    });
    await expect(iterator.next()).rejects.toBe(error);
    expect(fetchPage.mock.calls).toEqual([[undefined], ["after-11"]]);
  });
});
