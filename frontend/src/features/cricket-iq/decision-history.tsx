import { useState } from 'react';
import { ErrorState, Skeleton } from '../../components/data-state';
import { ArrowRightIcon } from '../../components/icons';
import { Pagination } from '../../components/pagination';
import { Panel, Tag, buttonStyles, cx } from '../../components/ui';
import type { DataResponse, PageResponse } from '../../lib/api-types';
import { formatDate, formatTimestampDate } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi } from '../../lib/use-api';
import { participantHeaders } from '../captain-mode/participant';
import { EvaluationResult } from '../captain-mode/reasoning-coach';
import type { ReasoningEvaluation } from '../captain-mode/types';
import type { ComparisonHistoryRow, IqHistoryRow, Quality } from './types';

const QUALITY: Record<Quality, { label: string; tone: 'pitch' | 'trophy' | 'outline' }> = {
  strong: { label: 'Strong', tone: 'pitch' },
  good: { label: 'Good', tone: 'pitch' },
  developing: { label: 'Developing', tone: 'trophy' },
  weak: { label: 'Weak', tone: 'outline' },
};

const PAGE_SIZE = 5;

function FullEvaluation({ decisionId }: { decisionId: string }) {
  const { data, error, reload } = useApi<DataResponse<ReasoningEvaluation>>(
    `/api/captain-mode/decisions/${decisionId}/evaluation`,
    participantHeaders(),
  );
  if (error) return <ErrorState error={error} onRetry={reload} compact />;
  if (!data) return <Skeleton className="h-40 w-full" />;
  return <EvaluationResult evaluation={data.data} />;
}

function HistoryItem({ row }: { row: IqHistoryRow }) {
  const [open, setOpen] = useState(false);
  const e = row.evaluation;
  const quality = e?.reasoningQuality ? QUALITY[e.reasoningQuality] : null;
  const detailsId = `history-${row.decisionId}`;
  return (
    <li className="rounded-lg border border-line bg-surface-950/40">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-ink-muted">
            {row.match.competition ?? 'Competition not recorded'} · {formatDate(row.match.date)}
          </p>
          <p className="font-display text-lg leading-tight font-semibold tracking-wide text-ink uppercase">
            {row.match.teamA} <span className="text-ink-muted">v</span> {row.match.teamB}
          </p>
          <p className="text-sm text-ink-secondary">
            Over {row.situation.overToBowl}: you chose <strong className="font-semibold text-ink">{row.bowler ?? 'unknown'}</strong>
          </p>
          <p className="text-xs text-ink-muted">Locked {formatTimestampDate(row.lockedAt)}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          {e ? (
            <>
              <p className="tabular font-display text-3xl leading-none font-bold text-ink">
                {e.totalScore}
                <span className="text-sm text-ink-muted">/100</span>
              </p>
              {quality && <Tag tone={quality.tone}>{quality.label}</Tag>}
              {!e.countsTowardIq && <Tag tone="outline">Older rubric · not in IQ</Tag>}
            </>
          ) : (
            <Tag tone="outline">Awaiting evaluation</Tag>
          )}
        </div>
      </div>
      {e && (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line px-4 py-3 text-xs text-ink-secondary sm:grid-cols-4">
          <li>Statistical <span className="tabular font-semibold text-ink">{e.scores.statisticalReasoning}</span>/25</li>
          <li>Tactical <span className="tabular font-semibold text-ink">{e.scores.tacticalUnderstanding}</span>/25</li>
          <li>Risk <span className="tabular font-semibold text-ink">{e.scores.riskAssessment}</span>/25</li>
          <li>Justification <span className="tabular font-semibold text-ink">{e.scores.decisionJustification}</span>/25</li>
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2.5">
        {e && (
          <button
            type="button"
            className="text-sm font-semibold text-pitch-300 hover:underline"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? 'Hide evaluation' : 'Show full evaluation'}
          </button>
        )}
        <Link to={`/captain-mode/${row.challengeId}`} className="ml-auto inline-flex items-center gap-1 text-sm text-ink-secondary hover:text-ink">
          {e ? 'Open challenge' : 'Evaluate it'} <ArrowRightIcon className="size-4" />
        </Link>
      </div>
      {e && open && (
        <div id={detailsId} className="border-t border-line p-4">
          <FullEvaluation decisionId={row.decisionId} />
        </div>
      )}
    </li>
  );
}

export function DecisionHistory() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useApi<PageResponse<IqHistoryRow>>(
    `/api/cricket-iq/decisions?page=${page}&pageSize=${PAGE_SIZE}`,
    participantHeaders(),
  );
  return (
    <Panel title="Decision history" subtitle="Every locked decision, newest first, with its evaluation.">
      {error && !data ? (
        <ErrorState error={error} onRetry={reload} compact />
      ) : !data ? (
        <div className="space-y-3" role="status" aria-label="Loading decision history">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : data.data.length === 0 ? (
        <p className="text-sm text-ink-muted">No locked decisions yet.</p>
      ) : (
        <div className="space-y-4">
          <ol className="space-y-3">
            {data.data.map((row) => (
              <HistoryItem key={row.decisionId} row={row} />
            ))}
          </ol>
          {data.pagination.totalPages > 1 && <Pagination pagination={data.pagination} onPageChange={setPage} itemLabel="decisions" />}
        </div>
      )}
    </Panel>
  );
}

function ComparisonList() {
  const { data, error, reload } = useApi<DataResponse<ComparisonHistoryRow[]>>('/api/cricket-iq/comparisons', participantHeaders());
  if (error && !data) return <ErrorState error={error} onRetry={reload} compact />;
  if (!data) return <Skeleton className="h-24 w-full" />;
  if (data.data.length === 0) {
    return <p className="text-sm text-ink-muted">No comparisons yet. The captain&rsquo;s choice is shown once a decision has been evaluated.</p>;
  }
  const same = data.data.filter((r) => r.sameChoice).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-secondary">
        Same choice as the captain in {same} of {data.data.length}. This is shown for interest only: matching the captain does not change your
        Cricket IQ.
      </p>
      <ul className="space-y-2">
        {data.data.map((row) => (
          <li key={row.decisionId} className="rounded-md border border-line bg-surface-950/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">
                {row.match.teamA} v {row.match.teamB} · {formatDate(row.match.date)} · over {row.overToBowl}
              </p>
              <Tag tone={row.sameChoice ? 'pitch' : 'outline'}>{row.sameChoice ? 'Same choice' : 'Different choice'}</Tag>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold tracking-wider text-pitch-400 uppercase">You</dt>
                <dd className="break-words text-ink">{row.you.name ?? 'Unknown'}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold tracking-wider text-trophy-400 uppercase">Captain · {row.bowlingTeam}</dt>
                <dd className="break-words text-ink">{row.captain.name ?? 'Unknown'}</dd>
              </div>
            </dl>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-ink-muted">
                Your reasoning score <span className="tabular font-semibold text-ink">{row.reasoningScore}</span>/100
              </span>
              <Link to={`/captain-mode/${row.challengeId}`} className="inline-flex items-center gap-1 text-pitch-300 hover:underline">
                Full comparison <ArrowRightIcon className="size-3.5" />
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ComparisonHistory({ evaluated }: { evaluated: number }) {
  const [shown, setShown] = useState(false);
  return (
    <Panel title="Captain comparisons" subtitle="Your choices next to the real captains’, for evaluated decisions.">
      {evaluated === 0 ? (
        <p className="text-sm text-ink-muted">Available once at least one of your decisions has been evaluated.</p>
      ) : shown ? (
        <ComparisonList />
      ) : (
        <div className={cx('space-y-3')}>
          <p className="text-sm text-ink-secondary">
            This reveals which bowler the real captain chose in each challenge you have had evaluated. It has no effect on your Cricket IQ.
          </p>
          <button type="button" className={buttonStyles.secondary} onClick={() => setShown(true)}>
            Show captain comparisons
          </button>
        </div>
      )}
    </Panel>
  );
}
