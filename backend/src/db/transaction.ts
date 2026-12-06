import type pg from 'pg';

/**
 * Runs `work` inside a single transaction on one pooled client.
 * Commits when `work` resolves, rolls back when it throws, and always
 * releases the client. Use whenever several related rows must be saved
 * atomically.
 */
export async function withTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection is broken: destroy it instead of returning it to the
      // pool, and surface the original error, which is more useful.
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
