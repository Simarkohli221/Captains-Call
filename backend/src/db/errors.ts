/**
 * Translates low-level PostgreSQL / network errors into actionable messages.
 * Never includes credentials.
 */

interface PgLikeError {
  code?: string;
  message?: string;
}

const MESSAGES_BY_CODE: Record<string, string> = {
  ECONNREFUSED: 'PostgreSQL refused the connection. Is the server running on the host/port in DATABASE_URL?',
  ENOTFOUND: 'PostgreSQL host could not be resolved. Check the host in DATABASE_URL.',
  ETIMEDOUT: 'Timed out connecting to PostgreSQL. Check the host, port and firewall.',
  '28P01': 'PostgreSQL rejected the password for the user in DATABASE_URL.',
  '28000': 'PostgreSQL rejected the connection (no pg_hba.conf entry or role cannot log in).',
  '3D000': 'The database named in DATABASE_URL does not exist. Run scripts/setup-local-db.ps1.',
  '42501': 'The database role lacks permission for this operation.',
  '57P03': 'PostgreSQL is starting up or shutting down; retry shortly.',
  '53300': 'PostgreSQL has too many connections.',
};

export function describeDatabaseError(error: unknown): string {
  const pgError = (error ?? {}) as PgLikeError;
  const message = pgError.message ?? String(error);

  if (pgError.code && MESSAGES_BY_CODE[pgError.code]) {
    return MESSAGES_BY_CODE[pgError.code]!;
  }
  if (/timeout/i.test(message)) return MESSAGES_BY_CODE.ETIMEDOUT!;
  if (/self[- ]signed certificate|SSL/i.test(message)) {
    return `TLS problem connecting to PostgreSQL (${message}). Check DATABASE_SSL.`;
  }
  // AggregateError (e.g. IPv4 + IPv6 both refused) carries the code on the inner errors.
  if (error instanceof AggregateError) {
    return describeDatabaseError(error.errors[0]);
  }
  return message;
}

/** Removes the password from a connection string so it can be logged safely. */
export function redactConnectionString(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    if (url.password) url.password = '***';
    return url.toString();
  } catch {
    return '<unparseable connection string>';
  }
}
