"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiNetworkError } from "./endpoints";

export interface UseApiQueryOptions {
  enabled?: boolean;
}

export interface UseApiQueryResult<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refetch: () => void;
}

export interface CursorPage<T> {
  data: T[];
  next_cursor?: string | null;
  has_more?: boolean;
}

export interface UseCursorListResult<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  loadMore: () => void;
  refetch: () => void;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof ApiNetworkError && err.isAborted) {
    return true;
  }
  if (
    err &&
    typeof err === "object" &&
    "isAborted" in err &&
    (err as { isAborted?: unknown }).isAborted === true
  ) {
    return true;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return true;
  }
  return false;
}

function serializeKey(key: readonly unknown[]): string {
  try {
    return JSON.stringify(key);
  } catch {
    return key.map((part) => String(part)).join("|");
  }
}

/**
 * Cancellable async query hook.
 * Aborts the previous request when `key` changes, `enabled` turns false,
 * or the component unmounts. Superseded responses and abort errors are ignored.
 */
export function useApiQuery<T>(
  key: readonly unknown[],
  fetcher: (signal: AbortSignal) => Promise<T>,
  options?: UseApiQueryOptions
): UseApiQueryResult<T> {
  const enabled = options?.enabled ?? true;
  const keyString = serializeKey(key);

  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [attempt, setAttempt] = useState(0);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;

    if (!enabled) {
      setData(undefined);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.resolve()
      .then(() => fetcherRef.current(controller.signal))
      .then((result) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) {
          return;
        }
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          requestId !== requestIdRef.current ||
          isAbortError(err)
        ) {
          return;
        }
        setError(err);
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [keyString, enabled, attempt]);

  const refetch = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  return { data, error, loading, refetch };
}

/**
 * Cancellable cursor-paginated list hook.
 * Resets items, cursor, hasMore, and error when `key` changes.
 * Aborts in-flight first-page and load-more requests on key change or unmount.
 */
export function useCursorList<T>(
  key: readonly unknown[],
  fetcher: (
    cursor: string | null,
    signal: AbortSignal
  ) => Promise<CursorPage<T>>,
  options?: UseApiQueryOptions
): UseCursorListResult<T> {
  const enabled = options?.enabled ?? true;
  const keyString = serializeKey(key);

  const [items, setItems] = useState<T[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const generationRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const generation = ++generationRef.current;

    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
      activeControllerRef.current = null;
    }

    if (!enabled) {
      setItems([]);
      setNextCursor(null);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    activeControllerRef.current = controller;

    setItems([]);
    setNextCursor(null);
    setHasMore(false);
    setLoading(true);
    setLoadingMore(false);
    setError(null);

    Promise.resolve()
      .then(() => fetcherRef.current(null, controller.signal))
      .then((res) => {
        if (controller.signal.aborted || generation !== generationRef.current) {
          return;
        }
        setItems(res.data);
        setNextCursor(res.next_cursor ?? null);
        setHasMore(Boolean(res.has_more ?? res.next_cursor));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          generation !== generationRef.current ||
          isAbortError(err)
        ) {
          return;
        }
        setError(err);
        setLoading(false);
      });

    return () => {
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    };
  }, [keyString, enabled, attempt]);

  const loadMore = useCallback(() => {
    if (!enabled || !hasMore || !nextCursor || loading || loadingMore) {
      return;
    }

    const generation = generationRef.current;
    const cursorToLoad = nextCursor;
    const controller = new AbortController();
    activeControllerRef.current = controller;

    setLoadingMore(true);
    setError(null);

    Promise.resolve()
      .then(() => fetcherRef.current(cursorToLoad, controller.signal))
      .then((res) => {
        if (controller.signal.aborted || generation !== generationRef.current) {
          return;
        }
        setItems((prev) => [...prev, ...res.data]);
        setNextCursor(res.next_cursor ?? null);
        setHasMore(Boolean(res.has_more ?? res.next_cursor));
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          generation !== generationRef.current ||
          isAbortError(err)
        ) {
          return;
        }
        setError(err);
        setLoadingMore(false);
      });
  }, [enabled, hasMore, nextCursor, loading, loadingMore]);

  const refetch = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  return {
    items,
    hasMore,
    nextCursor,
    loading,
    loadingMore,
    error,
    loadMore,
    refetch,
  };
}
