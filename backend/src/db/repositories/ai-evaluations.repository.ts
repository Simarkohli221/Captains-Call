import type { Queryable } from '../pool.js';

/** Fixed rubric: four criteria, each scored 0–25; total is their sum (0–100). */
export interface RubricScores {
  statisticalReasoning: number;
  tacticalUnderstanding: number;
  riskAssessment: number;
  justification: number;
}

export type ReasoningQuality = 'strong' | 'good' | 'developing' | 'weak';

/** One observation in an evaluation, tied to a field of the evaluation context. */
export interface EvaluationEvidence {
  claim: string;
  source: string;
  interpretation: string;
}

export interface NewAiEvaluation {
  captainDecisionId: string;
  scores: RubricScores;
  /** Overall summary. */
  feedback: string;
  strengths: string[];
  /** How the reasoning could improve (the API calls these "improvements"). */
  weaknesses: string[];
  missedFactors?: string[];
  evidence?: EvaluationEvidence[];
  reasoningQuality?: ReasoningQuality | null;
  /** SHA-256 (hex) of the exact context sent to the model. */
  contextSha256?: string | null;
  evaluationRubricVersion: string;
  model: string;
}

export interface AiEvaluation {
  id: string;
  captainDecisionId: string;
  statisticalReasoningScore: number;
  tacticalUnderstandingScore: number;
  riskAssessmentScore: number;
  justificationScore: number;
  totalScore: number;
  feedback: string;
  strengths: string[];
  weaknesses: string[];
  missedFactors: string[];
  evidence: EvaluationEvidence[];
  reasoningQuality: ReasoningQuality | null;
  contextSha256: string | null;
  evaluationRubricVersion: string;
  model: string;
  evaluatedAt: Date;
}

const EVALUATION_COLUMNS = `
  id,
  captain_decision_id          AS "captainDecisionId",
  statistical_reasoning_score  AS "statisticalReasoningScore",
  tactical_understanding_score AS "tacticalUnderstandingScore",
  risk_assessment_score        AS "riskAssessmentScore",
  justification_score          AS "justificationScore",
  total_score                  AS "totalScore",
  feedback,
  strengths,
  weaknesses,
  missed_factors               AS "missedFactors",
  evidence,
  reasoning_quality            AS "reasoningQuality",
  context_sha256               AS "contextSha256",
  evaluation_rubric_version    AS "evaluationRubricVersion",
  model,
  evaluated_at                 AS "evaluatedAt"`;

export function totalRubricScore(scores: RubricScores): number {
  return scores.statisticalReasoning + scores.tacticalUnderstanding + scores.riskAssessment + scores.justification;
}

/**
 * Persists an evaluation. The database only accepts it for a locked decision,
 * accepts at most one per decision, and never allows it to be modified.
 */
export async function saveEvaluation(db: Queryable, input: NewAiEvaluation): Promise<AiEvaluation> {
  const { scores } = input;
  const result = await db.query<AiEvaluation>(
    `INSERT INTO ai_evaluations (
       captain_decision_id, statistical_reasoning_score, tactical_understanding_score,
       risk_assessment_score, justification_score, total_score,
       feedback, strengths, weaknesses, missed_factors, evidence, reasoning_quality, context_sha256,
       evaluation_rubric_version, model
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12, $13, $14, $15)
     RETURNING ${EVALUATION_COLUMNS}`,
    [
      input.captainDecisionId,
      scores.statisticalReasoning,
      scores.tacticalUnderstanding,
      scores.riskAssessment,
      scores.justification,
      totalRubricScore(scores),
      input.feedback,
      JSON.stringify(input.strengths),
      JSON.stringify(input.weaknesses),
      JSON.stringify(input.missedFactors ?? []),
      JSON.stringify(input.evidence ?? []),
      input.reasoningQuality ?? null,
      input.contextSha256 ?? null,
      input.evaluationRubricVersion,
      input.model,
    ],
  );
  return result.rows[0]!;
}

export async function getEvaluationForDecision(db: Queryable, captainDecisionId: string): Promise<AiEvaluation | null> {
  const result = await db.query<AiEvaluation>(
    `SELECT ${EVALUATION_COLUMNS} FROM ai_evaluations WHERE captain_decision_id = $1`,
    [captainDecisionId],
  );
  return result.rows[0] ?? null;
}
