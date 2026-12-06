import { env } from '../../config/env.js';
import { type ReasoningEvaluator, createGeminiEvaluator } from './gemini-evaluator.js';

/**
 * Supplies the model client. Built lazily from GEMINI_API_KEY / GEMINI_MODEL;
 * null when no key is configured (evaluation then reports AI_NOT_CONFIGURED
 * and never pretends to have evaluated anything). Tests replace it with a mock.
 */

let override: ReasoningEvaluator | null | undefined;
let fromEnv: ReasoningEvaluator | null | undefined;

export function getReasoningEvaluator(): ReasoningEvaluator | null {
  if (override !== undefined) return override;
  if (fromEnv === undefined) {
    fromEnv = env.GEMINI_API_KEY
      ? createGeminiEvaluator({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, timeoutMs: env.GEMINI_TIMEOUT_MS })
      : null;
  }
  return fromEnv;
}

/** Tests only: a mock evaluator, null (= not configured) or undefined (= back to env). */
export function setReasoningEvaluatorForTesting(evaluator: ReasoningEvaluator | null | undefined): void {
  override = evaluator;
}
