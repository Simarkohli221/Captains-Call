import type { ReactNode } from 'react';
import type { ApiError } from '../lib/api-client';
import { AlertIcon } from './icons';
import { buttonStyles, cx } from './ui';

/** Loading, error and empty states shared by every data view. */

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded bg-surface-800', className)} />;
}

export function LoadingRows({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2.5">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

function describe(error: ApiError): { title: string; detail: string } {
  if (error.code === 'NETWORK_ERROR' || error.code === 'UNREACHABLE') {
    return { title: 'The Captain’s Call API is unreachable', detail: 'Check that the backend is running, then try again.' };
  }
  if (error.code === 'DATABASE_UNAVAILABLE') {
    return { title: 'The statistics database is unavailable', detail: 'The API is up but cannot reach PostgreSQL.' };
  }
  if (error.status === 400) return { title: 'That request was not valid', detail: error.message };
  return { title: 'Something went wrong', detail: error.message };
}

export function ErrorState({ error, onRetry, compact }: { error: ApiError; onRetry?: () => void; compact?: boolean }) {
  const { title, detail } = describe(error);
  return (
    <div
      role="alert"
      className={cx(
        'flex flex-col items-start gap-3 rounded-lg border border-leather-400/30 bg-leather-950/40',
        compact ? 'p-4' : 'p-6',
      )}
    >
      <div className="flex items-start gap-3">
        <AlertIcon className="mt-0.5 size-5 shrink-0 text-leather-400" />
        <div>
          <p className="font-semibold text-ink">{title}</p>
          <p className="mt-1 text-sm text-ink-secondary">{detail}</p>
        </div>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className={buttonStyles.secondary}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold tracking-wide text-ink uppercase">{title}</p>
      {children && <div className="max-w-md text-sm text-ink-secondary">{children}</div>}
      {action}
    </div>
  );
}
