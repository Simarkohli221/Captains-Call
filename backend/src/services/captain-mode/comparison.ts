import type { ChallengeRow } from '../../db/repositories/captain-challenges.repository.js';
import { CUTOFF_RULE, classifySituation, type Situation } from './challenges.service.js';
import { BALLS_PER_OVER, type BatterAtCrease, type BowlingCandidate } from './match-state.js';
import { type BowlerSnapshotStatistics, type MatchupStatistics, ratio } from './statistics.js';

/**
 * "Captain vs You": a deterministic comparison of the participant's bowler and
 * the real captain's bowler, built ONLY from the frozen challenge snapshot
 * (situation, candidates, statistics from before the match) plus the identity
 * of the bowler the captain chose. Pure: no database, no clock, no model.
 *
 * No hindsight: the input carries no outcome, so nothing here can describe
 * what happened in the over or the match. Both bowlers go through exactly the
 * same rules, so the historical choice gets no built-in advantage.
 */

/** Below these, a figure is a small sample (same thresholds as the UI and AI coach). */
export const SMALL_SAMPLE = { careerBalls: 120, deathBalls: 60, matchupBalls: 30, formBalls: 24 } as const;

/** What the dataset cannot tell us about either decision. */
export const UNKNOWNS = [
  'the captain’s own reasoning, team plans or instructions',
  'bowling style or arm (pace/spin, left/right)',
  'pitch, weather and dew',
  'field settings',
  'injuries, fitness and workload',
] as const;

export const COMPARISON_NOTES = {
  notAutomaticallyBetter:
    'The historical choice is not automatically the better one. Real captains make debatable calls, and several options can be defensible.',
  noOutcome:
    'Neither decision is judged by what happened next. This comparison uses only what was known before the over: the result of the over and of the match are not used or shown.',
  interpretation:
    'The data records who bowled, not why. Reasons marked as interpretation are inferred from the statistics available before the over; they are not the captain’s stated reasoning.',
  sameChoice:
    'Matching the captain does not make a decision correct. Your reasoning score reflects how well you justified it.',
} as const;

type Direction = 'lower' | 'higher' | 'none';

interface Matchup extends MatchupStatistics {
  batter: string;
  atCrease: 'striker' | 'non-striker';
  smallSample: boolean;
}

export interface BowlerProfile {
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
  vsBatters: Matchup[];
  smallSamples: string[];
}

export interface MetricRow {
  key: string;
  label: string;
  unit: string;
  /** Which value is better on this one measure; 'none' = no better/worse. */
  direction: Direction;
  you: number | null;
  captain: number | null;
  /** 1 = best among the options that have this figure. */
  youRank: number | null;
  captainRank: number | null;
  rankedOptions: number;
  /** Which choice is ahead on THIS measure only; null = not comparable. */
  edge: 'you' | 'captain' | 'level' | null;
  smallSample: { you: boolean; captain: boolean };
}

export interface InterpretationPoint {
  point: string;
  basis: string;
}

export interface CaptainComparison {
  sameChoice: boolean;
  situation: Situation;
  optionsCount: number;
  you: { bowler: { id: string; name: string } };
  captain: { bowler: { id: string; name: string }; team: string; documented: string };
  bowlers: { you: BowlerProfile; captain: BowlerProfile };
  metrics: MetricRow[];
  facts: string[];
  interpretations: { captain: InterpretationPoint[]; you: InterpretationPoint[] };
  unknowns: readonly string[];
  notes: string[];
  statisticsAsOf: string;
  cutoffRule: string;
}

export class ComparisonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComparisonError';
  }
}

interface Snapshot {
  batting: { striker: BatterAtCrease; nonStriker: BatterAtCrease };
  bowling: { candidates: BowlingCandidate[] };
}

const fmt = (value: number | null, digits = 2) =>
  value === null ? 'N/A' : Number.isInteger(value) ? String(value) : value.toFixed(digits).replace(/\.?0+$/, '');

const withUnit = (row: { unit: string }, value: number | null) => (row.unit === '%' && value !== null ? `${fmt(value, 1)}%` : fmt(value));

function profileOf(candidate: BowlingCandidate, stats: BowlerSnapshotStatistics | undefined, snapshot: Snapshot): BowlerProfile {
  const smallSamples: string[] = [];
  const career = stats?.bowling;
  const preMatch = career && career.balls > 0
    ? {
        matches: career.matches,
        balls: career.balls,
        wickets: career.wickets,
        economy: career.economy,
        average: career.average,
        strikeRate: career.strikeRate,
        dotBallPercentage: career.dotBallPercentage,
      }
    : null;
  if (!preMatch) smallSamples.push(`${candidate.name}: no T20 bowling record before this match`);
  else if (preMatch.balls < SMALL_SAMPLE.careerBalls) smallSamples.push(`${candidate.name}: only ${preMatch.balls} T20 balls before this match`);

  const death = stats?.deathOvers && stats.deathOvers.balls > 0
    ? { balls: stats.deathOvers.balls, wickets: stats.deathOvers.wickets, economy: stats.deathOvers.economy }
    : null;
  if (death && death.balls < SMALL_SAMPLE.deathBalls) smallSamples.push(`${candidate.name}: only ${death.balls} death-over balls`);

  const form = stats?.recentForm && stats.recentForm.balls > 0
    ? { matches: stats.recentForm.matches.length, balls: stats.recentForm.balls, wickets: stats.recentForm.wickets, economy: stats.recentForm.economy }
    : null;

  const vsBatters: Matchup[] = [
    [snapshot.batting.striker, 'striker'],
    [snapshot.batting.nonStriker, 'non-striker'],
  ].map(([batter, atCrease]) => {
    const b = batter as BatterAtCrease;
    const m = stats?.vsBatters?.[b.id] ?? { ballsFaced: 0, runs: 0, dismissals: 0, strikeRate: null, dotBalls: 0, fours: 0, sixes: 0 };
    const small = m.ballsFaced < SMALL_SAMPLE.matchupBalls;
    if (m.ballsFaced > 0 && small) smallSamples.push(`${candidate.name} vs ${b.name}: only ${m.ballsFaced} head-to-head balls`);
    return { batter: b.name, atCrease: atCrease as Matchup['atCrease'], ...m, smallSample: small };
  });

  return {
    id: candidate.id,
    name: candidate.name,
    thisInnings: {
      overs: candidate.overs,
      balls: candidate.balls,
      runsConceded: candidate.runsConceded,
      wickets: candidate.wickets,
      economy: ratio(candidate.runsConceded, candidate.balls, BALLS_PER_OVER),
      oversRemaining: candidate.oversRemaining,
      bowledThisInnings: candidate.bowledThisInnings,
    },
    preMatch,
    deathOvers: death,
    recentForm: form,
    vsBatters,
    smallSamples,
  };
}

interface MetricSpec {
  key: string;
  label: string;
  unit: string;
  direction: Direction;
  value: (p: BowlerProfile) => number | null;
  small: (p: BowlerProfile) => boolean;
}

const METRICS: MetricSpec[] = [
  {
    key: 'preMatchEconomy', label: 'T20 economy before this match', unit: 'runs per over', direction: 'lower',
    value: (p) => p.preMatch?.economy ?? null, small: (p) => (p.preMatch?.balls ?? 0) < SMALL_SAMPLE.careerBalls,
  },
  {
    key: 'preMatchStrikeRate', label: 'T20 bowling strike rate', unit: 'balls per wicket', direction: 'lower',
    value: (p) => p.preMatch?.strikeRate ?? null, small: (p) => (p.preMatch?.balls ?? 0) < SMALL_SAMPLE.careerBalls,
  },
  {
    key: 'preMatchDotBalls', label: 'Dot-ball percentage', unit: '%', direction: 'higher',
    value: (p) => p.preMatch?.dotBallPercentage ?? null, small: (p) => (p.preMatch?.balls ?? 0) < SMALL_SAMPLE.careerBalls,
  },
  {
    key: 'deathEconomy', label: 'Death-over economy (overs 16–20)', unit: 'runs per over', direction: 'lower',
    value: (p) => p.deathOvers?.economy ?? null, small: (p) => (p.deathOvers?.balls ?? 0) < SMALL_SAMPLE.deathBalls,
  },
  {
    key: 'recentEconomy', label: 'Recent-form economy', unit: 'runs per over', direction: 'lower',
    value: (p) => p.recentForm?.economy ?? null, small: (p) => (p.recentForm?.balls ?? 0) < SMALL_SAMPLE.formBalls,
  },
  {
    key: 'inningsEconomy', label: 'Economy in this innings', unit: 'runs per over', direction: 'lower',
    value: (p) => p.thisInnings.economy, small: (p) => p.thisInnings.balls < 12,
  },
  {
    key: 'inningsWickets', label: 'Wickets in this innings', unit: 'wickets', direction: 'higher',
    value: (p) => (p.thisInnings.bowledThisInnings ? p.thisInnings.wickets : null), small: () => false,
  },
  {
    key: 'oversRemaining', label: 'Overs left (of 4)', unit: 'overs', direction: 'none',
    value: (p) => p.thisInnings.oversRemaining, small: () => false,
  },
  {
    key: 'vsStrikerStrikeRate', label: 'Runs per 100 balls vs the striker', unit: 'strike rate', direction: 'lower',
    value: (p) => p.vsBatters[0]!.strikeRate, small: (p) => p.vsBatters[0]!.smallSample,
  },
  {
    key: 'vsStrikerDismissals', label: 'Dismissals of the striker', unit: 'dismissals', direction: 'higher',
    value: (p) => (p.vsBatters[0]!.ballsFaced > 0 ? p.vsBatters[0]!.dismissals : null), small: (p) => p.vsBatters[0]!.smallSample,
  },
  {
    key: 'vsNonStrikerStrikeRate', label: 'Runs per 100 balls vs the non-striker', unit: 'strike rate', direction: 'lower',
    value: (p) => p.vsBatters[1]!.strikeRate, small: (p) => p.vsBatters[1]!.smallSample,
  },
];

/** 1-based competition rank (ties share a rank) among the non-null values. */
function rankOf(value: number | null, all: (number | null)[], direction: Direction): number | null {
  if (value === null || direction === 'none') return null;
  const better = all.filter((v): v is number => v !== null && (direction === 'lower' ? v < value : v > value));
  return better.length + 1;
}

function metricRows(you: BowlerProfile, captain: BowlerProfile, everyone: BowlerProfile[], same: boolean): MetricRow[] {
  return METRICS.map((m) => {
    const all = everyone.map(m.value);
    const y = m.value(you);
    const c = m.value(captain);
    let edge: MetricRow['edge'] = null;
    if (!same && m.direction !== 'none' && y !== null && c !== null) {
      edge = y === c ? 'level' : (m.direction === 'lower' ? y < c : y > c) ? 'you' : 'captain';
    }
    return {
      key: m.key,
      label: m.label,
      unit: m.unit,
      direction: m.direction,
      you: y,
      captain: c,
      youRank: rankOf(y, all, m.direction),
      captainRank: rankOf(c, all, m.direction),
      rankedOptions: all.filter((v) => v !== null).length,
      edge,
      smallSample: { you: m.small(you), captain: m.small(captain) },
    };
  });
}

/** Factual statements: every number comes straight from the snapshot. */
function factsFor(you: BowlerProfile, captain: BowlerProfile, rows: MetricRow[], situation: Situation, same: boolean): string[] {
  const facts: string[] = [];
  if (same) {
    facts.push(`You and the captain both chose ${you.name} for over ${situation.overToBowl}.`);
  } else {
    facts.push(`You chose ${you.name}; the captain chose ${captain.name} for over ${situation.overToBowl}.`);
  }
  const used = (p: BowlerProfile) =>
    p.thisInnings.bowledThisInnings
      ? `${p.name} had bowled ${p.thisInnings.overs} ${p.thisInnings.overs === 1 ? 'over' : 'overs'} for ${p.thisInnings.runsConceded} ${p.thisInnings.runsConceded === 1 ? 'run' : 'runs'} and ${p.thisInnings.wickets} ${p.thisInnings.wickets === 1 ? 'wicket' : 'wickets'}, with ${p.thisInnings.oversRemaining} left`
      : `${p.name} had not bowled yet in this innings (${p.thisInnings.oversRemaining} overs available)`;
  facts.push(`${used(you)}.`);
  if (!same) {
    facts.push(`${used(captain)}.`);
    if (you.thisInnings.bowledThisInnings === captain.thisInnings.bowledThisInnings) {
      facts.push(
        you.thisInnings.bowledThisInnings
          ? 'Similarity: both bowlers had already bowled in this innings.'
          : 'Similarity: neither bowler had bowled yet in this innings.',
      );
    }
    for (const row of rows) {
      if (row.edge === null || row.edge === 'level' || row.direction === 'none') continue;
      if (row.key === 'inningsWickets') continue;
      const ahead = row.edge === 'you' ? you : captain;
      const behind = row.edge === 'you' ? captain : you;
      const aVal = row.edge === 'you' ? row.you : row.captain;
      const bVal = row.edge === 'you' ? row.captain : row.you;
      const word = row.direction === 'lower' ? 'lower' : 'higher';
      const caveat = row.smallSample.you || row.smallSample.captain ? ' (small sample)' : '';
      facts.push(`${row.label}: ${ahead.name} ${withUnit(row, aVal)} vs ${behind.name} ${withUnit(row, bVal)}, ${word} is better on this measure${caveat}.`);
    }
    for (const row of rows) {
      if (row.edge === 'level') facts.push(`Similarity: the same figure for “${row.label}” (${withUnit(row, row.you)}).`);
    }
  }
  return facts;
}

/**
 * The SAME rules for every bowler: possible reasons to pick them, each with the
 * data it rests on. Interpretation, not fact; never uses the outcome.
 */
function caseFor(p: BowlerProfile, everyone: BowlerProfile[], situation: Situation): InterpretationPoint[] {
  const points: InterpretationPoint[] = [];
  const n = everyone.length;
  const rank = (spec: string) => {
    const m = METRICS.find((x) => x.key === spec)!;
    return { value: m.value(p), rank: rankOf(m.value(p), everyone.map(m.value), m.direction), small: m.small(p) };
  };

  const eco = rank('preMatchEconomy');
  if (eco.rank !== null && eco.rank <= 2 && !eco.small) {
    points.push({
      point: `Among the most economical options before this match.`,
      basis: `T20 economy ${fmt(eco.value)} (rank ${eco.rank} of ${n} options) over ${p.preMatch!.balls} balls.`,
    });
  }
  const sr = rank('preMatchStrikeRate');
  if (sr.rank !== null && sr.rank <= 2 && !sr.small) {
    points.push({
      point: `One of the best wicket-taking records, useful if the priority was a breakthrough.`,
      basis: `A wicket every ${fmt(sr.value)} balls in T20s before this match (rank ${sr.rank} of ${n}).`,
    });
  }
  const death = rank('deathEconomy');
  if (situation.phase === 'death' && death.rank !== null && death.rank <= 2 && !death.small) {
    points.push({
      point: `A strong death-overs record for a death-overs decision.`,
      basis: `Death-over economy ${fmt(death.value)} over ${p.deathOvers!.balls} balls (rank ${death.rank} of ${n}).`,
    });
  }
  const striker = p.vsBatters[0]!;
  if (striker.ballsFaced > 0 && (striker.dismissals > 0 || (striker.strikeRate !== null && striker.strikeRate < 110))) {
    points.push({
      point: `A good previous record against the striker, ${striker.batter}.`,
      basis: `${striker.batter} had ${striker.runs} runs off ${striker.ballsFaced} balls with ${striker.dismissals} ${striker.dismissals === 1 ? 'dismissal' : 'dismissals'} against this bowler${striker.smallSample ? ' (small sample, weak evidence)' : ''}.`,
    });
  }
  const innings = p.thisInnings;
  const pace = situation.requiredRunRate ?? situation.currentRunRate;
  if (innings.balls >= 6 && innings.economy !== null && pace !== null && innings.economy < pace) {
    points.push({
      point: `Bowling tightly in this innings.`,
      basis: `${innings.runsConceded} runs off ${innings.overs} ${innings.overs === 1 ? 'over' : 'overs'} (economy ${fmt(innings.economy)}), below the ${situation.requiredRunRate !== null ? 'required' : 'current'} rate of ${fmt(pace)}.`,
    });
  }
  if (innings.wickets > 0) {
    points.push({
      point: `Already taking wickets in this innings.`,
      basis: `${innings.wickets} ${innings.wickets === 1 ? 'wicket' : 'wickets'} in ${innings.overs} ${innings.overs === 1 ? 'over' : 'overs'} so far.`,
    });
  }
  const form = rank('recentEconomy');
  if (form.rank !== null && form.rank <= 2 && !form.small) {
    points.push({
      point: `In good recent form.`,
      basis: `Economy ${fmt(form.value)} across the last ${p.recentForm!.matches} matches before this one (rank ${form.rank} of ${n}).`,
    });
  }
  if (situation.phase === 'middle') {
    // Keeping the best death bowler (with overs left) for later.
    const deathSpec = METRICS.find((x) => x.key === 'deathEconomy')!;
    const reliable = everyone.filter((o) => o.id !== p.id && o.thisInnings.oversRemaining > 0 && !deathSpec.small(o) && deathSpec.value(o) !== null);
    const best = reliable.sort((a, b) => deathSpec.value(a)! - deathSpec.value(b)!)[0];
    const own = deathSpec.value(p);
    if (best && (own === null || deathSpec.small(p) || own > deathSpec.value(best)!)) {
      points.push({
        point: `Using ${p.name} now keeps ${best.name} available for the death overs.`,
        basis: `${best.name} had the best reliable death-over economy among the other options (${fmt(deathSpec.value(best))} over ${best.deathOvers!.balls} balls) and ${best.thisInnings.oversRemaining} ${best.thisInnings.oversRemaining === 1 ? 'over' : 'overs'} left.`,
      });
    }
  }
  if (!innings.bowledThisInnings) {
    points.push({
      point: `A fresh option who had not bowled yet in this innings.`,
      basis: `0 overs bowled, 4 available. The dataset does not say why ${p.name} had not been used.`,
    });
  }
  if (points.length === 0) {
    points.push({
      point: `No statistic in the snapshot clearly favours ${p.name} over the alternatives.`,
      basis: 'The choice may rest on things the dataset does not record (see below).',
    });
  }
  return points;
}

/**
 * Builds the comparison from the frozen snapshot. `actualBowlerId` is the only
 * thing taken from actual_decisions.
 */
export function buildComparison(row: ChallengeRow, userBowlerId: string, actualBowlerId: string): CaptainComparison {
  const snapshot = row.availablePlayers as unknown as Snapshot;
  const candidates = snapshot.bowling?.candidates ?? [];
  if (!snapshot.batting?.striker || !snapshot.batting.nonStriker || candidates.length === 0) {
    throw new ComparisonError('The challenge snapshot is incomplete');
  }
  const stats = row.playerStatistics as Record<string, BowlerSnapshotStatistics>;
  const everyone = candidates.map((c) => profileOf(c, stats[c.id], snapshot));
  const you = everyone.find((p) => p.id === userBowlerId);
  const captain = everyone.find((p) => p.id === actualBowlerId);
  if (!you) throw new ComparisonError('Your bowler is not one of this challenge’s options');
  if (!captain) throw new ComparisonError('The captain’s bowler is not one of this challenge’s options');

  const situation = classifySituation(row);
  const same = you.id === captain.id;
  const metrics = metricRows(you, captain, everyone, same);
  const captainCase = caseFor(captain, everyone, situation);

  const notes: string[] = [COMPARISON_NOTES.notAutomaticallyBetter, COMPARISON_NOTES.noOutcome, COMPARISON_NOTES.interpretation];
  if (same) notes.push(COMPARISON_NOTES.sameChoice);

  return {
    sameChoice: same,
    situation,
    optionsCount: everyone.length,
    you: { bowler: { id: you.id, name: you.name } },
    captain: {
      bowler: { id: captain.id, name: captain.name },
      team: situation.bowlingTeam,
      documented: `Ball-by-ball records show ${captain.name} bowled over ${situation.overToBowl} for ${situation.bowlingTeam}.`,
    },
    bowlers: { you, captain },
    metrics,
    facts: factsFor(you, captain, metrics, situation, same),
    interpretations: { captain: captainCase, you: same ? captainCase : caseFor(you, everyone, situation) },
    unknowns: UNKNOWNS,
    notes,
    statisticsAsOf: row.statisticsAsOf,
    cutoffRule: CUTOFF_RULE,
  };
}
