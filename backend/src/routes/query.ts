import { z } from 'zod';
import { HttpError } from '../middleware/error-handler.js';
import { getPool } from '../db/pool.js';
import type pg from 'pg';

/** Shared request parsing for the read-only data APIs. */

export const MAX_PAGE_SIZE = 100;

export const paginationSchema = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  order: z.enum(['asc', 'desc']).optional(),
};

export const formatSchema = z.enum(['t20', 'odi', 'test', 'other']);
export const isoDate = z.iso.date();

/** Parses a query string strictly: unknown parameters are rejected, not ignored. */
export function parseQuery<T extends z.ZodRawShape>(shape: T, query: unknown): z.infer<z.ZodObject<T>> {
  return parseWith(z.object(shape).strict(), query);
}

export function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const message = result.error.issues
      .map((issue) => {
        const where = issue.path.length ? issue.path.join('.') : 'query';
        return issue.code === 'unrecognized_keys'
          ? `unknown parameter(s): ${issue.keys.join(', ')}`
          : `${where}: ${issue.message}`;
      })
      .join('; ');
    throw new HttpError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
}

export const uuidParam = z.object({ id: z.uuid({ message: 'must be a UUID' }) });

export function paginate(page: number, pageSize: number) {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}

export function pagination(page: number, pageSize: number, total: number) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

const UNAVAILABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P03', '53300', '3D000', '28P01']);

/**
 * Runs `work` with the application pool. A missing or unreachable database is
 * reported as 503 DATABASE_UNAVAILABLE without any connection details.
 */
export async function withDatabase<T>(work: (db: pg.Pool) => Promise<T>): Promise<T> {
  const pool = getPool();
  if (!pool) throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'The statistics database is not configured');
  try {
    return await work(pool);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const inner = error instanceof AggregateError ? error.errors[0] : error;
    const code = (inner as { code?: string } | null)?.code;
    if ((code && UNAVAILABLE_CODES.has(code)) || /timeout|terminated/i.test(String((inner as Error)?.message))) {
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'The statistics database is unavailable');
    }
    throw error;
  }
}
