import { EmptyState, ErrorState, Skeleton } from '../../components/data-state';
import { ArrowRightIcon } from '../../components/icons';
import { PageHeader, Tag } from '../../components/ui';
import type { PageResponse } from '../../lib/api-types';
import { formatDate } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { participantHeaders } from './participant';
import { ChallengeTags, inningsLabel, scoreLine } from './situation';
import type { ChallengeSummary } from './types';

function ChallengeCard({ challenge }: { challenge: ChallengeSummary }) {
  const { match, situation } = challenge;
  const { score, overs } = scoreLine(situation);
  return (
    <li>
      <Link
        to={`/captain-mode/${challenge.id}`}
        className="group flex h-full flex-col gap-4 rounded-lg border border-line bg-surface-900 p-4 transition-colors hover:border-pitch-600 sm:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <ChallengeTags situation={situation} />
          {challenge.submitted && <Tag tone="pitch">Locked</Tag>}
        </div>
        <div>
          <h2 className="font-display text-xl leading-tight font-bold tracking-wide text-ink uppercase">
            {match.teamA} <span className="text-ink-muted">v</span> {match.teamB}
          </h2>
          <p className="mt-0.5 truncate text-xs text-ink-muted" title={match.competition ?? undefined}>
            {match.competition ?? 'Competition not recorded'} · {formatDate(match.date)}
          </p>
        </div>
        <div className="border-t border-line pt-4">
          <p className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            {inningsLabel(situation)} · before over {situation.overToBowl}
          </p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <span className="tabular font-display text-3xl font-semibold text-ink">{score}</span>
            <span className="text-sm text-ink-secondary">
              {situation.battingTeam} {overs}
            </span>
          </p>
          {situation.requiredRuns !== null && (
            <p className="mt-1 text-sm text-trophy-400">
              Need {situation.requiredRuns} from {situation.remainingBalls}
            </p>
          )}
        </div>
        <div className="mt-auto flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 text-ink-muted">
            You captain <span className="text-ink-secondary">{situation.bowlingTeam}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-semibold whitespace-nowrap text-pitch-400 group-hover:text-pitch-300">
            {challenge.submitted ? 'Review' : 'Make the call'} <ArrowRightIcon className="size-4" />
          </span>
        </div>
      </Link>
    </li>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="w-full max-w-56 min-w-40 space-y-1.5">
      <p className="tabular text-sm text-ink-secondary">
        <span className="font-display text-2xl font-semibold text-ink">{done}</span> of {total} decided
      </p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-surface-700"
        role="progressbar"
        aria-label="Challenges decided"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div className="h-full rounded-full bg-pitch-400" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

export function ChallengeListPage() {
  useDocumentTitle('Captain Mode');
  const { data, error, reload } = useApi<PageResponse<ChallengeSummary>>('/api/captain-mode/challenges?pageSize=50', participantHeaders());
  const challenges = data?.data;
  const done = challenges?.filter((c) => c.submitted).length ?? 0;
  const rules = new Map(challenges?.map((c) => [c.situation.pressure.level, c.situation.pressure.rule]));

  return (
    <div className="space-y-8">
      <PageHeader
        title="Captain Mode"
        description="Real moments from historical T20 matches, frozen just before an over. Choose who bowls it and explain why: you are judged on your reasoning, never on what happened next."
        actions={challenges && challenges.length > 0 ? <Progress done={done} total={challenges.length} /> : undefined}
      />

      {error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !challenges ? (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy aria-label="Loading challenges">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-64" />
            </li>
          ))}
        </ul>
      ) : challenges.length === 0 ? (
        <EmptyState title="No challenges yet">
          No historical decision points have been generated. Run <code className="font-mono">npm run captain-mode -- generate</code>{' '}
          in the backend.
        </EmptyState>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {challenges.map((challenge) => (
            <ChallengeCard key={challenge.id} challenge={challenge} />
          ))}
        </ul>
      )}

      <div className="space-y-1.5 text-xs text-ink-muted">
        <p>
          You see only what the captain knew before the over: no result, no later deliveries, and statistics from matches
          before that day. The real captain&rsquo;s choice stays hidden until your reasoning has been evaluated.
        </p>
        {rules.size > 0 && (
          <p>
            Pressure levels follow fixed rules.{' '}
            {[...rules.entries()].map(([level, rule]) => (
              <span key={level}>
                <span className="text-ink-secondary capitalize">{level}:</span> {rule}{' '}
              </span>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}
