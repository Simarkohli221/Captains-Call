import { useState, type ReactNode } from 'react';
import { Skeleton } from '../../components/data-state';
import { AlertIcon, CaptainIcon } from '../../components/icons';
import { DataNote, Panel, Tag, buttonStyles, cx } from '../../components/ui';
import type { ApiError } from '../../lib/api-client';
import type { DataResponse } from '../../lib/api-types';
import { NOT_AVAILABLE, formatDate, formatDecimal, formatInteger, formatPercent } from '../../lib/format';
import { useApi } from '../../lib/use-api';
import { participantHeaders } from './participant';
import type { CaptainComparison, ComparisonMetric, InterpretationPoint } from './types';

/**
 * "Captain vs You": the real captain's bowler next to the participant's own
 * locked, evaluated decision. The backend refuses to reveal anything before
 * then; this component only decides WHEN to ask (an explicit spoiler click).
 */

const QUALITY_LABEL = { strong: 'Strong reasoning', good: 'Good reasoning', developing: 'Developing reasoning', weak: 'Weak reasoning' } as const;

const revealKey = (decisionId: string) => `captains-call:revealed:${decisionId}`;

function rememberedReveal(decisionId: string): boolean {
  try {
    return localStorage.getItem(revealKey(decisionId)) === '1';
  } catch {
    return false;
  }
}

function rememberReveal(decisionId: string) {
  try {
    localStorage.setItem(revealKey(decisionId), '1');
  } catch {
    // Private mode or blocked storage: the reveal just isn't remembered.
  }
}

function explain(error: ApiError): { title: string; detail: string; canRetry: boolean } {
  switch (error.code) {
    case 'EVALUATION_REQUIRED':
      return { title: 'Get your reasoning evaluated first', detail: error.message, canRetry: true };
    case 'ACTUAL_DECISION_NOT_AVAILABLE':
    case 'COMPARISON_NOT_POSSIBLE':
      return { title: 'No comparison for this challenge', detail: error.message, canRetry: false };
    case 'NETWORK_ERROR':
    case 'UNREACHABLE':
      return { title: 'The Captain’s Call API is unreachable', detail: 'Check that the backend is running, then try again.', canRetry: true };
    default:
      return { title: 'The comparison could not be loaded', detail: error.message, canRetry: error.status >= 500 || error.status === 0 };
  }
}

const INTEGER_UNITS = new Set(['wickets', 'overs', 'dismissals']);

function formatMetric(metric: ComparisonMetric, value: number | null): string {
  if (value === null) return NOT_AVAILABLE;
  if (metric.unit === '%') return formatPercent(value);
  if (INTEGER_UNITS.has(metric.unit)) return formatInteger(value);
  return formatDecimal(value);
}

function Kind({ children, tone }: { children: ReactNode; tone: 'fact' | 'interpretation' }) {
  return <Tag tone={tone === 'fact' ? 'pitch' : 'trophy'}>{children}</Tag>;
}

function SectionTitle({ children, tag }: { children: ReactNode; tag?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{children}</h3>
      {tag}
    </div>
  );
}

function ChoiceCard({
  who,
  name,
  children,
  accent,
}: {
  who: string;
  name: string;
  children: ReactNode;
  accent: 'pitch' | 'trophy';
}) {
  return (
    <div className={cx('min-w-0 rounded-lg border bg-surface-950/50 p-4', accent === 'pitch' ? 'border-pitch-600/50' : 'border-trophy-400/40')}>
      <p className={cx('text-[11px] font-semibold tracking-[0.2em] uppercase', accent === 'pitch' ? 'text-pitch-400' : 'text-trophy-400')}>{who}</p>
      <p className="mt-1 font-display text-2xl leading-tight font-bold tracking-tight break-words text-ink uppercase sm:text-3xl">{name}</p>
      <div className="mt-3 space-y-3">{children}</div>
    </div>
  );
}

function Rank({ rank, of }: { rank: number | null; of: number }) {
  if (rank === null || of < 2) return null;
  return <span className="block text-[11px] text-ink-muted">#{rank} of {of}</span>;
}

function MetricsTable({ comparison }: { comparison: CaptainComparison }) {
  const { sameChoice, you, captain, metrics } = comparison;
  const cell = (metric: ComparisonMetric, side: 'you' | 'captain') => {
    const value = metric[side];
    const ahead = metric.edge === side;
    const small = metric.smallSample[side] && value !== null;
    return (
      <td className="px-3 py-2 text-right align-top">
        <span className={cx('tabular font-semibold', value === null ? 'text-ink-muted' : ahead ? 'text-pitch-300' : 'text-ink')}>
          {formatMetric(metric, value)}
          {small && (
            <abbr title="Small sample: weak evidence" className="ml-0.5 text-trophy-400 no-underline">
              *
            </abbr>
          )}
        </span>
        <Rank rank={side === 'you' ? metric.youRank : metric.captainRank} of={metric.rankedOptions} />
        {ahead && <span className="sr-only"> (ahead on this measure)</span>}
      </td>
    );
  };
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="w-full min-w-[20rem] text-sm">
        <caption className="sr-only">Statistics before the over for both selections</caption>
        <thead>
          <tr className="border-b border-line text-[11px] tracking-wider text-ink-muted uppercase">
            <th scope="col" className="px-3 py-2 text-left font-semibold">Before the over</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-pitch-400">
              {sameChoice ? you.bowler.name : `You · ${you.bowler.name}`}
            </th>
            {!sameChoice && (
              <th scope="col" className="px-3 py-2 text-right font-semibold text-trophy-400">
                Captain · {captain.bowler.name}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.key} className="border-b border-line/60 last:border-0">
              <th scope="row" className="px-3 py-2 text-left align-top font-normal text-ink-secondary">
                {metric.label}
                {metric.direction !== 'none' && (
                  <span className="block text-[11px] text-ink-muted">{metric.direction === 'lower' ? 'Lower is better' : 'Higher is better'}</span>
                )}
              </th>
              {cell(metric, 'you')}
              {!sameChoice && cell(metric, 'captain')}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 px-4 text-[11px] text-ink-muted sm:px-0">
        Ranks are among all {comparison.optionsCount} options. <span className="text-pitch-300">Green</span> marks which choice was ahead on that single
        measure, not overall. <span className="text-trophy-400">*</span> small sample. N/A means no data.
      </p>
    </div>
  );
}

function Interpretations({ title, points }: { title: string; points: InterpretationPoint[] }) {
  return (
    <section className="min-w-0 space-y-3">
      <SectionTitle tag={<Kind tone="interpretation">Interpretation</Kind>}>{title}</SectionTitle>
      <ul className="space-y-2">
        {points.map((p) => (
          <li key={p.point} className="rounded-md border border-line bg-surface-950/50 p-3">
            <p className="text-sm text-ink">{p.point}</p>
            <p className="mt-1 text-xs text-ink-secondary">
              <span className="text-ink-muted">Based on: </span>
              {p.basis}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ComparisonView({ comparison }: { comparison: CaptainComparison }) {
  const { sameChoice, you, captain, evaluation, situation } = comparison;
  const [notAutomaticallyBetter, noOutcome, interpretationNote, ...rest] = comparison.notes;
  return (
    <div className="space-y-6">
      <Tag tone={sameChoice ? 'pitch' : 'outline'}>{sameChoice ? 'Same choice as the captain' : 'Different choice'}</Tag>

      <div className="grid gap-4 md:grid-cols-2">
        <ChoiceCard who="You" name={you.bowler.name} accent="pitch">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className="text-ink-muted">Reasoning score</span>
            <span className="tabular font-display text-xl font-semibold text-ink">
              {evaluation.totalScore}
              <span className="text-sm text-ink-muted">/{evaluation.maxScore}</span>
            </span>
            {evaluation.reasoningQuality && <Tag tone="pitch">{QUALITY_LABEL[evaluation.reasoningQuality]}</Tag>}
          </p>
          <a href="#coach" className="inline-block text-xs text-pitch-300 hover:underline">
            See the AI coach’s feedback
          </a>
        </ChoiceCard>
        <ChoiceCard who={`The real captain · ${captain.team}`} name={captain.bowler.name} accent="trophy">
          <p className="text-sm text-ink">{captain.documented}</p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Kind tone="fact">Documented fact</Kind> From the ball-by-ball record. The captain&rsquo;s reasons were not recorded.
          </p>
        </ChoiceCard>
      </div>

      <DataNote>
        <p>
          <strong className="font-semibold text-ink">{notAutomaticallyBetter}</strong>
        </p>
        <p>{noOutcome}</p>
        {rest.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </DataNote>

      <section className="space-y-3">
        <SectionTitle>Statistical context</SectionTitle>
        <MetricsTable comparison={comparison} />
      </section>

      <section className="space-y-3 border-t border-line pt-5">
        <SectionTitle tag={<Kind tone="fact">Facts</Kind>}>What the data shows</SectionTitle>
        <ul className="space-y-2">
          {comparison.facts.map((fact) => (
            <li key={fact} className="flex gap-2.5 text-sm text-ink-secondary">
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-pitch-400" />
              <span>{fact}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className={cx('grid gap-6 border-t border-line pt-5', !sameChoice && 'lg:grid-cols-2')}>
        <Interpretations
          title={sameChoice ? `Why ${captain.bowler.name} was a reasonable option` : `Why the captain might have chosen ${captain.bowler.name}`}
          points={comparison.interpretations.captain}
        />
        {!sameChoice && <Interpretations title={`The case for your choice, ${you.bowler.name}`} points={comparison.interpretations.you} />}
      </div>

      <section className="space-y-2 border-t border-line pt-5">
        <SectionTitle>What the data can&rsquo;t tell us</SectionTitle>
        <p className="text-sm text-ink-secondary">{interpretationNote}</p>
        <p className="text-xs text-ink-muted">Not in the data, so neither choice can be judged on:</p>
        <ul className="grid gap-x-6 gap-y-1.5 text-sm text-ink-secondary sm:grid-cols-2">
          {comparison.unknowns.map((u) => (
            <li key={u} className="flex gap-2.5">
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-line-strong" />
              <span className="first-letter:uppercase">{u}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="border-t border-line pt-4 text-xs text-ink-muted">
        Built only from the data available before over {situation.overToBowl}. Statistics as of {formatDate(comparison.statisticsAsOf)}.
      </p>
    </div>
  );
}

export function CaptainVsYou({ decisionId, evaluated }: { decisionId: string; evaluated: boolean }) {
  const [requested, setRequested] = useState(() => rememberedReveal(decisionId));
  const path = evaluated && requested ? `/api/captain-mode/decisions/${decisionId}/comparison` : null;
  const { data, error, loading, reload } = useApi<DataResponse<CaptainComparison>>(path, participantHeaders());
  const comparison = data?.data;
  const problem = error && !comparison ? explain(error) : null;

  function reveal() {
    rememberReveal(decisionId);
    setRequested(true);
  }

  return (
    <Panel
      id="captain-vs-you"
      title="Captain vs You"
      subtitle="Your locked decision next to the real captain’s, judged on what was known before the over, never on what happened next."
    >
      {!evaluated ? (
        <div className="flex items-start gap-3 rounded-md border border-line bg-surface-950/50 p-4">
          <CaptainIcon className="mt-0.5 size-5 shrink-0 text-ink-muted" />
          <div>
            <p className="text-sm font-semibold text-ink">Unlocks after your reasoning is evaluated</p>
            <p className="mt-1 text-sm text-ink-secondary">
              Get feedback from the AI coach above first. Your score is always given without knowing what the real captain chose.
            </p>
          </div>
        </div>
      ) : !requested ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-secondary">
            See who the real captain gave this over to, how the two choices compare on the numbers available at the time, and why each
            could make sense.
          </p>
          <button type="button" className={buttonStyles.primary} onClick={reveal}>
            Reveal the captain&rsquo;s choice
          </button>
        </div>
      ) : comparison ? (
        <ComparisonView comparison={comparison} />
      ) : problem ? (
        <div role="alert" className="space-y-3 rounded-md border border-leather-400/40 bg-leather-950/40 p-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-leather-400">
            <AlertIcon className="mt-0.5 size-4 shrink-0" /> {problem.title}
          </p>
          <p className="text-sm text-ink-secondary">{problem.detail}</p>
          {problem.canRetry && (
            <button type="button" className={buttonStyles.secondary} onClick={reload}>
              Try again
            </button>
          )}
        </div>
      ) : loading ? (
        <div role="status" aria-label="Loading the comparison" className="space-y-3">
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
          <Skeleton className="h-48 w-full" />
        </div>
      ) : null}
    </Panel>
  );
}
