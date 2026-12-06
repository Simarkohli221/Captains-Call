import { ErrorState, Skeleton } from '../../components/data-state';
import { SectionHeading } from '../../components/ui';
import { datasetLabel, formatDate, formatInteger, genderLabel } from '../../lib/format';
import type { DataResponse, Overview } from '../../lib/api-types';
import { useApi } from '../../lib/use-api';

const TILES: Array<{ key: 'matches' | 'players' | 'deliveries' | 'matchups'; label: string }> = [
  { key: 'matches', label: 'Matches' },
  { key: 'players', label: 'Players' },
  { key: 'deliveries', label: 'Deliveries' },
  { key: 'matchups', label: 'Batter v bowler matchups' },
];

/** Live counts from /api/overview: nothing here is hard-coded. */
export function OverviewStats() {
  const { data, error, loading, reload } = useApi<DataResponse<Overview>>('/api/overview');
  const overview = data?.data;
  const coverage = overview?.datasets
    .map((d) => `${formatInteger(d.matches)} ${[genderLabel(d.gender), datasetLabel(d.dataset)].filter(Boolean).join(' ')}`)
    .join(' · ');

  return (
    <section aria-labelledby="overview-heading" className="space-y-4">
      <SectionHeading
        id="overview-heading"
        title="The data behind every call"
        description={
          overview
            ? `Ball-by-ball records from ${formatDate(overview.firstMatchDate)} to ${formatDate(overview.lastMatchDate)}.`
            : 'Ball-by-ball historical records.'
        }
      />

      {error && !overview ? (
        <ErrorState error={error} onRetry={reload} compact />
      ) : (
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-4">
          {TILES.map((tile) => (
            <div key={tile.key} className="bg-surface-900 p-4 sm:p-5">
              <dt className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{tile.label}</dt>
              <dd className="mt-2">
                {loading && !overview ? (
                  <Skeleton className="h-9 w-24" />
                ) : (
                  <span className="tabular font-display text-3xl font-semibold text-ink sm:text-4xl">
                    {formatInteger(overview?.[tile.key])}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {coverage && (
        <p className="text-xs text-ink-muted">
          {coverage}. Cricsheet does not cover every T20 match ever played.
        </p>
      )}
    </section>
  );
}
