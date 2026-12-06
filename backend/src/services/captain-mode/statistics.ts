import type {
  BattingCountsAsOf,
  BowlingCountsAsOf,
  BowlingFormLine,
  MatchupCountsAsOf,
} from '../../db/repositories/historical-statistics.repository.js';

/**
 * Turns as-of counts into the statistics stored in a snapshot. Ratios follow
 * the project rule: 2 decimal places, half up, and null (shown as N/A) when
 * the denominator is zero. A player with no prior record gets zero counts and
 * null ratios: never invented figures.
 */

/** numerator × factor ÷ denominator, 2 dp half up; null when the denominator is 0. */
export function ratio(numerator: number, denominator: number, factor = 1): number | null {
  if (denominator === 0) return null;
  // Integers in, so an exact half (k + 0.5) is exactly representable and rounds up.
  return Math.round((numerator * factor * 100) / denominator) / 100;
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

export interface BowlingForm {
  matches: { date: string; opponent: string; competition: string | null; balls: number; runsConceded: number; wickets: number }[];
  balls: number;
  runsConceded: number;
  wickets: number;
  economy: number | null;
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

export interface BattingStatistics {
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
}

export interface BowlerSnapshotStatistics {
  role: 'bowling_option';
  name: string;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  bowling: BowlingStatistics;
  deathOvers: DeathBowlingStatistics;
  recentForm: BowlingForm;
  /** Keyed by the id of each batter at the crease; zero counts when they never met. */
  vsBatters: Record<string, MatchupStatistics>;
}

export interface BatterSnapshotStatistics {
  role: 'batter_at_crease';
  name: string;
  batting: BattingStatistics;
}

const EMPTY_BOWLING: Omit<BowlingCountsAsOf, 'playerId'> = {
  matches: 0, innings: 0, balls: 0, runsConceded: 0, wickets: 0, dotBalls: 0,
  deathBalls: 0, deathRunsConceded: 0, deathWickets: 0, deathDotBalls: 0,
  firstMatchDate: null, lastMatchDate: null,
};

export function bowlerStatistics(
  name: string,
  counts: BowlingCountsAsOf | undefined,
  form: readonly BowlingFormLine[],
  matchups: readonly MatchupCountsAsOf[],
  batterIds: readonly string[],
): BowlerSnapshotStatistics {
  const c = counts ?? { playerId: '', ...EMPTY_BOWLING };
  const formBalls = form.reduce((sum, line) => sum + line.balls, 0);
  const formRuns = form.reduce((sum, line) => sum + line.runsConceded, 0);
  const vsBatters: Record<string, MatchupStatistics> = {};
  for (const batterId of batterIds) {
    const m = matchups.find((row) => row.batterId === batterId);
    vsBatters[batterId] = {
      ballsFaced: m?.ballsFaced ?? 0,
      runs: m?.runs ?? 0,
      dismissals: m?.dismissals ?? 0,
      strikeRate: ratio(m?.runs ?? 0, m?.ballsFaced ?? 0, 100),
      dotBalls: m?.dotBalls ?? 0,
      fours: m?.fours ?? 0,
      sixes: m?.sixes ?? 0,
    };
  }
  return {
    role: 'bowling_option',
    name,
    firstMatchDate: c.firstMatchDate,
    lastMatchDate: c.lastMatchDate,
    bowling: {
      matches: c.matches,
      innings: c.innings,
      balls: c.balls,
      runsConceded: c.runsConceded,
      wickets: c.wickets,
      economy: ratio(c.runsConceded, c.balls, 6),
      average: ratio(c.runsConceded, c.wickets),
      strikeRate: ratio(c.balls, c.wickets),
      dotBallPercentage: ratio(c.dotBalls, c.balls, 100),
    },
    deathOvers: {
      balls: c.deathBalls,
      runsConceded: c.deathRunsConceded,
      wickets: c.deathWickets,
      economy: ratio(c.deathRunsConceded, c.deathBalls, 6),
      dotBallPercentage: ratio(c.deathDotBalls, c.deathBalls, 100),
    },
    recentForm: {
      matches: form.map((line) => ({
        date: line.matchDate,
        opponent: line.opponent,
        competition: line.competition,
        balls: line.balls,
        runsConceded: line.runsConceded,
        wickets: line.wickets,
      })),
      balls: formBalls,
      runsConceded: formRuns,
      wickets: form.reduce((sum, line) => sum + line.wickets, 0),
      economy: ratio(formRuns, formBalls, 6),
    },
    vsBatters,
  };
}

export function batterStatistics(name: string, counts: BattingCountsAsOf | undefined): BatterSnapshotStatistics {
  const c = counts ?? {
    playerId: '', innings: 0, runs: 0, ballsFaced: 0, dismissals: 0, fours: 0, sixes: 0, deathBallsFaced: 0, deathRuns: 0,
  };
  return {
    role: 'batter_at_crease',
    name,
    batting: {
      innings: c.innings,
      runs: c.runs,
      ballsFaced: c.ballsFaced,
      dismissals: c.dismissals,
      average: ratio(c.runs, c.dismissals),
      strikeRate: ratio(c.runs, c.ballsFaced, 100),
      fours: c.fours,
      sixes: c.sixes,
      deathBallsFaced: c.deathBallsFaced,
      deathRuns: c.deathRuns,
      deathStrikeRate: ratio(c.deathRuns, c.deathBallsFaced, 100),
    },
  };
}
