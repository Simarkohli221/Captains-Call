import { useCallback } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '../../components/data-state';
import { DebouncedInput, SelectField } from '../../components/form';
import { Pagination } from '../../components/pagination';
import { PageHeader, buttonStyles, cx } from '../../components/ui';
import type { PageResponse, PlayerSummary } from '../../lib/api-types';
import { formatInteger, formatSpan } from '../../lib/format';
import { Link, useSearchParams } from '../../lib/router';
import { useApi, withQuery } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';

const PAGE_SIZE = 25;
const SORTS = [
  { value: 'matches', label: 'Most matches' },
  { value: 'runs', label: 'Most runs' },
  { value: 'wickets', label: 'Most wickets' },
  { value: 'lastMatchDate', label: 'Most recent' },
  { value: 'name', label: 'Name (A–Z)' },
] as const;

export function PlayerDirectoryPage() {
  useDocumentTitle('Player Intelligence');
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const sortParam = params.get('sort');
  const sort = SORTS.some((s) => s.value === sortParam) ? (sortParam as string) : 'matches';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const { data, error, loading, reload } = useApi<PageResponse<PlayerSummary>>(
    withQuery('/api/players', { search, sort, page, pageSize: PAGE_SIZE }),
  );
  const setSearch = useCallback((value: string) => setParams({ search: value, page: null }), [setParams]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Player Intelligence"
        description="Batting, bowling, death-over and matchup records for every player in the imported T20 matches."
      />

      <div className="grid gap-4 rounded-lg border border-line bg-surface-900 p-4 sm:grid-cols-[1fr_220px] sm:p-5">
        <DebouncedInput
          label="Search players"
          search
          placeholder="e.g. Kohli, Mandhana, Rashid Khan"
          value={search}
          minLength={2}
          onCommit={setSearch}
          hint="Names as recorded by Cricsheet, often initials plus surname (e.g. V Kohli)."
        />
        <SelectField label="Sort by" value={sort} onChange={(event) => setParams({ sort: event.target.value, page: null })}>
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </SelectField>
      </div>

      {error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data ? (
        <LoadingRows rows={8} label="Loading players" />
      ) : data.data.length === 0 && data.pagination.total > 0 ? (
        <EmptyState
          title="That page doesn’t exist"
          action={
            <button type="button" className={buttonStyles.secondary} onClick={() => setParams({ page: null })}>
              Go to the first page
            </button>
          }
        />
      ) : data.data.length === 0 ? (
        <EmptyState title="No players found">
          No player name contains &ldquo;{search}&rdquo;. Try a surname only. Cricsheet usually records initials plus
          surname.
        </EmptyState>
      ) : (
        <>
          <div className={cx('overflow-hidden rounded-lg border border-line bg-surface-900', loading && 'opacity-60')}>
            <table className="w-full text-sm">
              <caption className="sr-only">Players</caption>
              <thead className="border-b border-line">
                <tr className="text-[11px] tracking-wider text-ink-muted uppercase">
                  <th scope="col" className="px-4 py-2.5 text-left font-semibold sm:pl-5">
                    Player
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 text-right font-semibold sm:table-cell">
                    Span
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                    Mat
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                    Runs
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold sm:pr-5">
                    Wkts
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.data.map((player) => (
                  <tr key={player.id} className="transition-colors hover:bg-surface-800/60">
                    <td className="max-w-0 px-4 py-3 sm:pl-5">
                      <Link
                        to={`/players/${player.id}`}
                        className="block truncate font-medium text-ink hover:text-pitch-300"
                      >
                        {player.name}
                      </Link>
                      <span className="block truncate text-xs text-ink-muted">
                        {player.country ?? 'No international team recorded'}
                      </span>
                    </td>
                    <td className="tabular hidden px-3 py-3 text-right text-ink-muted sm:table-cell">
                      {formatSpan(player.firstMatchDate, player.lastMatchDate)}
                    </td>
                    <td className="tabular px-3 py-3 text-right text-ink-secondary">{formatInteger(player.matches)}</td>
                    <td className={cx('tabular px-3 py-3 text-right', sort === 'runs' ? 'font-semibold text-ink' : 'text-ink-secondary')}>
                      {formatInteger(player.runs)}
                    </td>
                    <td
                      className={cx(
                        'tabular px-3 py-3 text-right sm:pr-5',
                        sort === 'wickets' ? 'font-semibold text-ink' : 'text-ink-secondary',
                      )}
                    >
                      {formatInteger(player.wickets)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            pagination={data.pagination}
            itemLabel="players"
            busy={loading}
            onPageChange={(next) => {
              setParams({ page: next === 1 ? null : String(next) });
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      )}

      <p className="text-xs text-ink-muted">
        T20 internationals and IPL matches from Cricsheet, combined into one record per player. Not official career totals.
      </p>
    </div>
  );
}
