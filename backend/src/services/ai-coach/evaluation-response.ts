import { z } from 'zod';
import { resolveEvidencePath } from './evidence-path.js';
import { DIMENSION_MAX, EVIDENCE_SOURCE_ROOTS, type ReasoningQualityLabel, qualityForTotal } from './rubric.js';

/**
 * The structured response the model must return, validated strictly before
 * anything is stored. The model's total_score is never trusted: the backend
 * computes the sum and rejects the response if they differ. Invalid responses
 * are rejected, never stored or "repaired".
 */

export const LIMITS = {
  summary: 700,
  item: 320,
  listItems: 5,
  evidenceMin: 1,
  evidenceMax: 6,
  claim: 320,
  source: 160,
  interpretation: 420,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max);

const score = z.number().int().min(0).max(DIMENSION_MAX);

const sourcePattern = new RegExp(`^(${EVIDENCE_SOURCE_ROOTS.join('|')})(?:$|[.\\[])`);

export const modelEvaluationSchema = z
  .object({
    scores: z
      .object({
        statistical_reasoning: score,
        tactical_understanding: score,
        risk_assessment: score,
        decision_justification: score,
      })
      .strict(),
    total_score: z.number().int().min(0).max(DIMENSION_MAX * 4),
    summary: text(LIMITS.summary),
    strengths: z.array(text(LIMITS.item)).max(LIMITS.listItems),
    improvements: z.array(text(LIMITS.item)).max(LIMITS.listItems),
    missed_factors: z.array(text(LIMITS.item)).max(LIMITS.listItems),
    evidence: z
      .array(
        z
          .object({
            claim: text(LIMITS.claim),
            source: text(LIMITS.source).regex(sourcePattern, {
              message: `must cite a context field starting with ${EVIDENCE_SOURCE_ROOTS.join(', ')}`,
            }),
            interpretation: text(LIMITS.interpretation),
          })
          .strict(),
      )
      .min(LIMITS.evidenceMin)
      .max(LIMITS.evidenceMax),
    reasoning_quality: z.enum(['strong', 'good', 'developing', 'weak']),
  })
  .strict();

export type ModelEvaluation = z.infer<typeof modelEvaluationSchema>;

export interface ValidatedEvaluation {
  scores: {
    statisticalReasoning: number;
    tacticalUnderstanding: number;
    riskAssessment: number;
    justification: number;
  };
  totalScore: number;
  reasoningQuality: ReasoningQualityLabel;
  summary: string;
  strengths: string[];
  improvements: string[];
  missedFactors: string[];
  evidence: { claim: string; source: string; interpretation: string }[];
}

export class InvalidModelResponseError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`The AI response failed validation: ${issues.slice(0, 5).join('; ')}`);
    this.name = 'InvalidModelResponseError';
    this.issues = issues;
  }
}

/**
 * Parses raw model text and validates it against the schema, the scoring rules
 * and the exact context the model was given (every evidence source path must
 * exist in it). Throws InvalidModelResponseError; one bad citation rejects the
 * whole response, which is never partially accepted.
 */
export function validateModelResponse(raw: string, context: unknown): ValidatedEvaluation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidModelResponseError(['response is not valid JSON']);
  }
  const result = modelEvaluationSchema.safeParse(parsed);
  if (!result.success) {
    throw new InvalidModelResponseError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  const r = result.data;
  const total =
    r.scores.statistical_reasoning + r.scores.tactical_understanding + r.scores.risk_assessment + r.scores.decision_justification;
  const issues: string[] = [];
  if (r.total_score !== total) issues.push(`total_score ${r.total_score} does not equal the sum of the scores (${total})`);
  const expectedQuality = qualityForTotal(total);
  if (r.reasoning_quality !== expectedQuality) {
    issues.push(`reasoning_quality "${r.reasoning_quality}" does not match the total ${total} (expected "${expectedQuality}")`);
  }
  r.evidence.forEach((item, i) => {
    const check = resolveEvidencePath(context, item.source);
    if (!check.ok) issues.push(`evidence.${i}.source ${check.reason}`);
  });
  if (issues.length > 0) throw new InvalidModelResponseError(issues);

  return {
    scores: {
      statisticalReasoning: r.scores.statistical_reasoning,
      tacticalUnderstanding: r.scores.tactical_understanding,
      riskAssessment: r.scores.risk_assessment,
      justification: r.scores.decision_justification,
    },
    totalScore: total,
    reasoningQuality: expectedQuality,
    summary: r.summary,
    strengths: r.strengths,
    improvements: r.improvements,
    missedFactors: r.missed_factors,
    evidence: r.evidence,
  };
}

/**
 * JSON Schema for Gemini structured output (responseJsonSchema). Uses only
 * keywords the API documents as supported; string lengths are not enforced by
 * the API, so the zod schema above remains the authority.
 */
export const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scores: {
      type: 'object',
      additionalProperties: false,
      properties: {
        statistical_reasoning: { type: 'integer', minimum: 0, maximum: DIMENSION_MAX },
        tactical_understanding: { type: 'integer', minimum: 0, maximum: DIMENSION_MAX },
        risk_assessment: { type: 'integer', minimum: 0, maximum: DIMENSION_MAX },
        decision_justification: { type: 'integer', minimum: 0, maximum: DIMENSION_MAX },
      },
      required: ['statistical_reasoning', 'tactical_understanding', 'risk_assessment', 'decision_justification'],
    },
    total_score: { type: 'integer', minimum: 0, maximum: DIMENSION_MAX * 4 },
    summary: { type: 'string', description: `1–3 sentences, at most ${LIMITS.summary} characters` },
    strengths: { type: 'array', maxItems: LIMITS.listItems, items: { type: 'string', description: `at most ${LIMITS.item} characters` } },
    improvements: { type: 'array', maxItems: LIMITS.listItems, items: { type: 'string', description: `at most ${LIMITS.item} characters` } },
    missed_factors: { type: 'array', maxItems: LIMITS.listItems, items: { type: 'string', description: `at most ${LIMITS.item} characters` } },
    evidence: {
      type: 'array',
      minItems: LIMITS.evidenceMin,
      maxItems: LIMITS.evidenceMax,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          claim: { type: 'string' },
          source: {
            type: 'string',
            description: 'Exact dotted path of an existing context field; list items by position, e.g. alternatives.0.name',
          },
          interpretation: { type: 'string' },
        },
        required: ['claim', 'source', 'interpretation'],
      },
    },
    reasoning_quality: { type: 'string', enum: ['strong', 'good', 'developing', 'weak'] },
  },
  required: ['scores', 'total_score', 'summary', 'strengths', 'improvements', 'missed_factors', 'evidence', 'reasoning_quality'],
} as const;
