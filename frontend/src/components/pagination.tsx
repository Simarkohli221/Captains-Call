import type { Pagination as PaginationInfo } from '../lib/api-types';
import { formatInteger } from '../lib/format';
import { ArrowLeftIcon, ArrowRightIcon } from './icons';
import { cx } from './ui';

const pageButton =
  'inline-flex min-h-10 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm font-medium text-ink-secondary transition-colors hover:border-pitch-500 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-line-strong disabled:hover:text-ink-secondary';

export function Pagination({
  pagination,
  onPageChange,
  itemLabel,
  busy,
}: {
  pagination: PaginationInfo;
  onPageChange: (page: number) => void;
  itemLabel: string;
  busy?: boolean;
}) {
  const { page, pageSize, total, totalPages } = pagination;
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3">
      <p className="tabular text-sm text-ink-muted" aria-live="polite">
        {formatInteger(first)}–{formatInteger(last)} of {formatInteger(total)} {itemLabel}
      </p>
      <div className={cx('flex items-center gap-2', busy && 'opacity-60')}>
        <button
          type="button"
          className={pageButton}
          disabled={page <= 1 || busy}
          onClick={() => onPageChange(page - 1)}
        >
          <ArrowLeftIcon className="size-4" />
          Previous
        </button>
        <span className="tabular px-1 text-sm text-ink-secondary">
          {formatInteger(page)} / {formatInteger(Math.max(totalPages, 1))}
        </span>
        <button
          type="button"
          className={pageButton}
          disabled={page >= totalPages || busy}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ArrowRightIcon className="size-4" />
        </button>
      </div>
    </nav>
  );
}
