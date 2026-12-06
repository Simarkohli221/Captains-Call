import { BOWLER_WICKET_KINDS, NOT_OUT_KINDS } from '../../db/repositories/match-detail.repository.js';

/**
 * Pure reconstruction of a T20 match state immediately BEFORE an over begins,
 * plus the bowling options a captain had at that moment. No database access,
 * so every rule here is unit-tested directly.
 *
 * Numbering follows the deliveries table: over_number is 0-based (over 0 is
 * the 1st over), innings 1 and 2 are the regular innings.
 *
 * What is read from the decision over itself (over N) — and nothing else:
 *   - the striker and non-striker on its first delivery. Both batters were
 *     visibly at the crease before the ball was bowled.
 *   - the bowler(s), ONLY to record the actual decision separately and to
 *     reject overs bowled by more than one bowler.
 * Nothing after over N's first ball, and no run, wicket or result from over N
 * onwards, enters the state.
 */

export const OVERS_PER_INNINGS = 20;
export const BALLS_PER_OVER = 6;
export const MAX_OVERS_PER_BOWLER = 4;
/** First over (0-based) a scenario may start at: after the powerplay. */
export const FIRST_DECISION_OVER = 6;
export const DEATH_FIRST_OVER = 15;
/** Squad members who have not bowled yet in the innings need this many prior T20 legal balls to be offered. */
export const MIN_PRIOR_BALLS_FOR_NEW_BOWLER = 120;
export const MIN_CANDIDATES = 3;

export interface DeliveryRow {
  innings: number;
  overNumber: number;
  ballNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  totalRuns: number;
  wides: number;
  noballs: number;
  nonBoundary: boolean;
  isSuperOver: boolean;
}

export interface WicketRow {
  innings: number;
  overNumber: number;
  ballNumber: number;
  playerOutId: string;
  kind: string;
}

export interface SquadMember {
  team: string;
  playerId: string;
  name: string;
}

export interface BatterAtCrease {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface BowlerFigures {
  id: string;
  name: string;
  overs: number;
  balls: number;
  runsConceded: number;
  wickets: number;
}

export interface BowlingCandidate extends BowlerFigures {
  oversRemaining: number;
  /** false = has not bowled yet in this innings (offered because of prior T20 bowling). */
  bowledThisInnings: boolean;
}

export type UnavailableReason = 'quota_complete' | 'bowled_previous_over' | 'left_mid_over';

export interface UnavailableBowler extends BowlerFigures {
  reason: UnavailableReason;
}

export interface OverSummary {
  /** 1-based over, as shown on a scorecard. */
  over: number;
  runs: number;
  wickets: number;
}

export interface DecisionState {
  innings: number;
  /** 0-based over about to be bowled. */
  overNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  legalBalls: number;
  remainingBalls: number;
  target: number | null;
  requiredRuns: number | null;
  firstInnings: { battingTeam: string; runs: number; wickets: number; legalBalls: number } | null;
  striker: BatterAtCrease;
  nonStriker: BatterAtCrease;
  partnership: { runs: number; balls: number };
  /** Batting-side squad members who have not batted yet (alphabetical: batting order is not known). */
  yetToBat: { id: string; name: string }[];
  overs: OverSummary[];
  candidates: BowlingCandidate[];
  unavailable: UnavailableBowler[];
}

export interface ActualOver {
  bowlerId: string;
  bowlerName: string;
  runsConceded: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  deliveries: number;
}

export type ReconstructionResult =
  | { ok: true; state: DecisionState; actual: ActualOver }
  | { ok: false; reasons: string[] };

export interface ReconstructionInput {
  deliveries: readonly DeliveryRow[];
  wickets: readonly WicketRow[];
  squads: readonly SquadMember[];
  innings: number;
  overNumber: number;
  /** Prior T20 legal balls bowled (as of the cut-off), by player id. Missing = 0. */
  priorLegalBalls: ReadonlyMap<string, number>;
}

const NOT_OUT = new Set(NOT_OUT_KINDS);
const BOWLER_KINDS = new Set(BOWLER_WICKET_KINDS);
const isLegal = (d: DeliveryRow) => d.wides === 0 && d.noballs === 0;
const bowlerRuns = (d: DeliveryRow) => d.batterRuns + d.wides + d.noballs;
const isDismissal = (w: WicketRow) => !NOT_OUT.has(w.kind);
const isBowlerWicket = (w: WicketRow) => BOWLER_KINDS.has(w.kind);
const sameBall = (d: DeliveryRow, w: WicketRow) =>
  d.innings === w.innings && d.overNumber === w.overNumber && d.ballNumber === w.ballNumber;
const byPosition = (a: { overNumber: number; ballNumber: number }, b: { overNumber: number; ballNumber: number }) =>
  a.overNumber - b.overNumber || a.ballNumber - b.ballNumber;

export function reconstructDecisionPoint(input: ReconstructionInput): ReconstructionResult {
  const { innings, overNumber } = input;
  const reasons: string[] = [];
  const fail = (...why: string[]): ReconstructionResult => ({ ok: false, reasons: why });

  if (innings !== 1 && innings !== 2) return fail('only the two regular innings are supported');
  if (!Number.isInteger(overNumber) || overNumber < FIRST_DECISION_OVER || overNumber >= OVERS_PER_INNINGS) {
    return fail(`decision over must be between ${FIRST_DECISION_OVER + 1} and ${OVERS_PER_INNINGS} (1-based)`);
  }

  const regular = input.deliveries.filter((d) => !d.isSuperOver).toSorted(byPosition);
  const inningsPresent = new Set(regular.map((d) => d.innings));
  if (inningsPresent.size !== 2 || !inningsPresent.has(1) || !inningsPresent.has(2)) {
    return fail('the match does not have exactly two regular innings');
  }

  const inningsDeliveries = (n: number) => regular.filter((d) => d.innings === n);
  const inningsDismissals = (n: number) => input.wickets.filter((w) => w.innings === n && isDismissal(w));
  const totals = (n: number) => {
    const list = inningsDeliveries(n);
    return {
      runs: list.reduce((sum, d) => sum + d.totalRuns, 0),
      legal: list.filter(isLegal).length,
      wickets: inningsDismissals(n).length,
    };
  };

  // ── Full 20-over match check ───────────────────────────────────────────
  // Overs limits and revised (DLS) targets are not stored, so reduced matches
  // are excluded by requiring a complete first innings and a chase that ended
  // in a way only possible with an unrevised target.
  const first = totals(1);
  const fullInnings = OVERS_PER_INNINGS * BALLS_PER_OVER;
  if (first.legal !== fullInnings && first.wickets < 10) {
    reasons.push('first innings neither lasted 20 overs nor ended all out (possibly a reduced match)');
  }
  const target = first.runs + 1;
  if (innings === 2) {
    const second = totals(2);
    if (second.runs < target && second.wickets < 10 && second.legal !== fullInnings) {
      reasons.push('the chase ended early without being won or bowled out (possibly a revised target)');
    }
  }

  // ── Decision innings, overs 0..N-1 complete ───────────────────────────
  const current = inningsDeliveries(innings);
  const before = current.filter((d) => d.overNumber < overNumber);
  const decisionOver = current.filter((d) => d.overNumber === overNumber);
  for (let over = 0; over < overNumber; over++) {
    const legal = before.filter((d) => d.overNumber === over && isLegal(d)).length;
    if (legal !== BALLS_PER_OVER) {
      reasons.push(`over ${over + 1} has ${legal} legal balls, not ${BALLS_PER_OVER}`);
    }
  }
  if (decisionOver.length === 0) reasons.push('the innings ended before this over');
  const teams = new Set(current.map((d) => `${d.battingTeam}\u0000${d.bowlingTeam}`));
  if (teams.size !== 1) reasons.push('batting and bowling teams change within the innings');
  if (reasons.length > 0) return { ok: false, reasons };

  const battingTeam = current[0]!.battingTeam;
  const bowlingTeam = current[0]!.bowlingTeam;

  // ── Players ────────────────────────────────────────────────────────────
  const squadOf = (team: string) => input.squads.filter((s) => s.team === team);
  const battingSquad = squadOf(battingTeam);
  const bowlingSquad = squadOf(bowlingTeam);
  const names = new Map(input.squads.map((s) => [s.playerId, s.name]));
  if (battingSquad.length < 11 || bowlingSquad.length < 11) {
    return fail('a squad has fewer than 11 identified players');
  }
  const inBatting = new Set(battingSquad.map((s) => s.playerId));
  const inBowling = new Set(bowlingSquad.map((s) => s.playerId));
  for (const d of current) {
    if (!inBatting.has(d.batterId) || !inBatting.has(d.nonStrikerId)) {
      return fail('a batter in this innings is not in the batting squad');
    }
    if (!inBowling.has(d.bowlerId)) return fail('a bowler in this innings is not in the bowling squad');
  }

  // ── Actual decision (stored separately, never part of the state) ──────
  const decisionBowlers = new Set(decisionOver.map((d) => d.bowlerId));
  if (decisionBowlers.size !== 1) {
    return fail('the over was bowled by more than one bowler, so the actual choice is ambiguous');
  }

  // ── Score before the over ──────────────────────────────────────────────
  const wicketsBefore = input.wickets
    .filter((w) => w.innings === innings && w.overNumber < overNumber && isDismissal(w))
    .toSorted(byPosition);
  const score = before.reduce((sum, d) => sum + d.totalRuns, 0);
  if (wicketsBefore.length >= 10) return fail('the innings was already over');
  const legalBalls = overNumber * BALLS_PER_OVER;
  const remainingBalls = fullInnings - legalBalls;
  const requiredRuns = innings === 2 ? target - score : null;
  if (requiredRuns !== null && requiredRuns <= 0) return fail('the target had already been reached');

  // ── Batters at the crease (from over N's first delivery only) ─────────
  const firstBall = decisionOver.toSorted(byPosition)[0]!;
  const dismissed = new Set(wicketsBefore.map((w) => w.playerOutId));
  if (dismissed.has(firstBall.batterId) || dismissed.has(firstBall.nonStrikerId)) {
    return fail('a batter at the crease had already been dismissed');
  }
  if (firstBall.batterId === firstBall.nonStrikerId) return fail('striker and non-striker are the same player');
  const batterAtCrease = (id: string): BatterAtCrease => {
    const faced = before.filter((d) => d.batterId === id);
    return {
      id,
      name: names.get(id)!,
      runs: faced.reduce((sum, d) => sum + d.batterRuns, 0),
      balls: faced.filter((d) => d.wides === 0).length,
      fours: faced.filter((d) => d.batterRuns === 4 && !d.nonBoundary).length,
      sixes: faced.filter((d) => d.batterRuns === 6 && !d.nonBoundary).length,
    };
  };

  const lastWicket = wicketsBefore.at(-1);
  const sincePartnership = lastWicket ? before.filter((d) => byPosition(d, lastWicket) > 0) : before;
  const appeared = new Set([
    ...before.flatMap((d) => [d.batterId, d.nonStrikerId]),
    firstBall.batterId,
    firstBall.nonStrikerId,
    ...dismissed,
  ]);
  const yetToBat = battingSquad
    .filter((s) => !appeared.has(s.playerId))
    .map((s) => ({ id: s.playerId, name: s.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const overs: OverSummary[] = [];
  for (let over = 0; over < overNumber; over++) {
    const balls = before.filter((d) => d.overNumber === over);
    overs.push({
      over: over + 1,
      runs: balls.reduce((sum, d) => sum + d.totalRuns, 0),
      wickets: wicketsBefore.filter((w) => w.overNumber === over).length,
    });
  }

  // ── Bowling options ────────────────────────────────────────────────────
  const figures = (id: string): BowlerFigures => {
    const bowled = before.filter((d) => d.bowlerId === id);
    return {
      id,
      name: names.get(id)!,
      // A part-over counts as a full over towards the four-over limit.
      overs: new Set(bowled.map((d) => d.overNumber)).size,
      balls: bowled.filter(isLegal).length,
      runsConceded: bowled.reduce((sum, d) => sum + bowlerRuns(d), 0),
      wickets: input.wickets.filter(
        (w) => w.innings === innings && w.overNumber < overNumber && isBowlerWicket(w)
          && bowled.some((d) => sameBall(d, w)),
      ).length,
    };
  };
  const previousOverBowlers = new Set(before.filter((d) => d.overNumber === overNumber - 1).map((d) => d.bowlerId));
  // A bowler replaced mid-over (injury, or suspension by the umpires) did not
  // bowl again in that innings in practice; treat them as unavailable.
  const leftMidOver = new Set<string>();
  for (let over = 0; over < overNumber; over++) {
    const balls = before.filter((d) => d.overNumber === over);
    const finisher = balls.at(-1)?.bowlerId;
    for (const d of balls) if (d.bowlerId !== finisher) leftMidOver.add(d.bowlerId);
  }

  const candidates: BowlingCandidate[] = [];
  const unavailable: UnavailableBowler[] = [];
  for (const member of bowlingSquad) {
    const f = figures(member.playerId);
    const reason: UnavailableReason | null =
      f.overs >= MAX_OVERS_PER_BOWLER ? 'quota_complete'
      : leftMidOver.has(member.playerId) ? 'left_mid_over'
      : previousOverBowlers.has(member.playerId) ? 'bowled_previous_over'
      : null;
    if (reason) {
      unavailable.push({ ...f, reason });
    } else if (f.overs > 0 || (input.priorLegalBalls.get(member.playerId) ?? 0) >= MIN_PRIOR_BALLS_FOR_NEW_BOWLER) {
      candidates.push({ ...f, oversRemaining: MAX_OVERS_PER_BOWLER - f.overs, bowledThisInnings: f.overs > 0 });
    }
  }
  // Stable, outcome-neutral order: bowlers already used first (most overs), then by name.
  candidates.sort((a, b) => b.overs - a.overs || a.name.localeCompare(b.name, undefined, { numeric: true }));
  unavailable.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const actualBowlerId = [...decisionBowlers][0]!;
  if (candidates.length < MIN_CANDIDATES) {
    return fail(`fewer than ${MIN_CANDIDATES} eligible bowlers could be identified`);
  }
  if (!candidates.some((c) => c.id === actualBowlerId)) {
    return fail('the bowler who actually bowled this over is not among the eligible options');
  }

  const actualWickets = input.wickets.filter(
    (w) => w.innings === innings && w.overNumber === overNumber && isBowlerWicket(w),
  ).length;

  return {
    ok: true,
    state: {
      innings,
      overNumber,
      battingTeam,
      bowlingTeam,
      score,
      wickets: wicketsBefore.length,
      legalBalls,
      remainingBalls,
      target: innings === 2 ? target : null,
      requiredRuns,
      firstInnings: innings === 2
        ? { battingTeam: inningsDeliveries(1)[0]!.battingTeam, runs: first.runs, wickets: first.wickets, legalBalls: first.legal }
        : null,
      striker: batterAtCrease(firstBall.batterId),
      nonStriker: batterAtCrease(firstBall.nonStrikerId),
      partnership: {
        runs: sincePartnership.reduce((sum, d) => sum + d.totalRuns, 0),
        balls: sincePartnership.filter((d) => d.wides === 0).length,
      },
      yetToBat,
      overs,
      candidates,
      unavailable,
    },
    actual: {
      bowlerId: actualBowlerId,
      bowlerName: names.get(actualBowlerId)!,
      runsConceded: decisionOver.reduce((sum, d) => sum + bowlerRuns(d), 0),
      totalRuns: decisionOver.reduce((sum, d) => sum + d.totalRuns, 0),
      wickets: actualWickets,
      legalBalls: decisionOver.filter(isLegal).length,
      deliveries: decisionOver.length,
    },
  };
}
