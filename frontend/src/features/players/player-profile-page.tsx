import { EmptyState, ErrorState, LoadingRows, Skeleton } from '../../components/data-state';
import { ArrowLeftIcon } from '../../components/icons';
import { DataNote, Tag, buttonStyles } from '../../components/ui';
import type { DataResponse, PlayerDetail, PlayerStatistics } from '../../lib/api-types';
import { formatDate, formatInteger } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { MatchupsPanel } from './matchups-panel';
import { RecentFormPanel } from './recent-form-panel';
import { BattingPanel, BowlingPanel, DeathOversPanel } from './stat-panels';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ProfileFact({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{label}</dt>
      <dd className={value ? 'mt-0.5 text-ink-secondary' : 'mt-0.5 text-ink-muted'}>{value ?? 'Not available'}</dd>
    </div>
  );
}

function NotFound() {
  return (
    <EmptyState
      title="Player not found"
      action={
        <Link to="/players" className={buttonStyles.secondary}>
          Search players
        </Link>
      }
    >
      This player isn&rsquo;t in the imported dataset. The link may be wrong or out of date.
    </EmptyState>
  );
}

export function PlayerProfilePage({ id }: { id: string }) {
  const valid = UUID.test(id);
  const player = useApi<DataResponse<PlayerDetail>>(valid ? `/api/players/${id}` : null);
  const stats = useApi<DataResponse<PlayerStatistics>>(valid ? `/api/players/${id}/statistics` : null);
  const detail = player.data?.data;
  const statistics = stats.data?.data;
  useDocumentTitle(detail?.name ?? 'Player');

  const back = (
    <Link to="/players" className="inline-flex items-center gap-1.5 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeftIcon className="size-4" /> All players
    </Link>
  );

  if (!valid || player.error?.status === 404) {
    return (
      <div className="space-y-6">
        {back}
        <NotFound />
      </div>
    );
  }
  if (player.error && !detail) {
    return (
      <div className="space-y-6">
        {back}
        <ErrorState error={player.error} onRetry={player.reload} />
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="space-y-6" aria-busy>
        {back}
        <Skeleton className="h-44" />
        <LoadingRows rows={3} label="Loading player" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {back}

      <header className="rounded-xl border border-line bg-surface-900 p-5 sm:p-8">
        <div className="flex flex-wrap items-center gap-1.5">
          {detail.country ? <Tag>{detail.country}</Tag> : <Tag tone="outline">No international team recorded</Tag>}
        </div>
        <h1 className="mt-3 font-display text-4xl leading-none font-bold tracking-tight text-ink uppercase sm:text-6xl">
          {detail.name}
        </h1>
        <div className="mt-5 flex flex-wrap gap-x-10 gap-y-4">
          <div>
            <span className="block text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Matches</span>
            <span className="tabular font-display text-3xl font-semibold text-ink">{formatInteger(detail.matches)}</span>
          </div>
          <div>
            <span className="block text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Runs</span>
            <span className="tabular font-display text-3xl font-semibold text-ink">{formatInteger(detail.runs)}</span>
          </div>
          <div>
            <span className="block text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Wickets</span>
            <span className="tabular font-display text-3xl font-semibold text-ink">{formatInteger(detail.wickets)}</span>
          </div>
        </div>
        <dl className="mt-6 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <ProfileFact label="First match in data" value={detail.firstMatchDate ? formatDate(detail.firstMatchDate) : null} />
          <ProfileFact label="Latest match in data" value={detail.lastMatchDate ? formatDate(detail.lastMatchDate) : null} />
          {detail.playingRole && <ProfileFact label="Playing role" value={detail.playingRole} />}
          {(detail.battingStyle ?? detail.bowlingStyle) && (
            <ProfileFact label="Batting / bowling style" value={detail.battingStyle ?? detail.bowlingStyle} />
          )}
        </dl>
      </header>

      <DataNote>
        <p>
          These are <strong className="font-semibold text-ink">T20 statistics from imported Cricsheet matches</strong>, not
          official career totals. T20 internationals and IPL matches are combined, and super overs are excluded.
        </p>
      </DataNote>

      {stats.error?.code === 'STATISTICS_NOT_FOUND' ? (
        <EmptyState title="No statistics yet">Statistics have not been computed for this player.</EmptyState>
      ) : stats.error && !statistics ? (
        <ErrorState error={stats.error} onRetry={stats.reload} />
      ) : !statistics ? (
        <LoadingRows rows={4} label="Loading statistics" />
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <BattingPanel batting={statistics.batting} />
            <BowlingPanel bowling={statistics.bowling} />
          </div>
          <DeathOversPanel death={statistics.deathOvers} bowling={statistics.bowling} />
          <RecentFormPanel form={statistics.recentForm} />
          <MatchupsPanel
            playerId={id}
            bats={statistics.batting.ballsFaced > 0}
            bowls={statistics.bowling.balls > 0}
          />
        </>
      )}
    </div>
  );
}
