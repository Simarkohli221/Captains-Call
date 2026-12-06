import type { ErrorRequestHandler, RequestHandler } from 'express';
import { env } from '../config/env.js';

/** Consistent error envelope for every API error response. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  /** Sent as the Retry-After header (seconds), e.g. for 429 and 503. */
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, code: string, message: string, options: { retryAfterSeconds?: number } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export const notFoundHandler: RequestHandler = (req, res) => {
  const body: ApiErrorBody = {
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} not found` },
  };
  res.status(404).json(body);
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // Malformed JSON bodies surface from express.json() with a 4xx status.
  const status =
    err instanceof HttpError
      ? err.status
      : typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;

  if (status >= 500 && !(err instanceof HttpError)) {
    console.error('[api] unhandled error:', err);
  }
  if (err instanceof HttpError && err.retryAfterSeconds !== undefined) {
    res.set('Retry-After', String(Math.max(1, Math.ceil(err.retryAfterSeconds))));
  }

  const body: ApiErrorBody = {
    error: {
      code: err instanceof HttpError ? err.code : status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
      // HttpError messages are written for users. Anything else is hidden in production.
      message:
        err instanceof HttpError
          ? err.message
          : status >= 500 && env.NODE_ENV === 'production'
            ? 'An unexpected error occurred'
            : err instanceof Error
              ? err.message
              : 'Unknown error',
    },
  };
  res.status(status).json(body);
};
