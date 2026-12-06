/** Response types for /api/captain-mode/*. Mirrors backend/src/services/captain-mode/challenges.service.ts. */

export type PressureLevel = 'high' | 'medium' | 'low';

export interface ChallengeMatch {
  competition: string | null;
  season: string | null;
  date: string;
  venue: string | null;
  city: string | null;
  teamA: string;
  teamB: string;
  gender: string | null;
  dataset: string | null;
}

export interface Situation {
  innings: number;
  overToBowl: number;
  oversCompleted: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number;
  currentRunRate: number | null;
  requiredRunRate: number | null;
  phase: 'middle' | 'death';
  pressure: { level: PressureLevel; rule: string };
  summary: string;
}

export interface ChallengeSummary {
  id: string;
  decisionType: 'bowler_selection';
  historical: true;
  match: ChallengeMatch;
  situation: Situation;
  candidateCount: number;
  submitted: boolean;
}

export interface BowlingStatistics {
  matches: number;
  innings: number;
  balls: number;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  average: number | null;
  strikeRate: number | null;
  dotBallPercentage: number | null;
}

export interface DeathBowlingStatistics {
  balls: number;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  dotBallPercentage: number | null;
}

export interface MatchupStatistics {
  ballsFaced: number;
  runs: number;
  dismissals: number;
  strikeRate: number | null;
  dotBalls: number;
  fours: number;
  sixes: number;
}

export interface BowlerStatistics {
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  bowling: BowlingStatistics;
  deathOvers: DeathBowlingStatistics;
  recentForm: {
    matches: { date: string; opponent: string; competition: string | null; balls: number; runsConceded: number; wickets: number }[];
    balls: number;
    runsConceded: number;
    wickets: number;
    economy: number | null;
  };
  vsBatters: Record<string, MatchupStatistics>;
}

export interface Candidate {
  id: string;
  name: string;
  thisInnings: {
    overs: number;
    balls: number;
    runsConceded: number;
    wickets: number;
    oversRemaining: number;
    bowledThisInnings: boolean;
  };
  statistics: BowlerStatistics | null;
}

export interface BatterAtCrease {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  statistics: {
    batting: {
      innings: number;
      runs: number;
      ballsFaced: number;
      dismissals: number;
      average: number | null;
      strikeRate: number | null;
      fours: number;
      sixes: number;
      deathBallsFaced: number;
      deathRuns: number;
      deathStrikeRate: number | null;
    };
  } | null;
}

export type UnavailableReason = 'quota_complete' | 'bowled_previous_over' | 'left_mid_over';

export interface Decision {
  id: string;
  challengeId: string;
  decisionType: string;
  bowler: { id: string | null; name: string | null };
  reasoning: string;
  submittedAt: string;
  lockedAt: string | null;
  status: 'locked' | 'draft';
}

export interface ChallengeDetail {
  id: string;
  decisionType: 'bowler_selection';
  historical: true;
  match: ChallengeMatch;
  situation: Situation;
  firstInnings: { battingTeam: string; runs: number; wickets: number; legalBalls: number } | null;
  overs: { over: number; runs: number; wickets: number }[];
  batting: {
    striker: BatterAtCrease;
    nonStriker: BatterAtCrease;
    partnership: { runs: number; balls: number };
    yetToBat: { id: string; name: string }[];
  };
  candidates: Candidate[];
  unavailable: {
    id: string;
    name: string;
    reason: UnavailableReason;
    overs: number;
    balls: number;
    runsConceded: number;
    wickets: number;
  }[];
  statisticsAsOf: string;
  cutoffRule: string;
  yourDecision: Decision | null;
}

/** AI Reasoning Coach result (stored once per decision, never changed). */
export interface ReasoningEvaluation {
  id: string;
  decisionId: string;
  rubricVersion: string;
  model: string;
  evaluatedAt: string;
  totalScore: number;
  maxScore: number;
  reasoningQuality: 'strong' | 'good' | 'developing' | 'weak' | null;
  scores: {
    statisticalReasoning: number;
    tacticalUnderstanding: number;
    riskAssessment: number;
    decisionJustification: number;
  };
  maxPerDimension: number;
  summary: string;
  strengths: string[];
  improvements: string[];
  missedFactors: string[];
  evidence: { claim: string; source: string; interpretation: string }[];
}

/** Captain vs You: one bowler's figures, all from before the over (snapshot only). */
export interface ComparisonBowler {
  id: string;
  name: string;
  thisInnings: {
    overs: number;
    balls: number;
    runsConceded: number;
    wickets: number;
    economy: number | null;
    oversRemaining: number;
    bowledThisInnings: boolean;
  };
  preMatch: {
    matches: number;
    balls: number;
    wickets: number;
    economy: number | null;
    average: number | null;
    strikeRate: number | null;
    dotBallPercentage: number | null;
  } | null;
  deathOvers: { balls: number; wickets: number; economy: number | null } | null;
  recentForm: { matches: number; balls: number; wickets: number; economy: number | null } | null;
  vsBatters: {
    batter: string;
    atCrease: 'striker' | 'non-striker';
    ballsFaced: number;
    runs: number;
    dismissals: number;
    strikeRate: number | null;
    smallSample: boolean;
  }[];
  smallSamples: string[];
}

export interface ComparisonMetric {
  key: string;
  label: string;
  unit: string;
  direction: 'lower' | 'higher' | 'none';
  you: number | null;
  captain: number | null;
  youRank: number | null;
  captainRank: number | null;
  rankedOptions: number;
  edge: 'you' | 'captain' | 'level' | null;
  smallSample: { you: boolean; captain: boolean };
}

export interface InterpretationPoint {
  point: string;
  basis: string;
}

/** GET /api/captain-mode/decisions/:id/comparison (locked + evaluated decisions only). */
export interface CaptainComparison {
  decisionId: string;
  challengeId: string;
  reasoning: string;
  lockedAt: string;
  sameChoice: boolean;
  situation: Situation;
  optionsCount: number;
  you: { bowler: { id: string; name: string } };
  captain: { bowler: { id: string; name: string }; team: string; documented: string };
  bowlers: { you: ComparisonBowler; captain: ComparisonBowler };
  metrics: ComparisonMetric[];
  facts: string[];
  interpretations: { captain: InterpretationPoint[]; you: InterpretationPoint[] };
  unknowns: string[];
  notes: string[];
  statisticsAsOf: string;
  cutoffRule: string;
  evaluation: Pick<ReasoningEvaluation, 'id' | 'totalScore' | 'maxScore' | 'reasoningQuality' | 'scores' | 'maxPerDimension' | 'summary'>;
}
