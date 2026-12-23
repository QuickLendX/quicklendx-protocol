import { renderHook, act, waitFor } from "@testing-library/react";
import { useApiQuery, useCursorList } from "../useApiQuery";
import { ApiNetworkError } from "../endpoints";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useApiQuery", () => {
  it("resolves data and clears loading", async () => {
    const { result } = renderHook(() =>
      useApiQuery(["item", 1], async () => "hello")
    );

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBe("hello");
    expect(result.current.error).toBeNull();
  });

  it("aborts the previous request when the key changes", async () => {
    const signals: AbortSignal[] = [];
    const d1 = deferred<string>();
    const d2 = deferred<string>();

    const fetcher = jest.fn((signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? d1.promise : d2.promise;
    });

    const { result, rerender } = renderHook(
      ({ id }) => useApiQuery(["item", id], fetcher),
      { initialProps: { id: 1 } }
    );

    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0].aborted).toBe(false);

    rerender({ id: 2 });

    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    await act(async () => {
      d2.resolve("second");
    });
    await waitFor(() => expect(result.current.data).toBe("second"));
  });

  it("drops late responses from superseded requests", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    let call = 0;

    const fetcher = jest.fn(() => {
      call += 1;
      return call === 1 ? d1.promise : d2.promise;
    });

    const { result, rerender } = renderHook(
      ({ id }) => useApiQuery(["item", id], fetcher),
      { initialProps: { id: 1 } }
    );

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    rerender({ id: 2 });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));

    await act(async () => {
      d2.resolve("fresh");
    });
    await waitFor(() => expect(result.current.data).toBe("fresh"));

    await act(async () => {
      d1.resolve("stale");
    });
    expect(result.current.data).toBe("fresh");
  });

  it("aborts in-flight request on unmount", async () => {
    let captured: AbortSignal | undefined;
    const d = deferred<string>();

    const { unmount } = renderHook(() =>
      useApiQuery(["item", 1], (signal) => {
        captured = signal;
        return d.promise;
      })
    );

    await waitFor(() => expect(captured).toBeDefined());
    expect(captured?.aborted).toBe(false);

    unmount();
    expect(captured?.aborted).toBe(true);
  });

  it("refetch triggers a new request", async () => {
    let count = 0;
    const fetcher = jest.fn(async () => {
      count += 1;
      return `value-${count}`;
    });

    const { result } = renderHook(() => useApiQuery(["item"], fetcher));
    await waitFor(() => expect(result.current.data).toBe("value-1"));

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(result.current.data).toBe("value-2"));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("treats ApiNetworkError.isAborted as a non-error", async () => {
    const fetcher = jest.fn(async () => {
      throw new ApiNetworkError("Request was aborted", { isAborted: true });
    });

    const { result } = renderHook(() => useApiQuery(["item"], fetcher));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

    expect(result.current.error).toBeNull();
  });
});

describe("useCursorList", () => {
  it("resets items and ignores slow responses when key changes", async () => {
    const dOld = deferred<{
      data: string[];
      next_cursor: string | null;
      has_more: boolean;
    }>();
    const dNew = deferred<{
      data: string[];
      next_cursor: string | null;
      has_more: boolean;
    }>();
    const signals: AbortSignal[] = [];

    const fetcher = jest.fn((_cursor: string | null, signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? dOld.promise : dNew.promise;
    });

    const { result, rerender } = renderHook(
      ({ filter }) => useCursorList(["list", filter], fetcher),
      { initialProps: { filter: "All" } }
    );

    await waitFor(() => expect(signals).toHaveLength(1));
    rerender({ filter: "Funded" });
    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0].aborted).toBe(true);

    await act(async () => {
      dNew.resolve({ data: ["funded-1"], next_cursor: null, has_more: false });
    });
    await waitFor(() => expect(result.current.items).toEqual(["funded-1"]));

    await act(async () => {
      dOld.resolve({ data: ["old-1"], next_cursor: null, has_more: false });
    });
    expect(result.current.items).toEqual(["funded-1"]);
  });

  it("appends pages on loadMore", async () => {
    const fetcher = jest.fn(async (cursor: string | null) => {
      if (!cursor) {
        return { data: ["a"], next_cursor: "c2", has_more: true };
      }
      return { data: ["b"], next_cursor: null, has_more: false };
    });

    const { result } = renderHook(() => useCursorList(["list"], fetcher));
    await waitFor(() => expect(result.current.items).toEqual(["a"]));
    expect(result.current.hasMore).toBe(true);

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.items).toEqual(["a", "b"]));
    expect(result.current.hasMore).toBe(false);
  });
});
