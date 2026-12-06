import { useEffect, useId, useState } from 'react';
import { Panel, Tag, buttonStyles, cx } from '../../components/ui';
import { AlertIcon } from '../../components/icons';
import { ApiError, apiPost } from '../../lib/api-client';
import type { DataResponse } from '../../lib/api-types';
import { participantHeaders } from './participant';
import type { ChallengeDetail, Decision } from './types';

const MAX_REASONING = 4000;

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

function draftKey(challengeId: string) {
  return `captains-call.draft.${challengeId}`;
}

function readDraft(challengeId: string): string {
  try {
    return sessionStorage.getItem(draftKey(challengeId)) ?? '';
  } catch {
    return '';
  }
}

function writeDraft(challengeId: string, text: string) {
  try {
    if (text) sessionStorage.setItem(draftKey(challengeId), text);
    else sessionStorage.removeItem(draftKey(challengeId));
  } catch {
    // Storage unavailable: the draft just isn't kept across reloads.
  }
}

export function LockedDecision({ decision }: { decision: Decision }) {
  return (
    <Panel title="Your decision" actions={<Tag tone="pitch">Locked</Tag>}>
      <p className="text-sm text-ink-secondary">
        You chose <strong className="font-semibold text-ink">{decision.bowler.name ?? 'an unknown bowler'}</strong> to bowl the over.
      </p>
      <blockquote className="mt-3 border-l-2 border-pitch-600 pl-4 text-sm whitespace-pre-line text-ink">{decision.reasoning}</blockquote>
      <p className="mt-4 text-xs text-ink-muted">
        Locked {decision.lockedAt ? dateTime.format(new Date(decision.lockedAt)) : ''}. A locked decision can&rsquo;t be
        changed. Get feedback on your reasoning below, then see what the real captain chose.
      </p>
    </Panel>
  );
}

export function DecisionPanel({
  challenge,
  selectedId,
  onLocked,
  onAlreadyLocked,
}: {
  challenge: ChallengeDetail;
  selectedId: string | null;
  onLocked: (decision: Decision) => void;
  /** A decision already exists (e.g. locked in another tab): reload to show it. */
  onAlreadyLocked: () => void;
}) {
  const [reasoning, setReasoning] = useState(() => readDraft(challenge.id));
  const [step, setStep] = useState<'compose' | 'review'>('compose');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textId = useId();
  const hintId = useId();

  const selected = challenge.candidates.find((c) => c.id === selectedId) ?? null;
  const trimmed = reasoning.trim();
  const ready = selected !== null && trimmed.length > 0 && reasoning.length <= MAX_REASONING;

  useEffect(() => writeDraft(challenge.id, reasoning), [challenge.id, reasoning]);
  // Changing the bowler while reviewing goes back to editing.
  useEffect(() => setStep('compose'), [selectedId]);

  async function lock() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await apiPost<DataResponse<Decision>>(
        `/api/captain-mode/challenges/${challenge.id}/decisions`,
        { bowlerId: selected.id, reasoning: trimmed },
        { headers: participantHeaders() },
      );
      writeDraft(challenge.id, '');
      onLocked(response.data);
    } catch (reason) {
      const apiError = reason instanceof ApiError ? reason : null;
      if (apiError?.code === 'DECISION_ALREADY_SUBMITTED') {
        setError('You have already locked a decision for this challenge. Reloading it…');
        onAlreadyLocked();
      } else {
        setError(apiError?.message ?? 'Your decision could not be saved. Please try again.');
      }
      setSubmitting(false);
    }
  }

  return (
    <Panel
      className={selected ? 'border-pitch-600' : undefined}
      title={step === 'compose' ? 'Make the call' : 'Review and lock'}
      subtitle={step === 'compose' ? 'Choose a bowler, then explain your thinking.' : 'Check your decision. Once locked, it cannot be changed.'}
    >
      {step === 'compose' ? (
        <div className="space-y-4">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Your bowler</p>
            <p className={cx('mt-1 font-display text-2xl font-bold tracking-wide uppercase', selected ? 'text-ink' : 'text-ink-muted')}>
              {selected ? selected.name : 'Pick a bowler above'}
            </p>
          </div>
          <div>
            <label htmlFor={textId} className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
              Why this bowler, now?
            </label>
            <textarea
              id={textId}
              aria-describedby={hintId}
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              maxLength={MAX_REASONING}
              rows={6}
              placeholder="Think about the batters at the crease, the overs left, the matchups and who you need to save for later."
              className="mt-1.5 w-full rounded-md border border-line-strong bg-surface-950 px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-pitch-500 focus:outline-none"
            />
            <p id={hintId} className="tabular mt-1 flex justify-between gap-3 text-xs text-ink-muted">
              <span>{trimmed.length === 0 ? 'An explanation is required.' : 'Your reasoning is what will be assessed later, not the outcome.'}</span>
              <span>
                {reasoning.length}/{MAX_REASONING}
              </span>
            </p>
          </div>
          <button type="button" className={buttonStyles.primary} disabled={!ready} onClick={() => setStep('review')}>
            Review decision
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-md border border-line bg-surface-950/60 p-4">
            <p className="text-sm text-ink-secondary">
              <strong className="font-semibold text-ink">{selected?.name}</strong> to bowl over {challenge.situation.overToBowl} for{' '}
              {challenge.situation.bowlingTeam}.
            </p>
            <blockquote className="mt-3 border-l-2 border-line-strong pl-4 text-sm whitespace-pre-line text-ink">{trimmed}</blockquote>
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-leather-400">
              <AlertIcon className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="button" className={buttonStyles.primary} disabled={submitting} onClick={lock}>
              {submitting ? 'Locking…' : 'Lock decision'}
            </button>
            <button type="button" className={buttonStyles.secondary} disabled={submitting} onClick={() => setStep('compose')}>
              Edit
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}
