import { ErrorState, Skeleton } from '../../components/data-state';
import { ArrowRightIcon } from '../../components/icons';
import { SectionHeading, Tag, textLinkStyles } from '../../components/ui';
import type { MatchSummary, PageResponse } from '../../lib/api-types';
import { formatDate, formatLabel, statusLabel } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';

/** The most recent matches in the imported dataset, as a scannable list. Historical, never live. */
export function FeaturedMatches() {
  const { data, error, loading, reload } = useApi<PageResponse<MatchSummary>>('/api/matches?pageSize=6&sort=date');

  return (
    <section aria-labelledby="featured-matches-heading" className="space-y-4">
      <SectionHeading
        id="featured-matches-heading"
        title="Latest matches"
        description="The most recent completed matches in the dataset."
        action={
          <Link to="/matches" className={textLinkStyles}>
            All matches <ArrowRightIcon className="size-4" />
          </Link>
        }
      />

      {error && !data ? (
        <ErrorState error={error} onRetry={reload} compact />
      ) : loading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface-900">
          {data?.data.map((match) => (
            <li key={match.id}>
              <Link
                to={`/matches/${match.id}`}
                className="group flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-surface-800/70 sm:flex-nowrap sm:px-5"
              >
                <time dateTime={match.date} className="tabular w-24 shrink-0 text-xs text-ink-muted">
                  {formatDate(match.date)}
                </time>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">
                    {match.teamA} <span className="text-ink-muted">v</span> {match.teamB}
                  </span>
                  <span className="block truncate text-xs text-ink-muted">
                    {[match.competition, match.venue].filter(Boolean).join(' · ') || 'Competition not recorded'}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {match.status === 'no_result' && <Tag tone="trophy">{statusLabel(match.status)}</Tag>}
                  <Tag>{formatLabel(match.format)}</Tag>
                  <ArrowRightIcon className="hidden size-4 text-ink-muted group-hover:text-pitch-300 sm:block" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
