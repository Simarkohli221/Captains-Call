/**
 * Guard for commands that are meant to run against the PRODUCTION database
 * (the `*:prod` npm scripts pass `--production`).
 *
 * It refuses any connection string that could be the local development or
 * test database, so a production migration or challenge generation can never
 * land on the local database by accident (for example because a shell still
 * has a local DATABASE_URL exported). It never prints the password.
 */

const LOCAL_HOSTNAMES = new Set(['localhost', '0.0.0.0', '::', '::1', 'host.docker.internal']);
const TLS_SSLMODES = new Set(['require', 'verify-ca', 'verify-full']);

export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === '' ||
    LOCAL_HOSTNAMES.has(host) ||
    host.startsWith('127.') ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  );
}

/** Returns the reasons `connectionString` is not acceptable as a production target (empty when it is). */
export function productionTargetProblems(connectionString: string | undefined, sslEnabled: boolean): string[] {
  if (!connectionString) return ['DATABASE_URL is not set (expected in backend/.env.production)'];
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return ['DATABASE_URL is not a valid URL'];
  }
  const problems: string[] = [];
  if (url.searchParams.has('host')) {
    problems.push('a "host" query parameter (socket or override) is a local address; production must be a hosted database');
  } else if (isLocalHostname(url.hostname)) {
    problems.push(`host "${url.hostname || '(socket)'}" is a local address; production must be a hosted database`);
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database.endsWith('_test')) {
    problems.push(`database "${database}" is a test database`);
  }
  const sslmode = url.searchParams.get('sslmode');
  if (!sslEnabled && !(sslmode && TLS_SSLMODES.has(sslmode))) {
    problems.push('TLS is not enabled: add ?sslmode=require to DATABASE_URL or set DATABASE_SSL=true');
  }
  return problems;
}

export function assertProductionTarget(connectionString: string | undefined, sslEnabled: boolean): void {
  const problems = productionTargetProblems(connectionString, sslEnabled);
  if (problems.length > 0) {
    throw new Error(`Refusing to run a --production command:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
