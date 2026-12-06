import pg from 'pg';
import { env } from '../config/env.js';
import { SERVICE_NAME } from '../config/service.js';
import { describeDatabaseError, redactConnectionString } from './errors.js';

/**
 * PostgreSQL connection management.
 *
 * - `getPool()` returns the application-wide pool built from DATABASE_URL,
 *   or null when it is not configured (the API still boots for liveness).
 * - `createPool()` builds an independent pool for an explicit URL
 *   (migration CLI, integration tests).
 * - All SQL must be parameterized ($1, $2, …); never interpolate values.
 */

// Return NUMERIC as JS numbers (statistics fit comfortably in a double) and
// DATE as the raw 'YYYY-MM-DD' string, avoiding timezone shifts.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number.parseFloat(value));
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
// int8 counts (e.g. COUNT(*)) are safe as numbers at our data volumes.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number.parseInt(value, 10));

/** Anything that can run a query: the pool itself or a checked-out client. */
export type Queryable = Pick<pg.Pool, 'query'> | pg.PoolClient;

export interface CreatePoolOptions {
  ssl?: boolean;
  max?: number;
  applicationName?: string;
}

export function createPool(connectionString: string, options: CreatePoolOptions = {}): pg.Pool {
  const newPool = new pg.Pool({
    connectionString,
    ssl: options.ssl ? { rejectUnauthorized: false } : undefined,
    max: options.max ?? 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    query_timeout: 20_000,
    application_name: options.applicationName ?? SERVICE_NAME,
  });
  // Errors on idle clients (e.g. server restart) must not crash the process.
  newPool.on('error', (error) => {
    console.error('[db] idle client error:', describeDatabaseError(error));
  });
  return newPool;
}

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool | null {
  if (!env.DATABASE_URL) return null;
  if (!pool) {
    pool = createPool(env.DATABASE_URL, { ssl: env.DATABASE_SSL, max: env.DATABASE_POOL_MAX });
  }
  return pool;
}

/** The application pool, or a clear error when DATABASE_URL is missing. */
export function requirePool(): pg.Pool {
  const activePool = getPool();
  if (!activePool) {
    throw new Error('DATABASE_URL is not configured. See backend/.env.example.');
  }
  return activePool;
}

export function describeConfiguredDatabase(): string {
  return env.DATABASE_URL ? redactConnectionString(env.DATABASE_URL) : '(not configured)';
}

export type DatabaseHealth =
  | { status: 'up'; latencyMs: number }
  | { status: 'down'; latencyMs: number; error: string }
  | { status: 'not_configured' };

export async function checkDatabase(db: Queryable | null = getPool()): Promise<DatabaseHealth> {
  if (!db) return { status: 'not_configured' };

  const startedAt = performance.now();
  try {
    await db.query('SELECT 1');
    return { status: 'up', latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - startedAt),
      error: describeDatabaseError(error),
    };
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
  }
}
