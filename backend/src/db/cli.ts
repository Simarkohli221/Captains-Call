/**
 * Database command-line tool.
 *
 *   npm run db:migrate             apply all pending migrations
 *   npm run db:rollback            roll back the latest migration
 *   npm run db:rollback -- --steps 2
 *   npm run db:status              list applied / pending migrations
 *   npm run db:check               verify connectivity, server version and schema state
 *
 * Reads DATABASE_URL from backend/.env (or the process environment).
 *
 * The production scripts (npm run db:migrate:prod, db:status:prod, db:check:prod)
 * read backend/.env.production instead and pass --production, which refuses any
 * local or test database (see production-target.ts).
 */
import { env } from '../config/env.js';
import { describeDatabaseError } from './errors.js';
import { closePool, describeConfiguredDatabase, requirePool } from './pool.js';
import { assertProductionTarget } from './production-target.js';
import { getMigrationStatus, migrateDown, migrateUp, migrationLabel, type MigrationStatus } from './migrator.js';

const log = (message: string) => console.log(`[db] ${message}`);

function parseSteps(args: string[]): number {
  const index = args.indexOf('--steps');
  if (index === -1) return 1;
  const steps = Number(args[index + 1]);
  if (!Number.isInteger(steps) || steps < 1) throw new Error('--steps must be a positive integer');
  return steps;
}

function printStatus(status: MigrationStatus): void {
  for (const row of status.applied) {
    const flag = status.modified.includes(row) ? '  MODIFIED' : status.missing.includes(row) ? '  FILE MISSING' : '';
    log(`  [applied] ${migrationLabel(row)}  ${row.appliedAt.toISOString()}${flag}`);
  }
  for (const migration of status.pending) log(`  [pending] ${migrationLabel(migration)}`);
  log(
    `${status.applied.length} applied, ${status.pending.length} pending` +
      (status.modified.length + status.missing.length > 0 ? ' — DRIFT DETECTED' : ''),
  );
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const production = argv.includes('--production');
  const [command = 'status', ...args] = argv.filter((arg) => arg !== '--production');
  if (production) {
    assertProductionTarget(env.DATABASE_URL, env.DATABASE_SSL);
  } else if (!env.DATABASE_URL) {
    console.error('[db] DATABASE_URL is not set. Copy backend/.env.example to backend/.env and configure it.');
    return 1;
  }
  const pool = requirePool();
  log(`Target: ${describeConfiguredDatabase()}${production ? ' (PRODUCTION)' : ''}`);

  switch (command) {
    case 'up':
    case 'migrate':
      await migrateUp(pool, { log });
      return 0;
    case 'down':
    case 'rollback':
      await migrateDown(pool, { log, steps: parseSteps(args) });
      return 0;
    case 'status':
      printStatus(await getMigrationStatus(pool));
      return 0;
    case 'check': {
      const info = await pool.query<{ version: string; database: string; user: string }>(
        `SELECT current_setting('server_version') AS version, current_database() AS database, current_user AS user`,
      );
      const row = info.rows[0]!;
      log(`Connected: PostgreSQL ${row.version}, database "${row.database}" as "${row.user}"`);
      const status = await getMigrationStatus(pool);
      printStatus(status);
      return status.pending.length + status.modified.length + status.missing.length === 0 ? 0 : 2;
    }
    default:
      console.error(`[db] Unknown command "${command}". Use: up | down [--steps N] | status | check`);
      return 1;
  }
}

main()
  .then(async (code) => {
    await closePool();
    process.exitCode = code;
  })
  .catch(async (error: unknown) => {
    console.error(`[db] ${error instanceof Error && !('code' in error) ? error.message : describeDatabaseError(error)}`);
    await closePool().catch(() => undefined);
    process.exitCode = 1;
  });
