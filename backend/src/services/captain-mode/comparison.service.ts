import type pg from 'pg';
import { revealActualDecision } from '../../db/repositories/actual-decisions.repository.js';
import { BOWLER_SELECTION, getChallenge, getDecision } from '../../db/repositories/captain-challenges.repository.js';
import { HttpError } from '../../middleware/error-handler.js';
import { toEvaluationView } from '../ai-coach/evaluation.service.js';
import { ComparisonError, buildComparison } from './comparison.js';

/**
 * Captain vs You: reveals the real captain's bowler for the participant's own
 * decision. Access order (all enforced here, in the backend):
 *
 *   own bowler-selection decision (else 404, nothing revealed)
 *   → locked (else 409 DECISION_NOT_LOCKED)
 *   → AI evaluation stored (else 409 EVALUATION_REQUIRED; actual_decisions is
 *     not even queried: revealActualDecision checks first)
 *   → reveal (records the first reveal time) → comparison from the snapshot.
 *
 * Only the captain's bowler identity leaves actual_decisions. The recorded
 * outcome of the over (actual_outcome) and its source are never returned.
 */
export async function getCaptainComparison(pool: pg.Pool, input: { decisionId: string; participantId: string }) {
  const decision = await getDecision(pool, input.decisionId);
  if (!decision || decision.participantId !== input.participantId || decision.decisionType !== BOWLER_SELECTION) {
    throw new HttpError(404, 'DECISION_NOT_FOUND', 'Decision not found');
  }
  if (!decision.lockedAt) {
    throw new HttpError(409, 'DECISION_NOT_LOCKED', 'Lock your decision before comparing it with the captain');
  }

  const reveal = await revealActualDecision(pool, decision.id);
  switch (reveal.status) {
    case 'decision_not_found':
      throw new HttpError(404, 'DECISION_NOT_FOUND', 'Decision not found');
    case 'not_evaluated':
      throw new HttpError(
        409,
        'EVALUATION_REQUIRED',
        'Get your reasoning evaluated by the AI coach first. The captain’s choice is revealed only after your decision has been evaluated.',
      );
    case 'actual_not_available':
      throw new HttpError(404, 'ACTUAL_DECISION_NOT_AVAILABLE', 'The real captain’s decision is not recorded for this challenge');
  }

  const actualBowlerId = (reveal.actual.actualDecision as { bowlerId?: unknown }).bowlerId;
  const userBowlerId = (decision.selectedOption as { bowlerId?: unknown }).bowlerId;
  const challenge = await getChallenge(pool, decision.challengeId);
  if (!challenge || typeof actualBowlerId !== 'string' || typeof userBowlerId !== 'string') {
    throw new HttpError(422, 'COMPARISON_NOT_POSSIBLE', 'This decision cannot be compared with the captain’s');
  }

  let comparison;
  try {
    comparison = buildComparison(challenge, userBowlerId, actualBowlerId);
  } catch (error) {
    if (error instanceof ComparisonError) throw new HttpError(422, 'COMPARISON_NOT_POSSIBLE', error.message);
    throw error;
  }

  const evaluation = toEvaluationView(reveal.evaluation);
  return {
    decisionId: decision.id,
    challengeId: decision.challengeId,
    reasoning: decision.reasoning,
    lockedAt: decision.lockedAt,
    ...comparison,
    evaluation: {
      id: evaluation.id,
      totalScore: evaluation.totalScore,
      maxScore: evaluation.maxScore,
      reasoningQuality: evaluation.reasoningQuality,
      scores: evaluation.scores,
      maxPerDimension: evaluation.maxPerDimension,
      summary: evaluation.summary,
    },
  };
}
