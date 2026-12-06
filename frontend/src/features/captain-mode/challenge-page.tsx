import { useCallback, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows, Skeleton } from '../../components/data-state';
import { ArrowLeftIcon } from '../../components/icons';
import { DataNote, buttonStyles } from '../../components/ui';
import type { DataResponse } from '../../lib/api-types';
import { formatDate } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { BowlerOptions } from './bowler-options';
import { CaptainVsYou } from './captain-comparison';
import { DecisionPanel, LockedDecision } from './decision-panel';
import { ReasoningCoach } from './reasoning-coach';
import { AtTheCrease, InningsProgress, Scoreboard } from './match-situation';
import { participantHeaders } from './participant';
import { ChallengeTags } from './situation';
import type { ChallengeDetail, Decision } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const back = (
  <Link to="/captain-mode" className="inline-flex items-center gap-1.5 text-sm text-ink-secondary hover:text-ink">
    <ArrowLeftIcon className="size-4" /> All challenges
  </Link>
);

export function ChallengePage({ id }: { id: string }) {
  const valid = UUID.test(id);
  const { data, error, reload } = useApi<DataResponse<ChallengeDetail>>(
    valid ? `/api/captain-mode/challenges/${id}` : null,
    participantHeaders(),
  );
  const challenge = data?.data;
  const [picked, setPicked] = useState<string | null>(null);
  const [justLocked, setJustLocked] = useState<Decision | null>(null);
  const [evaluated, setEvaluated] = useState(false);
  const markEvaluated = useCallback(() => setEvaluated(true), []);
  useDocumentTitle(challenge ? `${challenge.match.teamA} v ${challenge.match.teamB} · Captain Mode` : 'Captain Mode');

  if (!valid || error?.status === 404) {
    return (
      <div className="space-y-6">
        {back}
        <EmptyState
          title="Challenge not found"
          action={
            <Link to="/captain-mode" className={buttonStyles.secondary}>
              See all challenges
            </Link>
          }
        >
          This challenge doesn&rsquo;t exist. The link may be wrong or out of date.
        </EmptyState>
      </div>
    );
  }
  if (error && !challenge) {
    return (
      <div className="space-y-6">
        {back}
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (!challenge) {
    return (
      <div className="space-y-6" aria-busy>
        {back}
        <Skeleton className="h-40" />
        <LoadingRows rows={4} label="Loading challenge" />
      </div>
    );
  }

  const decision = justLocked ?? challenge.yourDecision;
  const locked = decision !== null;
  const selectedId = decision?.bowler.id ?? picked;
  const { match, situation } = challenge;
  const pickedCandidate = challenge.candidates.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="space-y-6">
      {back}

      <header className="space-y-3">
        <ChallengeTags situation={situation} />
        <h1 className="font-display text-3xl leading-none font-bold tracking-tight text-ink uppercase sm:text-5xl">
          {match.teamA} <span className="text-ink-muted">v</span> {match.teamB}
        </h1>
        <p className="text-sm text-ink-secondary">
          {match.competition ?? 'Competition not recorded'} · {formatDate(match.date)}
          {match.venue && ` · ${match.venue}`}
        </p>
        <p className="max-w-3xl border-l-2 border-pitch-400 pl-4 text-lg text-ink">
          You are captain of <strong className="font-semibold">{situation.bowlingTeam}</strong>. {situation.summary}.{' '}
          <strong className="font-semibold">Who bowls over {situation.overToBowl}?</strong>
        </p>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Scoreboard challenge={challenge} />
        <AtTheCrease challenge={challenge} />
      </div>
      <InningsProgress challenge={challenge} />

      <BowlerOptions challenge={challenge} selectedId={selectedId} locked={locked} onSelect={setPicked} />

      <div id="decision" className="scroll-mt-20">
        {decision ? (
          <div className="space-y-6">
            <LockedDecision decision={decision} />
            <div id="coach" className="scroll-mt-20">
              <ReasoningCoach decisionId={decision.id} onEvaluated={markEvaluated} />
            </div>
            <div className="scroll-mt-20">
              <CaptainVsYou key={decision.id} decisionId={decision.id} evaluated={evaluated} />
            </div>
          </div>
        ) : (
          <DecisionPanel challenge={challenge} selectedId={selectedId} onLocked={setJustLocked} onAlreadyLocked={reload} />
        )}
      </div>

      <DataNote>
        <p>
          Everything here is what was known before over {situation.overToBowl}:{' '}
          {challenge.cutoffRule.charAt(0).toLowerCase() + challenge.cutoffRule.slice(1)} Statistics as of{' '}
          {formatDate(challenge.statisticsAsOf)}, combining T20 internationals and IPL matches from Cricsheet (not official
          career figures). N/A means there is no data to calculate a figure from.
        </p>
      </DataNote>

      {!locked && pickedCandidate && (
        <div className="sticky bottom-0 z-20 -mx-4 border-t border-line bg-surface-900/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-sm text-ink-secondary">
              Bowler: <span className="font-semibold text-ink">{pickedCandidate.name}</span>
            </p>
            <a href="#decision" className={buttonStyles.primary}>
              Explain and lock
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
