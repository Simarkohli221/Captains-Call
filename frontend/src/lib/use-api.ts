import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiGet } from './api-client';

export interface ApiState<T> {
  /** Last successful response. Kept while a new request loads, so pages don't flash. */
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  reload: () => void;
}

/**
 * Fetches `path` (or nothing when it is null) and re-fetches when it changes.
 * Earlier requests are aborted so responses can never arrive out of order.
 */
export function useApi<T>(path: string | null, headers?: Record<string, string>): ApiState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError>();
  const [loading, setLoading] = useState(path !== null);
  const [attempt, setAttempt] = useState(0);
  // Compare headers by value so callers can pass an inline object.
  const headerKey = headers ? JSON.stringify(headers) : '';

  useEffect(() => {
    if (path === null) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    const requestHeaders = headerKey ? (JSON.parse(headerKey) as Record<string, string>) : undefined;
    apiGet<T>(path, { signal: controller.signal, ...(requestHeaders ? { headers: requestHeaders } : {}) })
      .then((body) => {
        setData(body);
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof ApiError ? reason : new ApiError(0, 'UNKNOWN', 'Something went wrong'));
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, attempt, headerKey]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, error, loading, reload };
}

/** Builds '/api/x?a=1&b=2', skipping empty values. */
export function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
