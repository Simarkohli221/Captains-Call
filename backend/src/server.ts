import { createApp } from './app.js';
import { env } from './config/env.js';
import { closePool, describeConfiguredDatabase } from './db/pool.js';
import { getDatabaseDiagnostics } from './db/diagnostics.js';
import { SERVICE_NAME } from './config/service.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`[${SERVICE_NAME}] listening on port ${env.PORT} (${env.NODE_ENV})`);
  void logDatabaseStatus();
});

/**
 * Reports database connectivity and schema state at startup. Non-fatal:
 * the API keeps serving liveness checks while the database is unavailable,
 * and readiness reports the problem.
 */
async function logDatabaseStatus(): Promise<void> {
  const { database, migrations } = await getDatabaseDiagnostics();
  const target = describeConfiguredDatabase();

  if (database.status === 'not_configured') {
    console.warn('[db] DATABASE_URL is not set; running without PostgreSQL.');
    return;
  }
  if (database.status === 'down') {
    console.error(`[db] cannot connect to ${target}: ${database.error}`);
    return;
  }
  console.log(`[db] connected to ${target} (${database.latencyMs} ms)`);
  switch (migrations.status) {
    case 'up_to_date':
      console.log(`[db] schema up to date (${migrations.applied} migrations, latest ${migrations.latest ?? 'none'})`);
      break;
    case 'pending':
      console.warn(`[db] ${migrations.pending.length} pending migration(s): run "npm run db:migrate -w backend"`);
      break;
    case 'drift':
      console.error('[db] migration history does not match migration files:', migrations);
      break;
    case 'unknown':
      console.error(`[db] could not read migration status: ${migrations.error ?? 'unknown error'}`);
      break;
  }
}

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[${SERVICE_NAME}] port ${env.PORT} is already in use. Set PORT in backend/.env.`);
  } else {
    console.error(`[${SERVICE_NAME}] server error:`, error);
  }
  process.exit(1);
});

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[${SERVICE_NAME}] ${signal} received, shutting down gracefully`);

  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();

  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
