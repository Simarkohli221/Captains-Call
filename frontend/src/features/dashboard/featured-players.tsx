import { ErrorState, Skeleton } from '../../components/data-state';
import { ArrowRightIcon } from '../../components/icons';
import { Panel, SectionHeading, textLinkStyles } from '../../components/ui';
import type { PageResponse, PlayerSummary } from '../../lib/api-types';
import { formatInteger, formatSpan } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';

function Leaderboard({ title, sort, metric }: { title: string; sort: 'runs' | 'wickets'; metric: 'runs' | 'wickets' }) {
  const { data, error, loading, reload } = useApi<PageResponse<PlayerSummary>>(`/api/players?sort=${sort}&pageSize=5`);
  return (
    <Panel title={title} flush>
      {error && !data ? (
        <div className="p-4">
          <ErrorState error={error} onRetry={reload} compact />
        </div>
      ) : loading && !data ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : (
        <ol className="divide-y divide-line">
          {data?.data.map((player, index) => (
            <li key={player.id}>
              <Link
                to={`/players/${player.id}`}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-800/70 sm:px-5"
              >
                <span className="tabular w-5 font-mono text-xs text-ink-muted">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{player.name}</span>
                  <span className="block truncate text-xs text-ink-muted">
                    {player.country ?? 'No international team recorded'} · {formatInteger(player.matches)} matches ·{' '}
                    {formatSpan(player.firstMatchDate, player.lastMatchDate)}
                  </span>
                </span>
                <span className="tabular font-display text-2xl font-semibold text-ink">
                  {formatInteger(player[metric])}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export function FeaturedPlayers() {
  return (
    <section aria-labelledby="featured-players-heading" className="space-y-4">
      <SectionHeading
        id="featured-players-heading"
        title="Leaders"
        description="T20I and IPL combined, imported matches only: not official career figures."
        action={
          <Link to="/players" className={textLinkStyles}>
            All players <ArrowRightIcon className="size-4" />
          </Link>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Leaderboard title="Most runs" sort="runs" metric="runs" />
        <Leaderboard title="Most wickets" sort="wickets" metric="wickets" />
      </div>
    </section>
  );
}
