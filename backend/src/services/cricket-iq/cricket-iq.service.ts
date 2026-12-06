import type pg from 'pg';
import type { Queryable } from '../../db/pool.js';
import { revealComparisonHistory } from '../../db/repositories/actual-decisions.repository.js';
import { getIqAggregate, getIqProgression, listIqHistory } from '../../db/repositories/cricket-iq.repository.js';
import { DIMENSION_MAX, RUBRIC_VERSION } from '../ai-coach/rubric.js';
import { classifySituation } from '../captain-mode/challenges.service.js';
import {
  CONFIDENCE_BANDS,
  IQ_DIMENSIONS,
  IQ_METHOD,
  analyzeDimensions,
  ceilingFor,
  computeCricketIq,
} from './scoring.js';

/**
 * Cricket IQ for ONE participant, recalculated from their stored evaluations
 * on every request (nothing is stored, nothing can drift). Read-only, never
 * calls the AI model, and only ever sees the requesting participant's rows.
 */

const round2 = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

export function methodology(availableChallenges: number) {
  return {
    rubricVersion: RUBRIC_VERSION,
    ...IQ_METHOD,
    confidenceBands: CONFIDENCE_BANDS,
    availableChallenges,
    theoreticalMaximum: ceilingFor(availableChallenges),
    formula: {
      adjustedMean: `(n × mean + ${IQ_METHOD.priorWeight} × ${IQ_METHOD.neutralPrior}) ÷ (n + ${IQ_METHOD.priorWeight})`,
      consistencyPenalty: `min(${IQ_METHOD.penaltyCap}, ${IQ_METHOD.penaltyPerStandardDeviation} × sample standard deviation)`,
      cricketIq: 'round(adjusted mean − consistency penalty), between 0 and 100',
    },
  };
}

export async function getCricketIqSummary(db: Queryable, participantId: string) {
  const [aggregate, progression] = await Promise.all([
    getIqAggregate(db, participantId, RUBRIC_VERSION),
    getIqProgression(db, participantId, RUBRIC_VERSION),
  ]);
  const n = aggregate.evaluated;
  const iq = computeCricketIq({ n, mean: aggregate.meanTotal, standardDeviation: aggregate.sdTotal });
  const averages = {
    statisticalReasoning: aggregate.meanStatistical,
    tacticalUnderstanding: aggregate.meanTactical,
    riskAssessment: aggregate.meanRisk,
    decisionJustification: aggregate.meanJustification,
  };
  return {
    counts: {
      attempted: aggregate.attempted,
      evaluated: n,
      awaitingEvaluation: aggregate.awaitingEvaluation,
      otherRubricEvaluations: aggregate.otherRubricEvaluations,
      availableChallenges: aggregate.availableChallenges,
    },
    cricketIq: iq,
    averageReasoningScore: round2(aggregate.meanTotal),
    dimensions: IQ_DIMENSIONS.map((d) => ({
      key: d.key,
      label: d.label,
      average: round2(averages[d.key]),
      max: DIMENSION_MAX,
    })),
    areas: analyzeDimensions(n, averages),
    progression: progression.map((row) => {
      const point = computeCricketIq({ n: row.n, mean: row.mean, standardDeviation: row.sd });
      return {
        index: row.n,
        decisionId: row.decisionId,
        challengeId: row.challengeId,
        label: `${row.teamA} v ${row.teamB}, over ${row.overToBowl}`,
        evaluatedAt: row.evaluatedAt,
        score: row.score,
        runningMean: round2(row.mean),
        cricketIq: point.score,
        confidence: point.confidence,
      };
    }),
    firstEvaluatedAt: aggregate.firstEvaluatedAt,
    lastEvaluatedAt: aggregate.lastEvaluatedAt,
    methodology: methodology(aggregate.availableChallenges),
  };
}

export async function getCricketIqHistory(db: Queryable, participantId: string, options: { limit: number; offset: number }) {
  const { rows, total } = await listIqHistory(db, participantId, options);
  return {
    total,
    rows: rows.map((row) => ({
      decisionId: row.decisionId,
      challengeId: row.challengeId,
      bowler: row.bowlerName,
      lockedAt: row.lockedAt,
      match: { competition: row.competition, season: row.season, date: row.matchDate, teamA: row.teamA, teamB: row.teamB },
      situation: classifySituation(row),
      status:
        row.evaluationId === null
          ? ('awaiting_evaluation' as const)
          : row.rubricVersion === RUBRIC_VERSION
            ? ('evaluated' as const)
            : ('other_rubric' as const),
      evaluation:
        row.evaluationId === null
          ? null
          : {
              id: row.evaluationId,
              rubricVersion: row.rubricVersion,
              countsTowardIq: row.rubricVersion === RUBRIC_VERSION,
              totalScore: row.totalScore,
              reasoningQuality: row.reasoningQuality,
              scores: {
                statisticalReasoning: row.statisticalReasoning,
                tacticalUnderstanding: row.tacticalUnderstanding,
                riskAssessment: row.riskAssessment,
                decisionJustification: row.decisionJustification,
              },
              summary: row.summary,
              evaluatedAt: row.evaluatedAt,
            },
    })),
  };
}

export async function getCaptainComparisonHistory(pool: pg.Pool, participantId: string) {
  const rows = await revealComparisonHistory(pool, participantId);
  return rows.map((row) => ({
    decisionId: row.decisionId,
    challengeId: row.challengeId,
    lockedAt: row.lockedAt,
    match: { teamA: row.teamA, teamB: row.teamB, date: row.matchDate },
    overToBowl: row.overToBowl,
    bowlingTeam: row.bowlingTeam,
    you: { id: row.yourBowlerId, name: row.yourBowlerName },
    captain: { id: row.captainBowlerId, name: row.captainBowlerName },
    sameChoice: row.yourBowlerId !== null && row.yourBowlerId === row.captainBowlerId,
    reasoningScore: row.totalScore,
    reasoningQuality: row.reasoningQuality,
  }));
}
