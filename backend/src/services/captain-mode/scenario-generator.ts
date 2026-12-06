import type pg from 'pg';
import type { Queryable } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { createMatchSnapshot } from '../../db/repositories/match-snapshots.repository.js';
import { recordActualDecision } from '../../db/repositories/actual-decisions.repository.js';
import {
  getBattingCountsAsOf,
  getBowlingCountsAsOf,
  getBowlingFormAsOf,
  getMatchupCountsAsOf,
} from '../../db/repositories/historical-statistics.repository.js';
import { type CatalogueEntry, catalogueKey } from './catalogue.js';
import {
  type DeliveryRow,
  type ReconstructionResult,
  type SquadMember,
  type WicketRow,
  reconstructDecisionPoint,
} from './match-state.js';
import { batterStatistics, bowlerStatistics } from './statistics.js';

export const DECISION_TYPE = 'bowler_selection';
export const RECENT_FORM_MATCHES = 5;
export const ACTUAL_DECISION_SOURCE =
  'Cricsheet ball-by-ball data: bowler of every delivery in the decision over (one bowler only)';

interface MatchRow {
  id: string;
  matchDate: string;
  teamA: string;
  teamB: string;
  status: string;
  format: string;
}

export type GenerationOutcome =
  | { key: string; status: 'created'; snapshotId: string; summary: string }
  | { key: string; status: 'exists'; snapshotId: string }
  | { key: string; status: 'rejected'; reasons: string[] };

/** The day before the match: statistics include only matches played strictly before it. */
export function statisticsCutoffDate(matchDate: string): string {
  const day = new Date(`${matchDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

async function loadMatch(db: Queryable, externalId: string): Promise<MatchRow | null> {
  const result = await db.query<MatchRow>(
    `SELECT id, match_date AS "matchDate", team_a AS "teamA", team_b AS "teamB", status, format
       FROM matches WHERE data_source = 'cricsheet' AND external_id = $1`,
    [externalId],
  );
  return result.rows[0] ?? null;
}

export async function loadMatchEvents(db: Queryable, matchId: string) {
  const [deliveries, wickets, squads] = await Promise.all([
    db.query<DeliveryRow>(
      `SELECT innings, over_number AS "overNumber", ball_number AS "ballNumber",
              batting_team AS "battingTeam", bowling_team AS "bowlingTeam",
              batter_id AS "batterId", non_striker_id AS "nonStrikerId", bowler_id AS "bowlerId",
              batter_runs AS "batterRuns", total_runs AS "totalRuns", wides, noballs,
              non_boundary AS "nonBoundary", is_super_over AS "isSuperOver"
         FROM deliveries WHERE match_id = $1 ORDER BY innings, over_number, ball_number`,
      [matchId],
    ),
    db.query<WicketRow>(
      `SELECT innings, over_number AS "overNumber", ball_number AS "ballNumber",
              player_out_id AS "playerOutId", kind
         FROM delivery_wickets WHERE match_id = $1`,
      [matchId],
    ),
    db.query<SquadMember>(
      `SELECT mp.team, mp.player_id AS "playerId", p.name
         FROM match_players mp JOIN players p ON p.id = mp.player_id
        WHERE mp.match_id = $1 ORDER BY mp.team, p.name`,
      [matchId],
    ),
  ]);
  return { deliveries: deliveries.rows, wickets: wickets.rows, squads: squads.rows };
}

/** Reconstructs one catalogue entry without writing anything. */
export async function evaluateEntry(
  db: Queryable,
  entry: CatalogueEntry,
): Promise<{ match: MatchRow | null; result: ReconstructionResult }> {
  const match = await loadMatch(db, entry.externalId);
  if (!match) return { match, result: { ok: false, reasons: ['match is not in the database'] } };
  if (match.format !== 't20') return { match, result: { ok: false, reasons: ['not a T20 match'] } };
  if (match.status !== 'completed') return { match, result: { ok: false, reasons: [`match status is ${match.status}`] } };

  const events = await loadMatchEvents(db, match.id);
  const bowlingSquadIds = events.squads.map((s) => s.playerId);
  const prior = await getBowlingCountsAsOf(db, bowlingSquadIds, match.matchDate);
  const result = reconstructDecisionPoint({
    ...events,
    innings: entry.innings,
    overNumber: entry.over - 1,
    priorLegalBalls: new Map([...prior].map(([id, c]) => [id, c.balls])),
  });
  return { match, result };
}

/**
 * Validates a catalogue entry and, if it passes, stores its immutable snapshot
 * and (separately) the actual decision, in one transaction. Idempotent: an
 * existing snapshot at the same position is left untouched.
 */
export async function generateChallenge(pool: pg.Pool, entry: CatalogueEntry): Promise<GenerationOutcome> {
  const key = catalogueKey(entry);
  const { match, result } = await evaluateEntry(pool, entry);
  if (!result.ok) return { key, status: 'rejected', reasons: result.reasons };
  const { state, actual } = result;

  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM match_snapshots WHERE match_id = $1 AND innings = $2 AND over_number = $3 AND ball_number = 1`,
    [match!.id, state.innings, state.overNumber],
  );
  if (existing.rows[0]) return { key, status: 'exists', snapshotId: existing.rows[0].id };

  // ── As-of statistics (strictly before the match date) ─────────────────
  const before = match!.matchDate;
  const bowlerIds = state.candidates.map((c) => c.id);
  const batterIds = [state.striker.id, state.nonStriker.id];
  const [bowling, form, batting, matchups] = await Promise.all([
    getBowlingCountsAsOf(pool, bowlerIds, before),
    getBowlingFormAsOf(pool, bowlerIds, before, RECENT_FORM_MATCHES),
    getBattingCountsAsOf(pool, batterIds, before),
    getMatchupCountsAsOf(pool, batterIds, bowlerIds, before),
  ]);
  const playerStatistics: Record<string, unknown> = {};
  for (const candidate of state.candidates) {
    playerStatistics[candidate.id] = bowlerStatistics(
      candidate.name,
      bowling.get(candidate.id),
      form.get(candidate.id) ?? [],
      matchups.filter((m) => m.bowlerId === candidate.id),
      batterIds,
    );
  }
  for (const batter of [state.striker, state.nonStriker]) {
    playerStatistics[batter.id] = batterStatistics(batter.name, batting.get(batter.id));
  }

  const snapshotId = await withTransaction(pool, async (client) => {
    const snapshot = await createMatchSnapshot(client, {
      matchId: match!.id,
      innings: state.innings,
      overNumber: state.overNumber,
      ballNumber: 1,
      battingTeam: state.battingTeam,
      bowlingTeam: state.bowlingTeam,
      score: state.score,
      wickets: state.wickets,
      target: state.target,
      requiredRuns: state.requiredRuns,
      remainingBalls: state.remainingBalls,
      availablePlayers: {
        decisionType: DECISION_TYPE,
        catalogueKey: key,
        batting: {
          striker: state.striker,
          nonStriker: state.nonStriker,
          partnership: state.partnership,
          yetToBat: state.yetToBat,
        },
        bowling: { candidates: state.candidates, unavailable: state.unavailable },
        innings: { legalBalls: state.legalBalls, overs: state.overs, firstInnings: state.firstInnings },
      },
      playerStatistics,
      statisticsAsOf: statisticsCutoffDate(before),
      dataSource: 'cricsheet',
    });
    await recordActualDecision(client, {
      matchSnapshotId: snapshot.id,
      actualDecision: { decisionType: DECISION_TYPE, bowlerId: actual.bowlerId, bowlerName: actual.bowlerName },
      actualOutcome: {
        over: state.overNumber + 1,
        runsConceded: actual.runsConceded,
        totalRuns: actual.totalRuns,
        wickets: actual.wickets,
        legalBalls: actual.legalBalls,
        deliveries: actual.deliveries,
      },
      source: ACTUAL_DECISION_SOURCE,
    });
    return snapshot.id;
  });

  const situation = state.requiredRuns !== null
    ? `${state.battingTeam} need ${state.requiredRuns} from ${state.remainingBalls}`
    : `${state.battingTeam} ${state.score}/${state.wickets} after ${state.overNumber} overs`;
  return {
    key,
    status: 'created',
    snapshotId,
    summary: `${situation}; ${state.candidates.length} options`,
  };
}
