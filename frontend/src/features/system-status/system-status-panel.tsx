import { StatusBadge, type StatusTone } from '../../components/status-badge';
import { useSystemStatus, type SystemStatus } from './use-system-status';
import type { DatabaseCheck, MigrationsCheck } from './types';

interface Row {
  label: string;
  tone: StatusTone;
  value: string;
  detail?: string;
}

function databaseRow(check: DatabaseCheck, migrations: MigrationsCheck): Row {
  switch (check.status) {
    case 'up':
      if (migrations.status === 'pending') {
        return { label: 'PostgreSQL', tone: 'neutral', value: 'Migrations pending', detail: `${migrations.pending.length} pending` };
      }
      if (migrations.status !== 'up_to_date') {
        return { label: 'PostgreSQL', tone: 'negative', value: 'Schema problem', detail: `migrations: ${migrations.status}` };
      }
      return {
        label: 'PostgreSQL',
        tone: 'positive',
        value: 'Connected',
        detail: `${check.latencyMs} ms · ${migrations.applied} migrations`,
      };
    case 'down':
      return { label: 'PostgreSQL', tone: 'negative', value: 'Unreachable', detail: check.error };
    case 'not_configured':
      return { label: 'PostgreSQL', tone: 'neutral', value: 'Not configured', detail: 'DATABASE_URL unset' };
  }
}

function buildRows(status: SystemStatus): Row[] {
  const frontend: Row = { label: 'Frontend', tone: 'positive', value: 'Running', detail: import.meta.env.MODE };

  if (status.state === 'loading') {
    return [
      frontend,
      { label: 'Backend API', tone: 'pending', value: 'Checking' },
      { label: 'PostgreSQL', tone: 'pending', value: 'Checking' },
    ];
  }
  if (status.state === 'offline') {
    return [
      frontend,
      { label: 'Backend API', tone: 'negative', value: 'Offline', detail: status.message },
      { label: 'PostgreSQL', tone: 'pending', value: 'Unknown' },
    ];
  }
  return [
    frontend,
    {
      label: 'Backend API',
      tone: 'positive',
      value: 'Healthy',
      detail: `v${status.liveness.version} · up ${status.liveness.uptimeSeconds}s`,
    },
    databaseRow(status.readiness.checks.database, status.readiness.checks.migrations),
  ];
}

const SUMMARY: Record<StatusTone, { text: string; dot: string }> = {
  positive: { text: 'All systems operational', dot: 'bg-pitch-400' },
  neutral: { text: 'Some services need attention', dot: 'bg-trophy-400' },
  negative: { text: 'A service is unavailable', dot: 'bg-leather-400' },
  pending: { text: 'Checking services…', dot: 'bg-ink-muted animate-pulse' },
};

function overall(rows: Row[]): StatusTone {
  for (const tone of ['negative', 'pending', 'neutral'] as const) if (rows.some((r) => r.tone === tone)) return tone;
  return 'positive';
}

/** Platform health: one summary line, with per-service detail on demand. */
export function SystemStatusPanel() {
  const { status, refresh } = useSystemStatus();
  const rows = buildRows(status);
  const summary = SUMMARY[overall(rows)];

  return (
    <details aria-label="System status" className="group rounded-lg border border-line bg-surface-900 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <span className="flex items-center gap-2.5 text-ink-secondary">
          <span aria-hidden className={`size-2 rounded-full ${summary.dot}`} />
          <span>
            <span className="text-ink">System status:</span> {summary.text}
          </span>
        </span>
        <span className="text-xs text-ink-muted group-open:hidden">Details</span>
        <span className="hidden text-xs text-ink-muted group-open:inline">Hide</span>
      </summary>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-xs text-ink-muted sm:px-5">
        <span>{status.state === 'loading' ? 'Running health checks…' : `Last checked ${status.checkedAt.toLocaleTimeString()}`}</span>
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-md border border-line-strong px-3 py-1.5 font-medium text-ink-secondary transition-colors hover:border-pitch-500 hover:text-ink"
        >
          Re-check
        </button>
      </div>

      <ul className="divide-y divide-line border-t border-line" aria-live="polite">
        {rows.map((row) => (
          <li key={row.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
            <span className="text-sm font-medium text-ink">{row.label}</span>
            <span className="flex min-w-0 items-center gap-3">
              {row.detail && (
                <span className="truncate font-mono text-xs text-ink-muted tabular" title={row.detail}>
                  {row.detail}
                </span>
              )}
              <StatusBadge tone={row.tone} label={row.value} />
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
