import { EmptyState, ErrorState, LoadingRows, Skeleton } from '../../components/data-state';
import { ArrowLeftIcon } from '../../components/icons';
import { DataNote, Panel, Tag, buttonStyles } from '../../components/ui';
import type { DataResponse, MatchDetail } from '../../lib/api-types';
import { datasetLabel, formatDate, formatLabel, formatOvers, genderLabel, statusLabel } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { MatchInsights } from './match-insights';
import { InningsCard, inningsTitle } from './scorecard';

export function MatchDetailPage({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<DataResponse<MatchDetail>>(`/api/matches/${encodeURIComponent(id)}`);
  const detail = data?.data;
  useDocumentTitle(detail ? `${detail.match.teamA} v ${detail.match.teamB}` : 'Match');

  const back = (
    <Link to="/matches" className="inline-flex items-center gap-1.5 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeftIcon className="size-4" /> Match Centre
    </Link>
  );

  if (error && (error.status === 404 || error.status === 400)) {
    return (
      <div className="space-y-6">
        {back}
        <EmptyState
          title="Match not found"
          action={
            <Link to="/matches" className={buttonStyles.secondary}>
              Browse matches
            </Link>
          }
        >
          This match doesn&rsquo;t exist in the imported dataset. The link may be wrong or out of date.
        </EmptyState>
      </div>
    );
  }
  if (error && !detail) {
    return (
      <div className="space-y-6">
        {back}
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (loading || !detail) {
    return (
      <div className="space-y-6" aria-busy>
        {back}
        <Skeleton className="h-40" />
        <LoadingRows rows={4} label="Loading scorecard" />
      </div>
    );
  }

  const { match, squads, innings, scorecards } = detail;
  const gender = genderLabel(match.gender);
  const mainInnings = innings.filter((i) => !i.isSuperOver);

  return (
    <div className="space-y-6">
      {back}

      <header className="rounded-xl border border-line bg-surface-900 p-5 sm:p-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <Tag>{formatLabel(match.format)}</Tag>
          {gender && <Tag>{gender}</Tag>}
          <Tag tone={match.status === 'no_result' ? 'trophy' : 'neutral'}>{statusLabel(match.status)}</Tag>
        </div>
        <p className="mt-4 text-sm text-pitch-400">{match.competition ?? 'Competition not recorded'}</p>
        <h1 className="mt-1 font-display text-3xl leading-tight font-bold tracking-tight text-ink uppercase sm:text-5xl">
          {match.teamA} <span className="text-ink-muted normal-case">v</span> {match.teamB}
        </h1>

        {mainInnings.length > 0 && (
          <ul className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
            {mainInnings.map((i) => (
              <li key={i.innings}>
                <span className="block text-xs tracking-wider text-ink-muted uppercase">{i.battingTeam}</span>
                <span className="tabular font-display text-3xl font-semibold text-ink">
                  {i.runs}/{i.wickets}
                </span>
                <span className="tabular ml-1.5 text-sm text-ink-muted">({formatOvers(i.legalBalls)} ov)</span>
              </li>
            ))}
          </ul>
        )}

        <dl className="mt-6 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Date', <time key="d" dateTime={match.date}>{formatDate(match.date)}</time>],
            ['Venue', match.venue ?? 'Not recorded'],
            ['City', match.city ?? 'Not recorded'],
            ['Season', match.season ?? 'Not recorded'],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{label}</dt>
              <dd className="mt-0.5 text-ink-secondary">{value}</dd>
            </div>
          ))}
        </dl>
      </header>

      {innings.length === 0 ? (
        <EmptyState title="No ball-by-ball data">
          Cricsheet has no deliveries recorded for this match ({statusLabel(match.status).toLowerCase()}).
        </EmptyState>
      ) : (
        <>
          {innings.map((summary, index) => {
            const card = scorecards.find((c) => c.innings === summary.innings);
            if (!card) return null;
            const position = mainInnings.indexOf(summary);
            return (
              <InningsCard
                key={summary.innings}
                id={`innings-${summary.innings}`}
                title={inningsTitle(summary, position >= 0 ? position : index, innings)}
                summary={summary}
                card={card}
              />
            );
          })}
          {match.status === 'no_result' && mainInnings.length < 2 && (
            <p className="text-sm text-ink-muted">
              No result: only {mainInnings.length === 1 ? 'one innings has' : 'no innings have'} deliveries recorded.
            </p>
          )}
          <MatchInsights innings={innings} />
        </>
      )}

      <Panel title="Playing squads" subtitle="As listed in the source file, in batting order where they batted">
        {squads.length === 0 ? (
          <p className="text-sm text-ink-muted">Squads are not recorded for this match.</p>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2">
            {squads.map((squad) => (
              <div key={squad.team}>
                <h3 className="font-display text-base font-semibold tracking-wide text-ink uppercase">
                  {squad.team} <span className="text-sm font-normal text-ink-muted">({squad.players.length})</span>
                </h3>
                <ol className="mt-2 space-y-1">
                  {squad.players.map((p) => (
                    <li key={p.id} className="text-sm">
                      <Link to={`/players/${p.id}`} className="text-ink-secondary hover:text-pitch-300 hover:underline">
                        {p.nameInMatch}
                      </Link>
                      {p.name !== p.nameInMatch && <span className="text-xs text-ink-muted"> (now {p.name})</span>}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <DataNote>
        <p>
          Scorecards are rebuilt from {datasetLabel(match.source.dataset) ?? 'Cricsheet'} ball-by-ball records (Cricsheet
          match {match.source.matchId}). The result, toss, player of the match and fielders aren&rsquo;t stored. Rare
          penalty runs recorded outside individual deliveries aren&rsquo;t in these totals.
        </p>
      </DataNote>
    </div>
  );
}
