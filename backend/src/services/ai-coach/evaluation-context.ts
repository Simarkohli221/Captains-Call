import { createHash } from 'node:crypto';
import type { EvaluationInputRow } from '../../db/repositories/evaluation-inputs.repository.js';
import { CUTOFF_RULE, classifySituation } from '../captain-mode/challenges.service.js';
import type {
  BatterAtCrease,
  BowlingCandidate,
  DecisionState,
  OverSummary,
  UnavailableBowler,
} from '../captain-mode/match-state.js';
import type {
  BatterSnapshotStatistics,
  BowlerSnapshotStatistics,
  MatchupStatistics,
} from '../captain-mode/statistics.js';
import { RUBRIC_VERSION } from './rubric.js';

/**
 * Builds the evaluation context sent to the AI coach, from ONE row of the
 * evaluation_inputs view (frozen snapshot + locked decision + reason + static
 * match facts). Pure: no database access, no clock, so the same row always
 * gives byte-identical JSON (and the same SHA-256).
 *
 * All numbers come from the snapshot, computed by the backend when the
 * challenge was generated, using only games played before the match date. The model only
 * interprets them. Nothing here can describe the over being decided or
 * anything after it: the snapshot does not contain it.
 */

/** Below these, a figure is flagged as a small sample (same thresholds as the UI). */
export const SMALL_SAMPLE = {
  careerBalls: 120,
  deathBalls: 60,
  matchupBalls: 30,
  batterBalls: 100,
} as const;

/** What the dataset simply does not record, so the model does not assume it. */
export const NOT_IN_DATASET = [
  'bowling style or arm (pace/spin, left/right)',
  'player roles',
  'pitch, weather and dew',
  'field settings',
  'injuries and fitness',
  'ball-tracking data',
  'the result of this match and anything after this decision point',
] as const;

export class EvaluationContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvaluationContextError';
  }
}

interface BowlerContext {
  name: string;
  thisInnings: {
    oversBowled: number;
    legalBalls: number;
    runsConceded: number;
    wickets: number;
    oversRemaining: number;
    hasBowledThisInnings: boolean;
  };
  preMatch: {
    t20Bowling: BowlerSnapshotStatistics['bowling'] | null;
    deathOvers: BowlerSnapshotStatistics['deathOvers'] | null;
    recentForm: {
      matchesConsidered: number;
      legalBalls: number;
      runsConceded: number;
      wickets: number;
      economy: number | null;
      matches: BowlerSnapshotStatistics['recentForm']['matches'];
    } | null;
    vsBattersAtCrease: ({ batter: string; atCrease: 'striker' | 'non-striker' } & MatchupStatistics)[];
  };
  sampleSize: {
    careerBalls: number;
    deathOverBalls: number;
    smallCareerSample: boolean;
    smallDeathSample: boolean;
  };
}

export interface EvaluationContext {
  task: 'bowler_selection';
  rubricVersion: string;
  match: {
    format: string;
    competition: string | null;
    season: string | null;
    date: string;
    venue: string | null;
    teams: [string, string];
  };
  situation: {
    innings: number;
    overAboutToBeBowled: number;
    oversCompleted: number;
    battingTeam: string;
    bowlingTeam: string;
    userCaptains: string;
    score: number;
    wickets: number;
    wicketsInHand: number;
    target: number | null;
    runsRequired: number | null;
    ballsRemaining: number;
    currentRunRate: number | null;
    requiredRunRate: number | null;
    phase: 'middle' | 'death';
    pressure: { level: string; rule: string };
  };
  firstInnings: DecisionState['firstInnings'];
  runsPerOverSoFar: OverSummary[];
  battersAtCrease: {
    striker: BatterContext;
    nonStriker: BatterContext;
    partnership: { runs: number; balls: number };
    stillToBat: { count: number; names: string[]; note: string };
  };
  selectedBowler: BowlerContext;
  alternatives: BowlerContext[];
  unavailableBowlers: { name: string; reason: string; oversBowled: number; runsConceded: number; wickets: number }[];
  dataNotes: {
    statisticsAsOf: string;
    cutoffRule: string;
    deathOvers: string;
    ratios: string;
    smallSampleThresholds: typeof SMALL_SAMPLE;
    missingStatistics: string[];
    smallSamples: string[];
    notInDataset: readonly string[];
  };
  userDecision: { selectedBowler: string; reasoning: string };
}

interface BatterContext {
  name: string;
  thisInnings: { runs: number; balls: number; fours: number; sixes: number };
  preMatchT20Batting: BatterSnapshotStatistics['batting'] | null;
  sampleSize: { ballsFaced: number; smallSample: boolean };
}

const UNAVAILABLE_REASON: Record<string, string> = {
  quota_complete: 'has bowled the maximum 4 overs',
  bowled_previous_over: 'bowled the previous over (consecutive overs are not allowed)',
  left_mid_over: 'started an earlier over that another bowler finished (likely unavailable)',
};

interface Snapshot {
  batting: { striker: BatterAtCrease; nonStriker: BatterAtCrease; partnership: { runs: number; balls: number }; yetToBat: { id: string; name: string }[] };
  bowling: { candidates: BowlingCandidate[]; unavailable: UnavailableBowler[] };
  innings: { overs: OverSummary[]; firstInnings: DecisionState['firstInnings'] };
}

function readSnapshot(row: EvaluationInputRow): Snapshot {
  const players = row.availablePlayers as Partial<Snapshot> & { decisionType?: string };
  if (row.decisionType !== 'bowler_selection' || players.decisionType !== 'bowler_selection') {
    throw new EvaluationContextError('Only bowler-selection decisions can be evaluated');
  }
  if (!players.batting?.striker || !players.batting.nonStriker || !players.bowling?.candidates || !players.innings) {
    throw new EvaluationContextError('The challenge snapshot is incomplete');
  }
  return players as Snapshot;
}

export function buildEvaluationContext(row: EvaluationInputRow): EvaluationContext {
  const snapshot = readSnapshot(row);
  const stats = row.playerStatistics as Record<string, BowlerSnapshotStatistics | BatterSnapshotStatistics | undefined>;
  const missing: string[] = [];
  const small: string[] = [];

  const { striker, nonStriker } = snapshot.batting;
  const atCrease = [
    { batter: striker, atCrease: 'striker' as const },
    { batter: nonStriker, atCrease: 'non-striker' as const },
  ];

  const batter = (b: BatterAtCrease): BatterContext => {
    const s = stats[b.id];
    const batting = s && s.role === 'batter_at_crease' ? s.batting : null;
    const balls = batting?.ballsFaced ?? 0;
    if (!batting || batting.ballsFaced === 0) {
      missing.push(`${b.name}: no T20 batting record before this match`);
    } else {
      if (batting.average === null) missing.push(`${b.name}: batting average unavailable (never dismissed)`);
      if (batting.deathStrikeRate === null) missing.push(`${b.name}: death-over strike rate unavailable (no death-over balls faced)`);
      if (balls < SMALL_SAMPLE.batterBalls) small.push(`${b.name}: only ${balls} T20 balls faced before this match`);
    }
    return {
      name: b.name,
      thisInnings: { runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes },
      preMatchT20Batting: batting,
      sampleSize: { ballsFaced: balls, smallSample: balls < SMALL_SAMPLE.batterBalls },
    };
  };

  const bowler = (c: BowlingCandidate): BowlerContext => {
    const s = stats[c.id];
    const record = s && s.role === 'bowling_option' ? s : null;
    const careerBalls = record?.bowling.balls ?? 0;
    const deathBalls = record?.deathOvers.balls ?? 0;
    if (!record || careerBalls === 0) {
      missing.push(`${c.name}: no T20 bowling record before this match`);
    } else {
      if (record.bowling.average === null || record.bowling.strikeRate === null) {
        missing.push(`${c.name}: bowling average and strike rate unavailable (no wickets before this match)`);
      }
      if (deathBalls === 0) missing.push(`${c.name}: no death-over (16–20) bowling before this match`);
      if (careerBalls < SMALL_SAMPLE.careerBalls) small.push(`${c.name}: only ${careerBalls} T20 balls bowled before this match`);
      if (deathBalls > 0 && deathBalls < SMALL_SAMPLE.deathBalls) {
        small.push(`${c.name}: only ${deathBalls} death-over balls before this match`);
      }
      if (record.recentForm.matches.length === 0) missing.push(`${c.name}: no recent T20 bowling form`);
    }
    const vs = atCrease.map(({ batter: b, atCrease: where }) => {
      const m = record?.vsBatters[b.id] ?? { ballsFaced: 0, runs: 0, dismissals: 0, strikeRate: null, dotBalls: 0, fours: 0, sixes: 0 };
      if (m.ballsFaced === 0) missing.push(`${c.name} vs ${b.name}: no previous head-to-head balls`);
      else if (m.ballsFaced < SMALL_SAMPLE.matchupBalls) small.push(`${c.name} vs ${b.name}: only ${m.ballsFaced} head-to-head balls`);
      return { batter: b.name, atCrease: where, ...m };
    });
    return {
      name: c.name,
      thisInnings: {
        oversBowled: c.overs,
        legalBalls: c.balls,
        runsConceded: c.runsConceded,
        wickets: c.wickets,
        oversRemaining: c.oversRemaining,
        hasBowledThisInnings: c.bowledThisInnings,
      },
      preMatch: {
        t20Bowling: record?.bowling ?? null,
        deathOvers: record?.deathOvers ?? null,
        recentForm: record
          ? {
              matchesConsidered: record.recentForm.matches.length,
              legalBalls: record.recentForm.balls,
              runsConceded: record.recentForm.runsConceded,
              wickets: record.recentForm.wickets,
              economy: record.recentForm.economy,
              matches: record.recentForm.matches,
            }
          : null,
        vsBattersAtCrease: vs,
      },
      sampleSize: {
        careerBalls,
        deathOverBalls: deathBalls,
        smallCareerSample: careerBalls < SMALL_SAMPLE.careerBalls,
        smallDeathSample: deathBalls < SMALL_SAMPLE.deathBalls,
      },
    };
  };

  const selectedId = (row.selectedOption as { bowlerId?: unknown }).bowlerId;
  const selected = snapshot.bowling.candidates.find((c) => c.id === selectedId);
  if (!selected) throw new EvaluationContextError('The selected bowler is not one of the challenge options');

  const strikerContext = batter(striker);
  const nonStrikerContext = batter(nonStriker);
  const selectedContext = bowler(selected);
  const alternatives = snapshot.bowling.candidates.filter((c) => c.id !== selected.id).map(bowler);

  const remainingBalls = row.remainingBalls ?? Math.max(0, (20 - row.overNumber) * 6);
  const situation = classifySituation({
    innings: row.innings,
    overNumber: row.overNumber,
    battingTeam: row.battingTeam,
    bowlingTeam: row.bowlingTeam,
    score: row.score,
    wickets: row.wickets,
    target: row.target,
    requiredRuns: row.requiredRuns,
    remainingBalls,
  });

  return {
    task: 'bowler_selection',
    rubricVersion: RUBRIC_VERSION,
    match: {
      format: row.format,
      competition: row.competition,
      season: row.season,
      date: row.matchDate,
      venue: row.venue,
      teams: [row.teamA, row.teamB],
    },
    situation: {
      innings: situation.innings,
      overAboutToBeBowled: situation.overToBowl,
      oversCompleted: situation.oversCompleted,
      battingTeam: situation.battingTeam,
      bowlingTeam: situation.bowlingTeam,
      userCaptains: situation.bowlingTeam,
      score: situation.score,
      wickets: situation.wickets,
      wicketsInHand: 10 - situation.wickets,
      target: situation.target,
      runsRequired: situation.requiredRuns,
      ballsRemaining: situation.remainingBalls,
      currentRunRate: situation.currentRunRate,
      requiredRunRate: situation.requiredRunRate,
      phase: situation.phase,
      pressure: situation.pressure,
    },
    firstInnings: snapshot.innings.firstInnings,
    runsPerOverSoFar: snapshot.innings.overs,
    battersAtCrease: {
      striker: strikerContext,
      nonStriker: nonStrikerContext,
      partnership: snapshot.batting.partnership,
      stillToBat: {
        count: snapshot.batting.yetToBat.length,
        names: snapshot.batting.yetToBat.map((p) => p.name),
        note: 'Batting order is not recorded; names are alphabetical.',
      },
    },
    selectedBowler: selectedContext,
    alternatives,
    unavailableBowlers: (snapshot.bowling.unavailable ?? []).map((u) => ({
      name: u.name,
      reason: UNAVAILABLE_REASON[u.reason] ?? u.reason,
      oversBowled: u.overs,
      runsConceded: u.runsConceded,
      wickets: u.wickets,
    })),
    dataNotes: {
      statisticsAsOf: row.statisticsAsOf,
      cutoffRule: CUTOFF_RULE,
      deathOvers: 'Death overs are overs 16–20.',
      ratios: 'Ratios are null when undefined (e.g. average with no wickets): treat null as unavailable, never as zero. Economy = runs per 6 legal balls; strike rate (bowling) = balls per wicket; strike rate (batting/matchup) = runs per 100 balls.',
      smallSampleThresholds: SMALL_SAMPLE,
      missingStatistics: missing,
      smallSamples: small,
      notInDataset: NOT_IN_DATASET,
    },
    userDecision: {
      selectedBowler: selected.name,
      reasoning: row.reasoningText,
    },
  };
}

/** Canonical JSON (fixed key order, from construction) and its SHA-256. */
export function serializeContext(context: EvaluationContext): { json: string; sha256: string } {
  const json = JSON.stringify(context);
  return { json, sha256: createHash('sha256').update(json).digest('hex') };
}
