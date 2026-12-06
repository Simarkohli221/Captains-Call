import type pg from 'pg';

/**
 * Shared setup for PostgreSQL integration tests. They run against
 * TEST_DATABASE_URL, whose database name must end in "_test" because the
 * schema is dropped and rebuilt. Tests skip (not fail) when it is unset.
 *
 * Importing this module points the app's own pool (DATABASE_URL) at the test
 * database, so import it BEFORE dynamically importing application modules.
 */
export const TEST_URL = process.env.TEST_DATABASE_URL?.trim() || undefined;
export const skipReason: string | false = TEST_URL
  ? false
  : 'TEST_DATABASE_URL is not set; skipping PostgreSQL integration tests';

if (TEST_URL) {
  const dbName = decodeURIComponent(new URL(TEST_URL).pathname.slice(1));
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run destructive tests against database "${dbName}": its name must end with "_test".`);
  }
  process.env.DATABASE_URL = TEST_URL;
}
process.env.NODE_ENV = 'test';

/** Every table and view this project's migrations create. */
const KNOWN_RELATIONS = new Set([
  'schema_migrations', 'players', 'matches', 'deliveries', 'player_statistics', 'match_snapshots',
  'captain_decisions', 'decision_reasons', 'ai_evaluations', 'actual_decisions', 'evaluation_inputs',
  'delivery_wickets', 'match_players', 'player_matchups',
]);

/** Drops and recreates the public schema, refusing if it holds anything foreign. */
export async function resetTestDatabase(pool: pg.Pool): Promise<void> {
  const existing = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  const foreign = existing.rows.map((row) => row.table_name).filter((name) => !KNOWN_RELATIONS.has(name));
  if (foreign.length > 0) {
    throw new Error(
      `Refusing to reset the test database: it contains tables this project did not create (${foreign.join(', ')}).`,
    );
  }
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
}
