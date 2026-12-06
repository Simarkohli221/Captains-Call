import { EmptyState, ErrorState, Skeleton } from '../../components/data-state';
import { ArrowRightIcon } from '../../components/icons';
import { DataNote, PageHeader, Panel, Stat, StatGrid, Tag, buttonStyles, cx } from '../../components/ui';
import type { DataResponse } from '../../lib/api-types';
import { formatTimestampDate } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { useDocumentTitle } from '../../lib/use-document-title';
import { participantHeaders } from '../captain-mode/participant';
import { ComparisonHistory, DecisionHistory } from './decision-history';
import { ProgressionChart } from './progression-chart';
import type { CricketIqSummary, DimensionKey, IqStatus } from './types';

const STATUS: Record<IqStatus, { label: string; tone: 'pitch' | 'trophy' | 'outline' | 'neutral' }> = {
  no_evaluations: { label: 'No evaluations yet', tone: 'outline' },
  insufficient: { label: 'Not enough decisions', tone: 'outline' },
  provisional: { label: 'Provisional', tone: 'trophy' },
  medium: { label: 'Medium confidence', tone: 'pitch' },
  high: { label: 'High confidence', tone: 'pitch' },
};

/** The methodology is collapsed by default: open it when linked to. */
const openMethodology = () => {
  const el = document.getElementById('methodology');
  if (el instanceof HTMLDetailsElement) el.open = true;
};

const fmt = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? 'N/A' : v.toFixed(digits));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function IqHeadline({ summary }: { summary: CricketIqSummary }) {
  const { cricketIq: iq, methodology: m } = summary;
  const status = STATUS[iq.status];
  const shown = iq.score !== null;
  return (
    <section
      aria-labelledby="iq-heading"
      className="rounded-xl border border-line bg-surface-900 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 space-y-2">
          <h2 id="iq-heading" className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            Your Cricket IQ
          </h2>
          {shown ? (
            <p className="flex items-baseline gap-2">
              <span className="tabular font-display text-6xl leading-none font-bold text-ink sm:text-7xl">{iq.score}</span>
              <span className="text-sm text-ink-muted">out of {m.maxScore}</span>
            </p>
          ) : (
            <p className="font-display text-3xl leading-tight font-bold tracking-wide text-ink-muted uppercase">Not yet rated</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Tag tone={status.tone}>{status.label}</Tag>
            <span className="text-xs text-ink-muted">
              Based on {plural(iq.evaluatedDecisions, 'evaluated decision')}
            </span>
          </div>
        </div>
        <div className="max-w-sm min-w-0 text-sm text-ink-secondary">
          {shown ? (
            <p>
              With {plural(iq.evaluatedDecisions, 'decision')}, the highest Cricket IQ possible is{' '}
              <strong className="tabular font-semibold text-ink">{iq.ceiling}</strong>. It rises towards 100 as more of your decisions
              are evaluated, because the neutral starting point of {m.neutralPrior} carries less weight.
            </p>
          ) : (
            <p>
              A Cricket IQ needs at least {m.minimumDecisions} evaluated decisions.{' '}
              {iq.decisionsNeeded > 0 && (
                <strong className="font-semibold text-ink">
                  {iq.decisionsNeeded} more {iq.decisionsNeeded === 1 ? 'is' : 'are'} needed.
                </strong>
              )}
            </p>
          )}
          <p className="mt-2 text-xs text-ink-muted">
            Recalculated each time a decision is evaluated. It can go up or down: it is not a points total.{' '}
            <a href="#methodology" onClick={openMethodology} className="text-pitch-300 hover:underline">
              How it is calculated
            </a>
          </p>
        </div>
      </div>
      {!shown && (
        <div
          className="mt-5 flex gap-1.5"
          role="progressbar"
          aria-label="Evaluated decisions towards a Cricket IQ"
          aria-valuemin={0}
          aria-valuemax={m.minimumDecisions}
          aria-valuenow={Math.min(iq.evaluatedDecisions, m.minimumDecisions)}
        >
          {Array.from({ length: m.minimumDecisions }, (_, i) => (
            <span key={i} className={cx('h-2 flex-1 rounded-full', i < iq.evaluatedDecisions ? 'bg-pitch-500' : 'bg-surface-700')} />
          ))}
        </div>
      )}
    </section>
  );
}

function Counts({ summary }: { summary: CricketIqSummary }) {
  const { counts, cricketIq } = summary;
  const sd = cricketIq.components?.standardDeviation;
  return (
    <Panel title="Your decisions" subtitle="Only evaluated decisions count towards the Cricket IQ.">
      <StatGrid className="lg:grid-cols-5">
        <Stat label="Attempted" value={String(counts.attempted)} hint="Locked decisions" />
        <Stat label="Evaluated" value={String(counts.evaluated)} hint="In the IQ" />
        <Stat label="Awaiting evaluation" value={String(counts.awaitingEvaluation)} hint="Not counted yet" />
        <Stat
          label="Average reasoning"
          value={summary.averageReasoningScore === null ? 'N/A' : fmt(summary.averageReasoningScore)}
          hint="Out of 100"
        />
        <Stat
          label="Consistency (SD)"
          value={counts.evaluated >= 2 && sd !== undefined ? fmt(sd) : 'N/A'}
          hint={counts.evaluated >= 2 ? 'Lower is steadier' : 'Needs two evaluations'}
        />
      </StatGrid>
      {counts.otherRubricEvaluations > 0 && (
        <DataNote className="mt-4">
          {plural(counts.otherRubricEvaluations, 'evaluation')} used an older rubric and{' '}
          {counts.otherRubricEvaluations === 1 ? 'is' : 'are'} not included. Only rubric {summary.methodology.rubricVersion}{' '}
          evaluations are combined, so every score is measured the same way.
        </DataNote>
      )}
    </Panel>
  );
}

function Dimensions({ summary }: { summary: CricketIqSummary }) {
  const { areas } = summary;
  const tagFor = (key: DimensionKey) => {
    if (areas.status !== 'varied') return null;
    if (areas.strongest.includes(key)) return <Tag tone="pitch">Strongest</Tag>;
    if (areas.weakest.includes(key)) return <Tag tone="trophy">Weakest</Tag>;
    return null;
  };
  return (
    <Panel title="Reasoning dimensions" subtitle="Average of each rubric dimension across your evaluated decisions.">
      <ul className="space-y-4">
        {summary.dimensions.map((d) => {
          const pct = d.average === null ? 0 : (d.average / d.max) * 100;
          return (
            <li key={d.key}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex flex-wrap items-center gap-2 text-ink-secondary">
                  {d.label} {tagFor(d.key)}
                </span>
                <span className="tabular text-ink">
                  {d.average === null ? <span className="text-ink-muted">N/A</span> : fmt(d.average)}
                  <span className="text-ink-muted"> / {d.max}</span>
                </span>
              </div>
              <div
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-700"
                role="meter"
                aria-label={d.label}
                aria-valuemin={0}
                aria-valuemax={d.max}
                aria-valuenow={d.average ?? 0}
              >
                <div className="h-full rounded-full bg-pitch-500" style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm text-ink-muted">
        {areas.status === 'no_evaluations' && 'Strengths and weaknesses appear once your decisions are evaluated.'}
        {areas.status === 'insufficient' &&
          `Strongest and weakest areas are named from ${summary.methodology.minimumDecisions} evaluated decisions.`}
        {areas.status === 'balanced' &&
          `Balanced: your four dimension averages are within ${summary.methodology.dimensionGap} points of each other.`}
        {areas.status === 'varied' && areas.gap !== null && `Gap between strongest and weakest: ${fmt(areas.gap)} points.`}
      </p>
    </Panel>
  );
}

function Methodology({ summary }: { summary: CricketIqSummary }) {
  const m = summary.methodology;
  const c = summary.cricketIq.components;
  const n = summary.cricketIq.evaluatedDecisions;
  return (
    <details id="methodology" className="group scroll-mt-20 rounded-lg border border-line bg-surface-900">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <span className="min-w-0">
          <span className="block font-display text-lg font-semibold tracking-wide text-ink uppercase">How Cricket IQ is calculated</span>
          <span className="mt-0.5 block text-xs text-ink-muted">Prior, sample-size adjustment, consistency penalty and confidence levels.</span>
        </span>
        <span className="text-sm font-semibold text-pitch-400 group-open:hidden">Show</span>
        <span className="hidden text-sm font-semibold text-pitch-400 group-open:inline">Hide</span>
      </summary>
      <div className="border-t border-line p-4 sm:p-5">
      <div className="space-y-5 text-sm text-ink-secondary">
        <ol className="space-y-3">
          <li>
            <strong className="font-semibold text-ink">1. Start from your reasoning scores.</strong> Each evaluated decision has an AI
            reasoning score out of 100 (rubric {m.rubricVersion}). Only those scores are used: not the length of your explanation,
            not what happened in the match, and not whether you picked the same bowler as the real captain.
          </li>
          <li>
            <strong className="font-semibold text-ink">2. Adjust for sample size.</strong> Your average is blended with a neutral{' '}
            {m.neutralPrior}, as if you had {m.priorWeight} extra decisions scoring {m.neutralPrior}. One brilliant answer is not
            enough for a high IQ; the neutral part fades as you make more decisions.
            <code className="mt-1 block overflow-x-auto rounded bg-surface-950 px-2 py-1 text-xs text-ink">
              adjusted = (n × average + {m.priorWeight} × {m.neutralPrior}) ÷ (n + {m.priorWeight})
            </code>
          </li>
          <li>
            <strong className="font-semibold text-ink">3. Subtract a consistency penalty.</strong> Erratic scores cost a little:{' '}
            {m.penaltyPerStandardDeviation} × the standard deviation of your scores, never more than {m.penaltyCap} points.
            <code className="mt-1 block overflow-x-auto rounded bg-surface-950 px-2 py-1 text-xs text-ink">
              penalty = min({m.penaltyCap}, {m.penaltyPerStandardDeviation} × SD)
            </code>
          </li>
          <li>
            <strong className="font-semibold text-ink">4. Round and keep it between 0 and {m.maxScore}.</strong> It is shown from{' '}
            {m.minimumDecisions} evaluated decisions.
          </li>
        </ol>

        {c && n > 0 && (
          <div className="rounded-lg border border-line bg-surface-950/50 p-4">
            <p className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">With your numbers</p>
            <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt>Evaluated decisions (n)</dt>
                <dd className="tabular text-ink">{n}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Average score</dt>
                <dd className="tabular text-ink">{fmt(c.mean, 2)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Adjusted for sample size</dt>
                <dd className="tabular text-ink">{fmt(c.adjustedMean, 2)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Standard deviation</dt>
                <dd className="tabular text-ink">{fmt(c.standardDeviation, 2)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Consistency penalty</dt>
                <dd className="tabular text-ink">− {fmt(c.consistencyPenalty, 2)}</dd>
              </div>
              {summary.cricketIq.score !== null && (
                <div className="flex justify-between gap-3">
                  <dt>Before rounding</dt>
                  <dd className="tabular text-ink">{fmt(c.unrounded, 2)}</dd>
                </div>
              )}
            </dl>
            <p className="mt-3 text-xs text-ink-muted">
              {summary.cricketIq.score === null
                ? `No Cricket IQ is shown until ${m.minimumDecisions} decisions have been evaluated.`
                : `Cricket IQ: ${summary.cricketIq.score}.`}
            </p>
          </div>
        )}

        <div>
          <p className="font-semibold text-ink">Confidence</p>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {m.confidenceBands.map((b) => (
              <li key={b.level} className="rounded-md border border-line px-2.5 py-1.5 text-xs">
                <span className="font-semibold text-ink">{STATUS[b.level].label}</span>{' '}
                <span className="text-ink-muted">
                  {b.max === null ? `${b.min}+ decisions` : `${b.min}–${b.max} decisions`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-ink-muted">Confidence describes how many decisions the number rests on, not how good it is.</p>
        </div>

        <div>
          <p className="font-semibold text-ink">Why the maximum is {m.theoreticalMaximum}, not 100</p>
          <p className="mt-1">
            There {m.availableChallenges === 1 ? 'is' : 'are'} currently {plural(m.availableChallenges, 'challenge')}, and each can be
            decided once. Even {m.availableChallenges} perfect scores of 100 are still blended with the neutral {m.neutralPrior}: (
            {m.availableChallenges} × 100 + {m.priorWeight} × {m.neutralPrior}) ÷ {m.availableChallenges + m.priorWeight} ≈{' '}
            {m.theoreticalMaximum}. The ceiling rises as more challenges are added.
          </p>
        </div>

        <DataNote>
          Recalculated from all your current-rubric evaluations whenever a new one is added, so it can increase or decrease. Decisions
          awaiting evaluation never affect it, and existing evaluations are never changed. The score reflects the AI coach&rsquo;s
          assessment of your reasoning, which can be wrong.
        </DataNote>
      </div>
      </div>
    </details>
  );
}

function LoadingState() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading Cricket IQ">
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

export function CricketIqPage() {
  useDocumentTitle('Cricket IQ');
  const { data, error, reload } = useApi<DataResponse<CricketIqSummary>>('/api/cricket-iq/summary', participantHeaders());

  const header = (
    <PageHeader
      title="Cricket IQ"
      description="One measure of how well you reason through bowling decisions, built from your evaluated Captain Mode decisions."
    />
  );

  if (error && !data) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-6">
        {header}
        <LoadingState />
      </div>
    );
  }

  const summary = data.data;
  const { counts } = summary;

  if (counts.attempted === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="No decisions yet"
          action={
            <Link to="/captain-mode" className={cx(buttonStyles.primary, 'inline-flex items-center gap-1.5')}>
              Go to Captain Mode <ArrowRightIcon className="size-4" />
            </Link>
          }
        >
          Make and lock a decision in Captain Mode, then ask the AI coach to evaluate your reasoning. Your Cricket IQ appears after{' '}
          {summary.methodology.minimumDecisions} evaluated decisions.
        </EmptyState>
        <Methodology summary={summary} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      <IqHeadline summary={summary} />
      {counts.evaluated === 0 && (
        <DataNote>
          You have {plural(counts.awaitingEvaluation, 'locked decision')} waiting. Open {counts.awaitingEvaluation === 1 ? 'it' : 'them'}{' '}
          from the history below and ask the AI coach to evaluate your reasoning.
        </DataNote>
      )}
      <Counts summary={summary} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="min-w-0 xl:col-span-2">
          <Dimensions summary={summary} />
        </div>
        <Panel
          className="min-w-0 xl:col-span-3"
          title="Progression"
          subtitle={
            summary.firstEvaluatedAt && summary.lastEvaluatedAt
              ? `Evaluated between ${formatTimestampDate(summary.firstEvaluatedAt)} and ${formatTimestampDate(summary.lastEvaluatedAt)}.`
              : 'How your scores develop over time.'
          }
        >
          {summary.progression.length > 0 ? (
            <ProgressionChart points={summary.progression} minimum={summary.methodology.minimumDecisions} />
          ) : (
            <p className="text-sm text-ink-muted">Your progression appears once a decision has been evaluated.</p>
          )}
        </Panel>
      </div>
      <DecisionHistory />
      <ComparisonHistory evaluated={counts.evaluated + counts.otherRubricEvaluations} />
      <Methodology summary={summary} />
    </div>
  );
}
