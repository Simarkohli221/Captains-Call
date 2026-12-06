import { useCallback } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '../../components/data-state';
import { MatchCard } from '../../components/match-card';
import { Pagination } from '../../components/pagination';
import { SelectField } from '../../components/form';
import { PageHeader, buttonStyles, cx } from '../../components/ui';
import type { MatchSummary, PageResponse } from '../../lib/api-types';
import { useSearchParams } from '../../lib/router';
import { useApi, withQuery } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { FILTER_KEYS, MatchFilters, type MatchFilterValues } from './match-filters';

const PAGE_SIZE = 18;

export function MatchCentrePage() {
  useDocumentTitle('Match Centre');
  const [params, setParams] = useSearchParams();

  const values = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) ?? ''])) as unknown as MatchFilterValues;
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const order = params.get('order') === 'asc' ? 'asc' : 'desc';
  const invalidRange = values.from !== '' && values.to !== '' && values.from > values.to;

  // An invalid date range would be rejected by the API: don't send it.
  const path = invalidRange
    ? null
    : withQuery('/api/matches', { ...values, page, pageSize: PAGE_SIZE, sort: 'date', order });
  const { data, error, loading, reload } = useApi<PageResponse<MatchSummary>>(path);

  const setFilter = useCallback(
    (key: keyof MatchFilterValues, value: string) => setParams({ [key]: value, page: null }),
    [setParams],
  );
  const reset = () => setParams({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, null])), page: null });
  const filtered = FILTER_KEYS.some((key) => values[key] !== '');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Match Centre"
        description="Every imported T20 international and IPL match, with full scorecards rebuilt from ball-by-ball data."
      />

      <MatchFilters values={values} onChange={setFilter} onReset={reset} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-ink-secondary" aria-live="polite">
          {data && !invalidRange
            ? `${data.pagination.total.toLocaleString('en-GB')} ${data.pagination.total === 1 ? 'match' : 'matches'}${filtered ? ' match your filters' : ''}`
            : ' '}
        </p>
        <div className="w-40">
          <SelectField label="Sort" value={order} onChange={(event) => setParams({ order: event.target.value, page: null })}>
            <option value="desc">Newest first</option>
            <option value="asc">Oldest first</option>
          </SelectField>
        </div>
      </div>

      {invalidRange ? (
        <EmptyState title="Check the date range">The “To” date is before the “From” date.</EmptyState>
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data ? (
        <LoadingRows rows={6} label="Loading matches" />
      ) : data.data.length === 0 && data.pagination.total > 0 ? (
        <EmptyState
          title="That page doesn’t exist"
          action={
            <button type="button" onClick={() => setParams({ page: null })} className={buttonStyles.secondary}>
              Go to the first page
            </button>
          }
        >
          There are {data.pagination.totalPages.toLocaleString('en-GB')} pages of results.
        </EmptyState>
      ) : data.data.length === 0 ? (
        <EmptyState
          title="No matches found"
          action={
            filtered && (
              <button type="button" onClick={reset} className={buttonStyles.secondary}>
                Clear filters
              </button>
            )
          }
        >
          Competition and team filters need an exact name. Pick one of the suggestions, or use Search for partial
          names.
        </EmptyState>
      ) : (
        <>
          {error && <ErrorState error={error} onRetry={reload} compact />}
          <ul className={cx('grid gap-3 sm:grid-cols-2 lg:grid-cols-3', loading && 'opacity-60 transition-opacity')}>
            {data.data.map((match) => (
              <li key={match.id}>
                <MatchCard match={match} />
              </li>
            ))}
          </ul>
          <Pagination
            pagination={data.pagination}
            itemLabel="matches"
            busy={loading}
            onPageChange={(next) => {
              setParams({ page: next === 1 ? null : String(next) });
              window.scrollTo({ top: 0 });
            }}
          />
        </>
      )}

      <p className="text-xs text-ink-muted">
        Source: Cricsheet. Coverage is not complete (for example, Afghanistan men&rsquo;s internationals are withheld), and
        match results are not stored.
      </p>
    </div>
  );
}
