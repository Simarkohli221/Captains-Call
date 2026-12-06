/**
 * Minimal typed HTTP client for the Captain's Call backend.
 *
 * - Local dev: VITE_API_BASE_URL is empty, so requests hit same-origin /api/*
 *   and the Vite dev server proxies them to the backend.
 * - Deployed: VITE_API_BASE_URL points at the backend's public URL.
 *
 * No secrets are ever sent from or stored in the frontend.
 */

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

export interface RequestOptions {
  signal?: AbortSignal;
  /** Treat these non-2xx statuses as valid responses (e.g. 503 from readiness). */
  acceptStatuses?: number[];
  /** Extra request headers (e.g. the anonymous Captain Mode participant id). */
  headers?: Record<string, string>;
}

export function apiGet<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return apiRequest<T>('GET', path, undefined, options);
}

/** Sends `body` as JSON. */
export function apiPost<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
  return apiRequest<T>('POST', path, body, options);
}

async function apiRequest<T>(method: 'GET' | 'POST', path: string, body: unknown, options: RequestOptions): Promise<T> {
  const init: RequestInit = {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
    signal: options.signal ?? null,
  };
  if (body !== undefined) init.body = JSON.stringify(body);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the Captain’s Call API');
  }

  const isAccepted = response.ok || (options.acceptStatuses ?? []).includes(response.status);
  const payload: unknown = await response.json().catch(() => null);

  if (!isAccepted) {
    const errorBody = (payload ?? {}) as ApiErrorBody;
    // A gateway error without our JSON envelope means the API itself is unreachable
    // (e.g. the dev proxy or hosting platform could not connect to the backend).
    if (!errorBody.error && [502, 503, 504].includes(response.status)) {
      throw new ApiError(response.status, 'UNREACHABLE', 'Unable to reach the Captain’s Call API');
    }
    throw new ApiError(
      response.status,
      errorBody.error?.code ?? 'HTTP_ERROR',
      errorBody.error?.message ?? `Request failed with status ${response.status}`,
    );
  }
  if (payload === null) {
    throw new ApiError(response.status, 'INVALID_RESPONSE', 'API returned a non-JSON response');
  }
  return payload as T;
}
