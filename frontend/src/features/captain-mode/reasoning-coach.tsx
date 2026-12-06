import { useEffect, useRef, useState } from 'react';
import { Panel, Tag, buttonStyles, cx } from '../../components/ui';
import { AlertIcon } from '../../components/icons';
import { Skeleton } from '../../components/data-state';
import { ApiError, apiPost } from '../../lib/api-client';
import type { DataResponse } from '../../lib/api-types';
import { useApi } from '../../lib/use-api';
import { participantHeaders } from './participant';
import type { ReasoningEvaluation } from './types';

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

const DIMENSIONS: { key: keyof ReasoningEvaluation['scores']; label: string; question: string }[] = [
  { key: 'statisticalReasoning', label: 'Statistical reasoning', question: 'Right numbers, used correctly, sample sizes respected?' },
  { key: 'tacticalUnderstanding', label: 'Tactical understanding', question: 'Read the situation: runs, balls, wickets, overs left?' },
  { key: 'riskAssessment', label: 'Risk assessment', question: 'Weaknesses, alternatives, matchups and trade-offs?' },
  { key: 'decisionJustification', label: 'Decision justification', question: 'Does the choice follow from the evidence?' },
];

const QUALITY: Record<NonNullable<ReasoningEvaluation['reasoningQuality']>, { label: string; tone: 'pitch' | 'trophy' | 'outline' }> = {
  strong: { label: 'Strong reasoning', tone: 'pitch' },
  good: { label: 'Good reasoning', tone: 'pitch' },
  developing: { label: 'Developing reasoning', tone: 'trophy' },
  weak: { label: 'Weak reasoning', tone: 'outline' },
};

const SOURCE_ROOTS: Record<string, string> = {
  match: 'Match',
  situation: 'Situation',
  firstInnings: 'First innings',
  runsPerOverSoFar: 'Runs per over',
  battersAtCrease: 'Batters at the crease',
  selectedBowler: 'Your bowler',
  alternatives: 'Other options',
  unavailableBowlers: 'Unavailable bowlers',
  dataNotes: 'Data notes',
  userDecision: 'Your reasoning',
};

/** "selectedBowler.preMatch.deathOvers.economy" → "Your bowler › pre match › death overs › economy" */
export function describeSource(source: string): string {
  const [root = '', ...rest] = source.split('.');
  const rootMatch = /^([A-Za-z]+)(\[.*\])?$/.exec(root);
  const rootLabel = rootMatch ? (SOURCE_ROOTS[rootMatch[1]!] ?? rootMatch[1]!) + (rootMatch[2] ? ` ${rootMatch[2]}` : '') : root;
  const words = rest.map((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());
  return [rootLabel, ...words].join(' › ');
}

/** What to tell the user for each failure, and whether retrying can help. */
function explain(error: ApiError): { title: string; detail: string; canRetry: boolean } {
  switch (error.code) {
    case 'AI_NOT_CONFIGURED':
    case 'AI_CONFIGURATION_ERROR':
      return { title: 'The AI coach is not available on this server', detail: error.message, canRetry: false };
    case 'AI_RATE_LIMITED':
    case 'RATE_LIMITED':
      return { title: 'Too many evaluations right now', detail: error.message, canRetry: true };
    case 'AI_QUOTA_EXHAUSTED':
      return { title: 'The AI coach has run out of quota for now', detail: error.message, canRetry: true };
    case 'AI_UNAVAILABLE':
      return { title: 'The AI service is busy or unavailable', detail: error.message, canRetry: true };
    case 'AI_TIMEOUT':
      return { title: 'The AI coach took too long', detail: error.message, canRetry: true };
    case 'AI_INVALID_RESPONSE':
      return { title: 'The AI coach returned an unusable evaluation', detail: error.message, canRetry: true };
    case 'EVALUATION_IN_PROGRESS':
      return { title: 'Already being evaluated', detail: error.message, canRetry: true };
    case 'NETWORK_ERROR':
    case 'UNREACHABLE':
      return { title: 'The Captain’s Call API is unreachable', detail: 'Check that the backend is running, then try again.', canRetry: true };
    default:
      return { title: 'The evaluation could not be completed', detail: error.message, canRetry: error.status >= 500 || error.status === 0 };
  }
}

function ScoreBar({ label, question, score, max }: { label: string; question: string; score: number; max: number }) {
  const pct = Math.round((score / max) * 100);
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="tabular font-display text-lg font-semibold text-ink">
          {score}
          <span className="text-sm text-ink-muted">/{max}</span>
        </p>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={score}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-800"
      >
        <div className="h-full rounded-full bg-pitch-400" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-ink-muted">{question}</p>
    </li>
  );
}

function FeedbackList({ title, items, tone, empty }: { title: string; items: string[]; tone: 'pitch' | 'trophy' | 'leather'; empty: string }) {
  const marker = { pitch: 'bg-pitch-400', trophy: 'bg-trophy-400', leather: 'bg-leather-400' }[tone];
  return (
    <section>
      <h3 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{title}</h3>
      {items.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {items.map((item) => (
            <li key={item} className="flex gap-2.5 text-sm text-ink-secondary">
              <span aria-hidden className={cx('mt-1.5 size-1.5 shrink-0 rounded-full', marker)} />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">{empty}</p>
      )}
    </section>
  );
}

export function EvaluationResult({ evaluation }: { evaluation: ReasoningEvaluation }) {
  const quality = evaluation.reasoningQuality ? QUALITY[evaluation.reasoningQuality] : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p className="tabular font-display leading-none font-bold text-ink">
          <span className="text-6xl">{evaluation.totalScore}</span>
          <span className="text-2xl text-ink-muted">/{evaluation.maxScore}</span>
        </p>
        <div className="space-y-1.5">
          {quality && <Tag tone={quality.tone}>{quality.label}</Tag>}
          <p className="max-w-xl text-sm text-ink">{evaluation.summary}</p>
        </div>
      </div>

      <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2" aria-label="Scores by dimension">
        {DIMENSIONS.map((d) => (
          <ScoreBar key={d.key} label={d.label} question={d.question} score={evaluation.scores[d.key]} max={evaluation.maxPerDimension} />
        ))}
      </ul>

      <div className="grid gap-6 border-t border-line pt-5 md:grid-cols-3">
        <FeedbackList title="What you got right" items={evaluation.strengths} tone="pitch" empty="No clear strengths identified." />
        <FeedbackList title="How to improve" items={evaluation.improvements} tone="trophy" empty="No specific improvements." />
        <FeedbackList title="Factors you missed" items={evaluation.missedFactors} tone="leather" empty="Nothing important was missed." />
      </div>

      {evaluation.evidence.length > 0 && (
        <section className="border-t border-line pt-5">
          <h3 className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Evidence behind the scores</h3>
          <ol className="mt-2 divide-y divide-line/70">
            {evaluation.evidence.map((e, i) => (
              <li key={`${e.source}-${i}`} className="py-3 first:pt-1 last:pb-0">
                <p className="text-sm text-ink">{e.claim}</p>
                <p className="mt-0.5 text-sm text-ink-secondary">{e.interpretation}</p>
                <p className="mt-1 text-[11px] text-ink-muted">
                  Source: <span className="text-pitch-300">{describeSource(e.source)}</span>
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="border-t border-line pt-4 text-xs text-ink-muted">
        Scored on your reasoning, not on what happened next. Rubric {evaluation.rubricVersion}, model {evaluation.model},{' '}
        {dateTime.format(new Date(evaluation.evaluatedAt))}. AI feedback can be wrong: check it against the statistics.
      </p>
    </div>
  );
}

/** After locking: request, show and keep the AI coach's evaluation of the reasoning. */
export function ReasoningCoach({ decisionId, onEvaluated }: { decisionId: string; onEvaluated?: () => void }) {
  const stored = useApi<DataResponse<ReasoningEvaluation>>(`/api/captain-mode/decisions/${decisionId}/evaluation`, participantHeaders());
  const [evaluation, setEvaluation] = useState<ReasoningEvaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [seconds, setSeconds] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!evaluating) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [evaluating]);

  const result = evaluation ?? stored.data?.data ?? null;
  const notEvaluated = stored.error?.code === 'EVALUATION_NOT_FOUND';
  const loadFailed = stored.error && !notEvaluated ? stored.error : null;

  // Tell the page once an evaluation exists (stored or just created): it unlocks Captain vs You.
  const hasResult = result !== null;
  useEffect(() => {
    if (hasResult) onEvaluated?.();
  }, [hasResult, onEvaluated]);

  async function evaluate() {
    if (busy.current) return; // no duplicate requests from double clicks
    busy.current = true;
    setEvaluating(true);
    setError(null);
    try {
      const response = await apiPost<DataResponse<ReasoningEvaluation>>(
        `/api/captain-mode/decisions/${decisionId}/evaluate`,
        undefined,
        { headers: participantHeaders() },
      );
      setEvaluation(response.data);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason : new ApiError(0, 'UNKNOWN', 'Something went wrong'));
    } finally {
      busy.current = false;
      setEvaluating(false);
    }
  }

  const problem = error ? explain(error) : null;

  return (
    <Panel
      title="AI Reasoning Coach"
      subtitle="Judges the quality of your reasoning on the evidence available before the over, never on the outcome."
    >
      {stored.loading && !result ? (
        <div role="status" aria-label="Loading evaluation" className="space-y-3">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : result ? (
        <EvaluationResult evaluation={result} />
      ) : loadFailed ? (
        <div className="space-y-3">
          <p role="alert" className="flex items-start gap-2 text-sm text-leather-400">
            <AlertIcon className="mt-0.5 size-4 shrink-0" /> {loadFailed.message}
          </p>
          <button type="button" className={buttonStyles.secondary} onClick={stored.reload}>
            Try again
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {!evaluating && (
            <p className="text-sm text-ink-secondary">
              Your reasoning is scored out of 100 across four dimensions of 25 points each:{' '}
              {DIMENSIONS.map((d, i) => (
                <span key={d.key}>
                  <span className="text-ink" title={d.question}>
                    {d.label.toLowerCase()}
                  </span>
                  {i < DIMENSIONS.length - 2 ? ', ' : i === DIMENSIONS.length - 2 ? ' and ' : '.'}
                </span>
              ))}
            </p>
          )}

          {evaluating && (
            <div role="status" aria-live="polite" className="flex items-start gap-3 rounded-md border border-pitch-600/40 bg-pitch-950/40 p-4">
              <span aria-hidden className="mt-0.5 size-5 shrink-0 animate-spin rounded-full border-2 border-pitch-400 border-t-transparent" />
              <div>
                <p className="text-sm font-semibold text-ink">The AI coach is assessing your reasoning…</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  It checks your explanation against the statistics and match situation available before this over. This usually takes 10–40
                  seconds. <span className="tabular">({seconds}s)</span>
                </p>
              </div>
            </div>
          )}

          {problem && !evaluating && (
            <div role="alert" className="rounded-md border border-leather-400/40 bg-leather-950/40 p-4">
              <p className="flex items-start gap-2 text-sm font-semibold text-leather-400">
                <AlertIcon className="mt-0.5 size-4 shrink-0" /> {problem.title}
              </p>
              <p className="mt-1 text-sm text-ink-secondary">{problem.detail}</p>
            </div>
          )}

          {(!problem || problem.canRetry) && (
            <button
              type="button"
              className={buttonStyles.primary}
              disabled={evaluating}
              aria-busy={evaluating}
              onClick={error?.code === 'EVALUATION_IN_PROGRESS' ? () => { setError(null); stored.reload(); } : evaluate}
            >
              {evaluating ? 'Evaluating…' : error?.code === 'EVALUATION_IN_PROGRESS' ? 'Check again' : problem ? 'Try again' : 'Evaluate my decision'}
            </button>
          )}
          <p className="text-xs text-ink-muted">
            Your locked decision is never changed. Each decision is evaluated once and the result is kept.
          </p>
        </div>
      )}
    </Panel>
  );
}
