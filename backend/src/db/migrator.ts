import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import type { Queryable } from './pool.js';

/**
 * Minimal, dependency-free SQL migration runner.
 *
 * Files live in backend/migrations as  NNNN_snake_name.up.sql  (required)
 * and NNNN_snake_name.down.sql (optional, enables rollback).
 *
 * Safety properties:
 * - Applied migrations are recorded in schema_migrations, so re-running is a no-op.
 * - Each migration runs in its own transaction: it applies fully or not at all.
 * - A session advisory lock serializes concurrent runners (e.g. two deploys).
 * - Editing an already-applied migration is detected by checksum and refused;
 *   schema changes must go in a new migration.
 */

// Resolves to backend/migrations from both src/db (tsx) and dist/db (node).
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

const MIGRATION_FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.(up|down)\.sql$/;
// Arbitrary constant identifying this application's migration lock.
const ADVISORY_LOCK_KEY = 4_827_193_650;

export interface Migration {
  version: number;
  name: string;
  upSql: string;
  downSql: string | null;
  checksum: string;
}

export interface AppliedMigration {
  version: number;
  name: string;
  checksum: string;
  appliedAt: Date;
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  pending: Migration[];
  /** Applied migrations whose file changed since they were applied. */
  modified: AppliedMigration[];
  /** Applied migrations with no corresponding file (e.g. deleted or wrong branch). */
  missing: AppliedMigration[];
}

export type MigrationLogger = (message: string) => void;

/** CRLF/LF-insensitive so a Windows checkout produces the same checksum. */
export function checksumSql(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

export function migrationLabel(migration: Pick<Migration, 'version' | 'name'>): string {
  return `${String(migration.version).padStart(4, '0')}_${migration.name}`;
}

export async function loadMigrations(directory: string = MIGRATIONS_DIR): Promise<Migration[]> {
  const entries = await readdir(directory);
  const byVersion = new Map<number, { name: string; up?: string; down?: string }>();

  for (const fileName of entries) {
    if (!fileName.endsWith('.sql')) continue;
    const match = MIGRATION_FILE_PATTERN.exec(fileName);
    if (!match) {
      throw new Error(`Invalid migration file name "${fileName}". Expected NNNN_snake_name.up.sql or .down.sql`);
    }
    const [, versionText, name, direction] = match as unknown as [string, string, string, 'up' | 'down'];
    const version = Number(versionText);
    const entry = byVersion.get(version) ?? { name };
    if (entry.name !== name) {
      throw new Error(`Migration version ${versionText} is used by both "${entry.name}" and "${name}"`);
    }
    entry[direction] = await readFile(path.join(directory, fileName), 'utf8');
    byVersion.set(version, entry);
  }

  return [...byVersion.entries()]
    .sort(([a], [b]) => a - b)
    .map(([version, entry]) => {
      if (entry.up === undefined) {
        throw new Error(`Migration ${migrationLabel({ version, name: entry.name })} has no .up.sql file`);
      }
      return {
        version,
        name: entry.name,
        upSql: entry.up,
        downSql: entry.down ?? null,
        checksum: checksumSql(entry.up),
      };
    });
}

async function ensureMigrationsTable(db: Queryable): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version       integer PRIMARY KEY,
      name          text NOT NULL,
      checksum      text NOT NULL,
      applied_at    timestamptz NOT NULL DEFAULT now(),
      execution_ms  integer NOT NULL
    )
  `);
}

export async function getAppliedMigrations(db: Queryable): Promise<AppliedMigration[]> {
  const exists = await db.query<{ exists: boolean }>(
    `SELECT to_regclass('schema_migrations') IS NOT NULL AS exists`,
  );
  if (!exists.rows[0]?.exists) return [];

  const result = await db.query<AppliedMigration>(
    `SELECT version, name, checksum, applied_at AS "appliedAt"
       FROM schema_migrations
      ORDER BY version`,
  );
  return result.rows;
}

export function computeStatus(migrations: Migration[], applied: AppliedMigration[]): MigrationStatus {
  const filesByVersion = new Map(migrations.map((migration) => [migration.version, migration]));
  const appliedVersions = new Set(applied.map((row) => row.version));

  return {
    applied,
    pending: migrations.filter((migration) => !appliedVersions.has(migration.version)),
    modified: applied.filter((row) => {
      const file = filesByVersion.get(row.version);
      return file !== undefined && file.checksum !== row.checksum;
    }),
    missing: applied.filter((row) => !filesByVersion.has(row.version)),
  };
}

export async function getMigrationStatus(
  db: Queryable,
  migrations?: Migration[],
): Promise<MigrationStatus> {
  return computeStatus(migrations ?? (await loadMigrations()), await getAppliedMigrations(db));
}

function assertNoDrift(status: MigrationStatus): void {
  const problems = [
    ...status.modified.map((row) => `${migrationLabel(row)} was modified after being applied`),
    ...status.missing.map((row) => `${migrationLabel(row)} is applied but its file is missing`),
  ];
  if (problems.length > 0) {
    throw new Error(
      `Refusing to migrate: schema history does not match migration files:\n  - ${problems.join('\n  - ')}\n` +
        'Never edit applied migrations; add a new migration instead.',
    );
  }
}

/** Runs `work` on a dedicated client while holding the migration advisory lock. */
async function withMigrationLock<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    try {
      return await work(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {
        broken = true;
      });
    }
  } finally {
    client.release(broken);
  }
}

async function runInTransaction(client: pg.PoolClient, work: () => Promise<void>): Promise<void> {
  await client.query('BEGIN');
  try {
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export interface MigrateOptions {
  migrations?: Migration[];
  log?: MigrationLogger;
}

/** Applies all pending migrations in order. Returns the ones applied. */
export async function migrateUp(pool: pg.Pool, options: MigrateOptions = {}): Promise<Migration[]> {
  const log = options.log ?? (() => undefined);
  const migrations = options.migrations ?? (await loadMigrations());

  return withMigrationLock(pool, async (client) => {
    await ensureMigrationsTable(client);
    const status = computeStatus(migrations, await getAppliedMigrations(client));
    assertNoDrift(status);

    if (status.pending.length === 0) {
      log('Database schema is up to date.');
      return [];
    }

    for (const migration of status.pending) {
      const startedAt = performance.now();
      try {
        await runInTransaction(client, async () => {
          await client.query(migration.upSql);
          await client.query(
            `INSERT INTO schema_migrations (version, name, checksum, execution_ms)
             VALUES ($1, $2, $3, $4)`,
            [migration.version, migration.name, migration.checksum, Math.round(performance.now() - startedAt)],
          );
        });
      } catch (error) {
        throw new Error(
          `Migration ${migrationLabel(migration)} failed and was rolled back: ${(error as Error).message}`,
          { cause: error },
        );
      }
      log(`Applied ${migrationLabel(migration)} (${Math.round(performance.now() - startedAt)} ms)`);
    }
    return status.pending;
  });
}

export interface RollbackOptions extends MigrateOptions {
  /** Number of most recent migrations to roll back. Default 1. */
  steps?: number;
}

/** Rolls back the most recently applied migrations, newest first. */
export async function migrateDown(pool: pg.Pool, options: RollbackOptions = {}): Promise<Migration[]> {
  const log = options.log ?? (() => undefined);
  const steps = options.steps ?? 1;
  if (!Number.isInteger(steps) || steps < 1) throw new Error('steps must be a positive integer');
  const migrations = options.migrations ?? (await loadMigrations());

  return withMigrationLock(pool, async (client) => {
    const status = computeStatus(migrations, await getAppliedMigrations(client));
    assertNoDrift(status);

    const filesByVersion = new Map(migrations.map((migration) => [migration.version, migration]));
    const toRollBack = status.applied
      .slice(-steps)
      .reverse()
      .map((row) => filesByVersion.get(row.version)!);

    if (toRollBack.length === 0) {
      log('Nothing to roll back.');
      return [];
    }
    const withoutDown = toRollBack.filter((migration) => migration.downSql === null);
    if (withoutDown.length > 0) {
      throw new Error(`No .down.sql for: ${withoutDown.map(migrationLabel).join(', ')}. Nothing was rolled back.`);
    }

    for (const migration of toRollBack) {
      try {
        await runInTransaction(client, async () => {
          await client.query(migration.downSql!);
          await client.query('DELETE FROM schema_migrations WHERE version = $1', [migration.version]);
        });
      } catch (error) {
        throw new Error(
          `Rollback of ${migrationLabel(migration)} failed and was reverted: ${(error as Error).message}`,
          { cause: error },
        );
      }
      log(`Rolled back ${migrationLabel(migration)}`);
    }
    return toRollBack;
  });
}
