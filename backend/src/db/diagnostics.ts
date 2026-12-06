import { describeDatabaseError } from './errors.js';
import { getMigrationStatus, migrationLabel } from './migrator.js';
import { checkDatabase, getPool, type DatabaseHealth } from './pool.js';

export type MigrationsHealth =
  | { status: 'up_to_date'; applied: number; latest: string | null }
  | { status: 'pending'; applied: number; pending: string[] }
  | { status: 'drift'; applied: number; modified: string[]; missing: string[] }
  | { status: 'unknown'; error?: string };

export interface DatabaseDiagnostics {
  database: DatabaseHealth;
  migrations: MigrationsHealth;
}

/** Connectivity plus schema state, shared by readiness, /api/health/db and startup logs. */
export async function getDatabaseDiagnostics(): Promise<DatabaseDiagnostics> {
  const database = await checkDatabase();
  const pool = getPool();
  if (database.status !== 'up' || !pool) {
    return { database, migrations: { status: 'unknown' } };
  }

  try {
    const status = await getMigrationStatus(pool);
    const applied = status.applied.length;
    let migrations: MigrationsHealth;
    if (status.modified.length > 0 || status.missing.length > 0) {
      migrations = {
        status: 'drift',
        applied,
        modified: status.modified.map(migrationLabel),
        missing: status.missing.map(migrationLabel),
      };
    } else if (status.pending.length > 0) {
      migrations = { status: 'pending', applied, pending: status.pending.map(migrationLabel) };
    } else {
      const latest = status.applied.at(-1);
      migrations = { status: 'up_to_date', applied, latest: latest ? migrationLabel(latest) : null };
    }
    return { database, migrations };
  } catch (error) {
    return { database, migrations: { status: 'unknown', error: describeDatabaseError(error) } };
  }
}
