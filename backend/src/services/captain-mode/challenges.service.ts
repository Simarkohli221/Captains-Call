import type pg from 'pg';
import type { Queryable } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { insertLockedDecision } from '../../db/repositories/captain-decisions.repository.js';
import {
  BOWLER_SELECTION,
  type ChallengeListRow,
  type ChallengeRow,
  type ParticipantDecisionRow,
  findParticipantDecision,
  getChallenge,
  getDecision,
  listChallenges,
} from '../../db/repositories/captain-challenges.repository.js';
import { HttpError } from '../../middleware/error-handler.js';
import { BALLS_PER_OVER, DEATH_FIRST_OVER, type BowlingCandidate } from './match-state.js';
import { ratio } from './statistics.js';

/**
 * Captain Mode business logic for the HTTP layer. Everything returned here is
 * built from the frozen snapshot only: no later deliveries, no result and no
 * actual decision (those stay in actual_decisions for the Captain vs You reveal).
 */

export const CUTOFF_RULE =
  'Statistics include only T20 matches played before the day of this match. Later matches, and other matches on the same day, are excluded.';

export const PRESSURE_RULES = {
  high: 'A chase with 36 balls or fewer left, needing at least 7 an over, with at least 2 wickets in hand.',
  medium: 'Any other chase, or the death overs (16–20) of a first innings.',
  low: 'The middle overs (7–15) of a first innings.',
} as const;

export type PressureLevel = keyof typeof PRESSURE_RULES;

export interface Situation {
  innings: number;
  /** 1-based over about to be bowled. */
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

/** Deterministic phase and pressure classification (rules shown to users). */
export function classifySituation(row: {
  innings: number;
  overNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number;
}): Situation {
  const phase = row.overNumber >= DEATH_FIRST_OVER ? 'death' : 'middle';
  const legalBalls = row.overNumber * BALLS_PER_OVER;
  const requiredRunRate = row.requiredRuns !== null ? ratio(row.requiredRuns, row.remainingBalls, BALLS_PER_OVER) : null;
  let level: PressureLevel;
  if (row.requiredRuns !== null) {
    level = row.remainingBalls <= 36 && (requiredRunRate ?? 0) >= 7 && 10 - row.wickets >= 2 ? 'high' : 'medium';
  } else {
    level = phase === 'death' ? 'medium' : 'low';
  }
  const ballsWord = row.remainingBalls === 1 ? 'ball' : 'balls';
  const summary = row.requiredRuns !== null
    ? `${row.battingTeam} need ${row.requiredRuns} from ${row.remainingBalls} ${ballsWord} with ${10 - row.wickets} wickets in hand`
    : `${row.battingTeam} are ${row.score}/${row.wickets} after ${row.overNumber} overs`;
  return {
    innings: row.innings,
    overToBowl: row.overNumber + 1,
    oversCompleted: row.overNumber,
    battingTeam: row.battingTeam,
    bowlingTeam: row.bowlingTeam,
    score: row.score,
    wickets: row.wickets,
    target: row.target,
    requiredRuns: row.requiredRuns,
    remainingBalls: row.remainingBalls,
    currentRunRate: ratio(row.score, legalBalls, BALLS_PER_OVER),
    requiredRunRate,
    phase,
    pressure: { level, rule: PRESSURE_RULES[level] },
    summary,
  };
}

function matchFacts(row: ChallengeListRow | ChallengeRow) {
  // The internal match id is deliberately omitted: it would lead straight to
  // the full scorecard, including the over being decided.
  return {
    competition: row.competition,
    season: row.season,
    date: row.matchDate,
    venue: row.venue,
    city: row.city,
    teamA: row.teamA,
    teamB: row.teamB,
    gender: row.gender,
    dataset: row.dataset,
  };
}

function candidatesOf(row: { availablePlayers: Record<string, unknown> }): BowlingCandidate[] {
  const bowling = row.availablePlayers.bowling as { candidates?: BowlingCandidate[] } | undefined;
  return bowling?.candidates ?? [];
}

export function toChallengeSummary(row: ChallengeListRow) {
  return {
    id: row.id,
    decisionType: BOWLER_SELECTION,
    historical: true,
    match: matchFacts(row),
    situation: classifySituation(row),
    candidateCount: candidatesOf(row).length,
    submitted: row.submitted,
  };
}

export function toDecision(row: ParticipantDecisionRow) {
  const option = row.selectedOption as { bowlerId?: string; bowlerName?: string };
  return {
    id: row.id,
    challengeId: row.challengeId,
    decisionType: row.decisionType,
    bowler: { id: option.bowlerId ?? null, name: option.bowlerName ?? null },
    reasoning: row.reasoning,
    submittedAt: row.createdAt,
    lockedAt: row.lockedAt,
    status: row.lockedAt ? ('locked' as const) : ('draft' as const),
  };
}

export async function listChallengeSummaries(
  db: Queryable,
  options: { limit: number; offset: number; participantId: string | null },
) {
  const { rows, total } = await listChallenges(db, options);
  return { rows: rows.map(toChallengeSummary), total };
}

export async function getChallengeDetail(db: Queryable, id: string, participantId: string | null) {
  const row = await getChallenge(db, id);
  if (!row) return null;
  const players = row.availablePlayers as {
    batting: { striker: { id: string }; nonStriker: { id: string }; partnership: unknown; yetToBat: unknown };
    bowling: { candidates: BowlingCandidate[]; unavailable: unknown[] };
    innings: { overs: unknown; firstInnings: unknown };
  };
  const stats = row.playerStatistics as Record<string, Record<string, unknown>>;
  const withoutLabels = (entry: Record<string, unknown> | undefined) => {
    if (!entry) return null;
    const { role: _role, name: _name, ...rest } = entry;
    return rest;
  };
  const decision = participantId ? await findParticipantDecision(db, id, participantId) : null;
  return {
    id: row.id,
    decisionType: BOWLER_SELECTION,
    historical: true,
    match: matchFacts(row),
    situation: classifySituation(row),
    firstInnings: players.innings.firstInnings,
    overs: players.innings.overs,
    batting: {
      striker: { ...players.batting.striker, statistics: withoutLabels(stats[players.batting.striker.id]) },
      nonStriker: { ...players.batting.nonStriker, statistics: withoutLabels(stats[players.batting.nonStriker.id]) },
      partnership: players.batting.partnership,
      yetToBat: players.batting.yetToBat,
    },
    candidates: players.bowling.candidates.map(({ id: candidateId, name, ...thisInnings }) => ({
      id: candidateId,
      name,
      thisInnings,
      statistics: withoutLabels(stats[candidateId]),
    })),
    unavailable: players.bowling.unavailable,
    statisticsAsOf: row.statisticsAsOf,
    cutoffRule: CUTOFF_RULE,
    yourDecision: decision ? toDecision(decision) : null,
  };
}

/**
 * Validates and stores a decision, then locks it, in ONE transaction:
 * the snapshot row is read FOR SHARE, the bowler must be one of the snapshot's
 * eligible candidates, and a participant may submit once per challenge (also
 * enforced by a unique index, which wins any race).
 */
export async function submitChallengeDecision(
  pool: pg.Pool,
  input: { challengeId: string; participantId: string; bowlerId: string; reasoning: string },
) {
  try {
    return await withTransaction(pool, async (client) => {
      const challenge = await getChallenge(client, input.challengeId, { forShare: true });
      if (!challenge) throw new HttpError(404, 'CHALLENGE_NOT_FOUND', 'Challenge not found');

      const candidate = candidatesOf(challenge).find((c) => c.id === input.bowlerId);
      if (!candidate) {
        throw new HttpError(400, 'INVALID_CANDIDATE', 'bowlerId: must be one of the eligible bowlers for this challenge');
      }
      if (await findParticipantDecision(client, input.challengeId, input.participantId)) {
        throw new HttpError(409, 'DECISION_ALREADY_SUBMITTED', 'You have already locked a decision for this challenge');
      }

      const { decision } = await insertLockedDecision(client, {
        matchSnapshotId: input.challengeId,
        userId: null,
        participantId: input.participantId,
        decisionType: BOWLER_SELECTION,
        selectedOption: { bowlerId: candidate.id, bowlerName: candidate.name },
        reasoningText: input.reasoning,
      });
      const stored = await getDecision(client, decision.id);
      return toDecision(stored!);
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new HttpError(409, 'DECISION_ALREADY_SUBMITTED', 'You have already locked a decision for this challenge');
    }
    throw error;
  }
}

/** A participant's own decision. Someone else's id is reported as not found. */
export async function getParticipantDecision(db: Queryable, id: string, participantId: string) {
  const row = await getDecision(db, id);
  if (!row || row.participantId !== participantId || row.decisionType !== BOWLER_SELECTION) return null;
  const challenge = await getChallenge(db, row.challengeId);
  return {
    ...toDecision(row),
    challenge: challenge ? { id: challenge.id, match: matchFacts(challenge), situation: classifySituation(challenge) } : null,
  };
}
