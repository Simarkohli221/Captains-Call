import type { Situation } from '../captain-mode/types';

/** Mirrors backend/src/services/cricket-iq (GET /api/cricket-iq/*). */

export type Confidence = 'provisional' | 'medium' | 'high';
export type IqStatus = 'no_evaluations' | 'insufficient' | Confidence;
export type DimensionKey = 'statisticalReasoning' | 'tacticalUnderstanding' | 'riskAssessment' | 'decisionJustification';
export type Quality = 'strong' | 'good' | 'developing' | 'weak';

export interface CricketIqResult {
  status: IqStatus;
  score: number | null;
  confidence: Confidence | null;
  evaluatedDecisions: number;
  decisionsNeeded: number;
  components: {
    mean: number;
    standardDeviation: number;
    adjustedMean: number;
    consistencyPenalty: number;
    unrounded: number;
  } | null;
  ceiling: number;
}

export interface ProgressionPoint {
  index: number;
  decisionId: string;
  challengeId: string;
  label: string;
  evaluatedAt: string;
  score: number;
  runningMean: number;
  cricketIq: number | null;
  confidence: Confidence | null;
}

export interface CricketIqSummary {
  counts: {
    attempted: number;
    evaluated: number;
    awaitingEvaluation: number;
    otherRubricEvaluations: number;
    availableChallenges: number;
  };
  cricketIq: CricketIqResult;
  averageReasoningScore: number | null;
  dimensions: { key: DimensionKey; label: string; average: number | null; max: number }[];
  areas: { status: 'no_evaluations' | 'insufficient' | 'balanced' | 'varied'; strongest: DimensionKey[]; weakest: DimensionKey[]; gap: number | null };
  progression: ProgressionPoint[];
  firstEvaluatedAt: string | null;
  lastEvaluatedAt: string | null;
  methodology: {
    rubricVersion: string;
    priorWeight: number;
    neutralPrior: number;
    penaltyPerStandardDeviation: number;
    penaltyCap: number;
    minimumDecisions: number;
    dimensionGap: number;
    maxScore: number;
    confidenceBands: { min: number; max: number | null; level: Confidence }[];
    availableChallenges: number;
    theoreticalMaximum: number;
    formula: { adjustedMean: string; consistencyPenalty: string; cricketIq: string };
  };
}

export interface IqHistoryRow {
  decisionId: string;
  challengeId: string;
  bowler: string | null;
  lockedAt: string;
  match: { competition: string | null; season: string | null; date: string; teamA: string; teamB: string };
  situation: Situation;
  status: 'evaluated' | 'other_rubric' | 'awaiting_evaluation';
  evaluation: {
    id: string;
    rubricVersion: string;
    countsTowardIq: boolean;
    totalScore: number;
    reasoningQuality: Quality | null;
    scores: Record<DimensionKey, number>;
    summary: string;
    evaluatedAt: string;
  } | null;
}

export interface ComparisonHistoryRow {
  decisionId: string;
  challengeId: string;
  lockedAt: string;
  match: { teamA: string; teamB: string; date: string };
  overToBowl: number;
  bowlingTeam: string;
  you: { id: string | null; name: string | null };
  captain: { id: string | null; name: string | null };
  sameChoice: boolean;
  reasoningScore: number;
  reasoningQuality: Quality | null;
}
