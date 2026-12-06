import type pg from 'pg';
import { env } from '../../config/env.js';
import type { Queryable } from '../../db/pool.js';
import { type AiEvaluation, getEvaluationForDecision, saveEvaluation } from '../../db/repositories/ai-evaluations.repository.js';
import { BOWLER_SELECTION, getDecision } from '../../db/repositories/captain-challenges.repository.js';
import { getEvaluationInput } from '../../db/repositories/evaluation-inputs.repository.js';
import { HttpError } from '../../middleware/error-handler.js';
import { EvaluationContextError, buildEvaluationContext, serializeContext } from './evaluation-context.js';
import { InvalidModelResponseError, type ValidatedEvaluation, validateModelResponse } from './evaluation-response.js';
import { EvaluatorError, type ReasoningEvaluator } from './gemini-evaluator.js';
import { getReasoningEvaluator } from './evaluator-registry.js';
import { DIMENSION_MAX, RUBRIC_VERSION, systemInstruction, userPrompt } from './rubric.js';
import { UsageLimiter, globalLimiter, participantLimiter } from './usage-limiter.js';

/**
 * AI Reasoning Coach workflow for one locked decision:
 *
 *   ownership → locked? → already evaluated? (return it, no model call)
 *   → exclusive per-decision lock → usage limits → context from
 *   evaluation_inputs ONLY → model call (bounded retries) → strict validation
 *   → backend-computed total → INSERT (DB: locked decision, one per decision,
 *   immutable) → return the stored row.
 *
 * Nothing here touches actual_decisions or deliveries. A failure stores
 * nothing and leaves the decision locked, so the request can be retried.
 */

const RETRY_NOTE = 'Your decision is still locked and nothing was saved, so you can try again.';
const RETRYABLE: ReadonlySet<string> = new Set(['timeout', 'unavailable', 'empty_response']);

export interface EvaluationDependencies {
  evaluator: ReasoningEvaluator | null;
  maxAttempts: number;
  limiters: { participant: UsageLimiter; global: UsageLimiter };
  sleep: (ms: number) => Promise<void>;
}

const defaultDependencies = (): EvaluationDependencies => ({
  evaluator: getReasoningEvaluator(),
  maxAttempts: env.GEMINI_MAX_ATTEMPTS,
  limiters: { participant: participantLimiter, global: globalLimiter },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

export function toEvaluationView(row: AiEvaluation) {
  return {
    id: row.id,
    decisionId: row.captainDecisionId,
    rubricVersion: row.evaluationRubricVersion,
    model: row.model,
    evaluatedAt: row.evaluatedAt,
    totalScore: row.totalScore,
    maxScore: DIMENSION_MAX * 4,
    reasoningQuality: row.reasoningQuality,
    scores: {
      statisticalReasoning: row.statisticalReasoningScore,
      tacticalUnderstanding: row.tacticalUnderstandingScore,
      riskAssessment: row.riskAssessmentScore,
      decisionJustification: row.justificationScore,
    },
    maxPerDimension: DIMENSION_MAX,
    summary: row.feedback,
    strengths: row.strengths,
    improvements: row.weaknesses,
    missedFactors: row.missedFactors,
    evidence: row.evidence,
  };
}

export type EvaluationView = ReturnType<typeof toEvaluationView>;

/** The participant's own locked bowler-selection decision, or a 404. */
async function ownedDecision(db: Queryable, decisionId: string, participantId: string) {
  const decision = await getDecision(db, decisionId);
  if (!decision || decision.participantId !== participantId || decision.decisionType !== BOWLER_SELECTION) {
    throw new HttpError(404, 'DECISION_NOT_FOUND', 'Decision not found');
  }
  return decision;
}

export async function getParticipantEvaluation(db: Queryable, decisionId: string, participantId: string) {
  await ownedDecision(db, decisionId, participantId);
  const evaluation = await getEvaluationForDecision(db, decisionId);
  if (!evaluation) throw new HttpError(404, 'EVALUATION_NOT_FOUND', 'This decision has not been evaluated yet');
  return toEvaluationView(evaluation);
}

/** Model failure → user-facing HTTP error. Never includes the key, prompt or raw output. */
export function evaluationFailure(error: unknown): HttpError {
  if (error instanceof InvalidModelResponseError) {
    return new HttpError(502, 'AI_INVALID_RESPONSE', `The AI coach returned an evaluation that failed validation. ${RETRY_NOTE}`);
  }
  if (error instanceof EvaluatorError) {
    switch (error.kind) {
      case 'rate_limited':
        return new HttpError(429, 'AI_RATE_LIMITED', `The AI coach is receiving too many requests right now. ${RETRY_NOTE}`, {
          retryAfterSeconds: error.retryAfterSeconds ?? 60,
        });
      case 'quota_exhausted':
        return new HttpError(
          429,
          'AI_QUOTA_EXHAUSTED',
          `The AI coach has used up its Gemini API quota for now (free-tier quotas reset daily). ${RETRY_NOTE}`,
          error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds },
        );
      case 'timeout':
        return new HttpError(504, 'AI_TIMEOUT', `The AI coach took too long to respond. ${RETRY_NOTE}`);
      case 'configuration':
        return new HttpError(503, 'AI_CONFIGURATION_ERROR', 'The AI coach is misconfigured on the server: the Gemini API key or model was rejected.');
      default:
        return new HttpError(503, 'AI_UNAVAILABLE', `The AI coach is temporarily unavailable. ${RETRY_NOTE}`);
    }
  }
  throw error;
}

/** Calls the model at most maxAttempts times; retries only transient failures. */
export async function generateValidatedEvaluation(
  evaluator: ReasoningEvaluator,
  contextJson: string,
  deps: Pick<EvaluationDependencies, 'maxAttempts' | 'sleep'>,
): Promise<{ evaluation: ValidatedEvaluation; modelVersion: string; attempts: number }> {
  const request = { systemInstruction: systemInstruction(), userPrompt: userPrompt(contextJson) };
  // Evidence is checked against exactly what the model was sent.
  const context: unknown = JSON.parse(contextJson);
  let lastError: unknown;
  for (let attempt = 1; attempt <= deps.maxAttempts; attempt++) {
    try {
      const reply = await evaluator.generate(request);
      return { evaluation: validateModelResponse(reply.text, context), modelVersion: reply.modelVersion, attempts: attempt };
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof InvalidModelResponseError || (error instanceof EvaluatorError && RETRYABLE.has(error.kind));
      // Operator diagnostics. Only our own classified messages and validation
      // paths are logged: never the API key, the prompt or the model's raw text.
      // error.detail is Google's error status/reason/message, already redacted
      // and capped by googleErrorDetail; it is logged here and never returned.
      if (error instanceof EvaluatorError) {
        const detail = error.detail ? ` [google: ${error.detail}]` : '';
        console.warn(`[ai-coach] attempt ${attempt}/${deps.maxAttempts} failed (${error.kind}): ${error.message}${detail}`);
      } else if (error instanceof InvalidModelResponseError) {
        console.warn(`[ai-coach] attempt ${attempt}/${deps.maxAttempts} failed (invalid_response): ${error.issues.slice(0, 3).join('; ')}`);
      }
      if (!retryable || attempt === deps.maxAttempts) break;
      await deps.sleep(1_000 * 2 ** (attempt - 1));
    }
  }
  throw evaluationFailure(lastError);
}

const inFlight = new Map<string, Promise<EvaluationView>>();

/**
 * Evaluates a decision once. Returns { created: false } with the stored
 * evaluation when one already exists (no model call). Concurrent requests for
 * the same decision share one model call in this process; across processes a
 * PostgreSQL advisory lock admits one, and the UNIQUE constraint is the final
 * guard against a duplicate row.
 */
export async function requestEvaluation(
  pool: pg.Pool,
  input: { decisionId: string; participantId: string },
  overrides: Partial<EvaluationDependencies> = {},
): Promise<{ created: boolean; evaluation: EvaluationView }> {
  const deps = { ...defaultDependencies(), ...overrides };
  const decision = await ownedDecision(pool, input.decisionId, input.participantId);
  if (!decision.lockedAt) throw new HttpError(409, 'DECISION_NOT_LOCKED', 'Only a locked decision can be evaluated');

  const existing = await getEvaluationForDecision(pool, input.decisionId);
  if (existing) return { created: false, evaluation: toEvaluationView(existing) };

  const pending = inFlight.get(input.decisionId);
  if (pending) return { created: false, evaluation: await pending };

  const evaluator = deps.evaluator;
  if (!evaluator) {
    throw new HttpError(
      503,
      'AI_NOT_CONFIGURED',
      'The AI coach is not configured on this server (GEMINI_API_KEY is not set). Your decision is still locked.',
    );
  }

  let created = false;
  const run = (async () => {
    const client = await pool.connect();
    const lockKey = `ai-evaluation:${input.decisionId}`;
    let locked = false;
    try {
      const lock = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [lockKey]);
      locked = lock.rows[0]!.ok;
      if (!locked) {
        throw new HttpError(409, 'EVALUATION_IN_PROGRESS', 'This decision is already being evaluated. Check back in a moment.', {
          retryAfterSeconds: 10,
        });
      }
      // Another process may have finished while we waited for the lock.
      const stored = await getEvaluationForDecision(client, input.decisionId);
      if (stored) return toEvaluationView(stored);

      const row = await getEvaluationInput(client, input.decisionId);
      if (!row) throw new HttpError(409, 'DECISION_NOT_LOCKED', 'Only a locked decision can be evaluated');
      let context;
      try {
        context = buildEvaluationContext(row);
      } catch (error) {
        if (error instanceof EvaluationContextError) throw new HttpError(422, 'EVALUATION_NOT_POSSIBLE', error.message);
        throw error;
      }
      const { json, sha256 } = serializeContext(context);

      for (const [limiter, key] of [[deps.limiters.global, 'global'], [deps.limiters.participant, input.participantId]] as const) {
        const verdict = limiter.take(key);
        if (!verdict.ok) {
          throw new HttpError(
            429,
            'RATE_LIMITED',
            `Too many evaluation requests. Please wait about ${verdict.retryAfterSeconds} seconds. Your decision is still locked.`,
            { retryAfterSeconds: verdict.retryAfterSeconds },
          );
        }
      }

      const result = await generateValidatedEvaluation(evaluator, json, deps);
      try {
        const saved = await saveEvaluation(client, {
          captainDecisionId: input.decisionId,
          scores: result.evaluation.scores,
          feedback: result.evaluation.summary,
          strengths: result.evaluation.strengths,
          weaknesses: result.evaluation.improvements,
          missedFactors: result.evaluation.missedFactors,
          evidence: result.evaluation.evidence,
          reasoningQuality: result.evaluation.reasoningQuality,
          contextSha256: sha256,
          evaluationRubricVersion: RUBRIC_VERSION,
          model: result.modelVersion,
        });
        created = true;
        return toEvaluationView(saved);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          const winner = await getEvaluationForDecision(client, input.decisionId);
          if (winner) return toEvaluationView(winner);
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof HttpError && error.status >= 500) {
        console.warn(`[ai-coach] evaluation of ${input.decisionId} failed: ${error.code}`);
      }
      throw error;
    } finally {
      if (locked) await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]).catch(() => undefined);
      client.release();
    }
  })();

  inFlight.set(input.decisionId, run);
  try {
    const evaluation = await run;
    return { created, evaluation };
  } finally {
    inFlight.delete(input.decisionId);
  }
}
