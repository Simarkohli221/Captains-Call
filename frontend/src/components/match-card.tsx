import type { MatchSummary } from '../lib/api-types';
import { formatDate, formatLabel, genderLabel, statusLabel } from '../lib/format';
import { Link } from '../lib/router';
import { Tag } from './ui';

/**
 * One historical match. Shows only what the data holds: no result or score is
 * stored per match, so none is shown here.
 */
export function MatchCard({ match }: { match: MatchSummary }) {
  const gender = genderLabel(match.gender);
  const place = [match.venue, match.city].filter(Boolean).join(', ');
  return (
    <Link
      to={`/matches/${match.id}`}
      className="group block h-full rounded-lg border border-line bg-surface-900 p-4 transition-colors hover:border-line-strong hover:bg-surface-800/70"
    >
      <article className="flex h-full flex-col gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <time dateTime={match.date} className="tabular text-xs text-ink-muted">
            {formatDate(match.date)}
          </time>
          <div className="flex flex-wrap justify-end gap-1.5">
            {match.status === 'no_result' && <Tag tone="trophy">{statusLabel(match.status)}</Tag>}
            <Tag>{formatLabel(match.format)}</Tag>
            {gender && <Tag>{gender}</Tag>}
          </div>
        </div>

        <h3 className="font-display text-xl leading-tight font-semibold tracking-wide text-ink uppercase group-hover:text-pitch-300">
          {match.teamA}
          <span className="px-1.5 text-ink-muted normal-case">v</span>
          {match.teamB}
        </h3>

        <div className="mt-auto space-y-0.5 text-sm">
          <p className="truncate text-ink-secondary" title={match.competition ?? undefined}>
            {match.competition ?? <span className="text-ink-muted">Competition not recorded</span>}
          </p>
          {place && (
            <p className="truncate text-xs text-ink-muted" title={place}>
              {place}
            </p>
          )}
        </div>
      </article>
    </Link>
  );
}
