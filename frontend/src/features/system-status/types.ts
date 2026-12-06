/** Mirrors backend/src/routes/health.routes.ts response shapes. */

export interface LivenessResponse {
  status: 'ok';
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

export type DatabaseCheck =
  | { status: 'up'; latencyMs: number }
  | { status: 'down'; latencyMs: number; error: string }
  | { status: 'not_configured' };

export type MigrationsCheck =
  | { status: 'up_to_date'; applied: number; latest: string | null }
  | { status: 'pending'; applied: number; pending: string[] }
  | { status: 'drift'; applied: number; modified: string[]; missing: string[] }
  | { status: 'unknown'; error?: string };

export interface ReadinessResponse {
  status: 'ready' | 'degraded';
  service: string;
  checks: { database: DatabaseCheck; migrations: MigrationsCheck };
  timestamp: string;
}
