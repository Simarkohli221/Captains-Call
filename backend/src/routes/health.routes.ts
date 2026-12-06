import { Router } from 'express';
import { env } from '../config/env.js';
import { getDatabaseDiagnostics, type DatabaseDiagnostics } from '../db/diagnostics.js';
import { getPool } from '../db/pool.js';
import { SERVICE_NAME, SERVICE_VERSION } from '../config/service.js';

export const healthRouter = Router();

/**
 * Liveness: is the process up and serving requests?
 * Never touches external dependencies, so it stays fast and reliable for
 * platform health probes (Render, uptime monitors).
 */
healthRouter.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Ready when PostgreSQL is reachable AND the schema is fully migrated.
 * An unconfigured database is tolerated outside production so the app can
 * still be developed without PostgreSQL.
 */
function isReady({ database, migrations }: DatabaseDiagnostics): boolean {
  if (database.status === 'not_configured') return env.NODE_ENV !== 'production';
  return database.status === 'up' && migrations.status === 'up_to_date';
}

/** Readiness: can the service do useful work (dependencies reachable)? */
healthRouter.get('/ready', async (_req, res) => {
  const diagnostics = await getDatabaseDiagnostics();
  const ready = isReady(diagnostics);

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'degraded',
    service: SERVICE_NAME,
    checks: diagnostics,
    timestamp: new Date().toISOString(),
  });
});

/**
 * Database diagnostic: connectivity, server version and migration state.
 * Contains no credentials or row data.
 */
healthRouter.get('/db', async (_req, res) => {
  const diagnostics = await getDatabaseDiagnostics();
  let server: { version: string; database: string } | null = null;

  const pool = getPool();
  if (pool && diagnostics.database.status === 'up') {
    const result = await pool.query<{ version: string; database: string }>(
      `SELECT current_setting('server_version') AS version, current_database() AS database`,
    );
    server = result.rows[0] ?? null;
  }

  res.status(diagnostics.database.status === 'up' ? 200 : 503).json({
    ...diagnostics,
    server,
    timestamp: new Date().toISOString(),
  });
});
