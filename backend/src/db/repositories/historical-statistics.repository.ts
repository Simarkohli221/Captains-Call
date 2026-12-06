import type { Queryable } from '../pool.js';
import { BOWLER_WICKET_KINDS, NOT_OUT_KINDS } from './match-detail.repository.js';

/**
 * "As of" statistics: the same definitions as the Phase 3 statistics engine
 * (data-pipeline/captains_call_pipeline/statistics), restricted to matches
 * played STRICTLY BEFORE a cut-off date.
 *
 * Cut-off rule (no hindsight): only T20 matches with match_date < `before`
 * count. Matches on the same calendar day are excluded too, because the
 * dataset has no start times and a same-day match may have finished after the
 * decision point. Super overs are excluded, as everywhere else.
 *
 * The overall player_statistics table is NOT used here: it covers every
 * imported match, including ones played after any historical scenario.
 */

const DEATH_FIRST = 15;
const DEATH_LAST = 19;

export interface BowlingCountsAsOf {
  playerId: string;
  matches: number;
  innings: number;
  balls: number;
  runsConceded: number;
  wickets: number;
  dotBalls: number;
  deathBalls: number;
  deathRunsConceded: number;
  deathWickets: number;
  deathDotBalls: number;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
}

export interface BattingCountsAsOf {
  playerId: string;
  innings: number;
  runs: number;
  ballsFaced: number;
  dismissals: number;
  fours: number;
  sixes: number;
  deathBallsFaced: number;
  deathRuns: number;
}

export interface MatchupCountsAsOf {
  batterId: string;
  bowlerId: string;
  ballsFaced: number;
  legalBalls: number;
  runs: number;
  runsConceded: number;
  dismissals: number;
  dotBalls: number;
  fours: number;
  sixes: number;
}

export interface BowlingFormLine {
  playerId: string;
  matchDate: string;
  opponent: string;
  competition: string | null;
  balls: number;
  runsConceded: number;
  wickets: number;
}

const BOWLER_KINDS = BOWLER_WICKET_KINDS;
const NOT_OUT = NOT_OUT_KINDS;

/** Deliveries of eligible matches (T20, before the cut-off, no super overs). */
const ELIGIBLE = `
  FROM deliveries d
  JOIN matches m ON m.id = d.match_id
 WHERE m.format = 't20' AND m.match_date < $2::date AND NOT d.is_super_over`;

/** Bowler-credited wickets taken on one delivery (0, or 1 in practice). */
const BOWLER_WICKETS_ON_DELIVERY = `
  (SELECT count(*)::int FROM delivery_wickets w
    WHERE w.match_id = d.match_id AND w.innings = d.innings AND w.over_number = d.over_number
      AND w.ball_number = d.ball_number AND w.kind = ANY($3::text[]))`;

export async function getBowlingCountsAsOf(
  db: Queryable,
  playerIds: readonly string[],
  before: string,
): Promise<Map<string, BowlingCountsAsOf>> {
  if (playerIds.length === 0) return new Map();
  const result = await db.query<BowlingCountsAsOf>(
    `WITH d AS (
       SELECT d.bowler_id, d.match_id, d.innings, m.match_date,
              (d.wides = 0 AND d.noballs = 0) AS legal,
              d.batter_runs + d.wides + d.noballs AS charged,
              d.over_number BETWEEN ${DEATH_FIRST} AND ${DEATH_LAST} AS death,
              ${BOWLER_WICKETS_ON_DELIVERY} AS wkts
         ${ELIGIBLE} AND d.bowler_id = ANY($1::uuid[])
     )
     SELECT bowler_id AS "playerId",
            count(DISTINCT match_id)::int AS matches,
            count(DISTINCT (match_id, innings))::int AS innings,
            count(*) FILTER (WHERE legal)::int AS balls,
            sum(charged)::int AS "runsConceded",
            sum(wkts)::int AS wickets,
            count(*) FILTER (WHERE legal AND charged = 0)::int AS "dotBalls",
            count(*) FILTER (WHERE legal AND death)::int AS "deathBalls",
            coalesce(sum(charged) FILTER (WHERE death), 0)::int AS "deathRunsConceded",
            coalesce(sum(wkts) FILTER (WHERE death), 0)::int AS "deathWickets",
            count(*) FILTER (WHERE legal AND charged = 0 AND death)::int AS "deathDotBalls",
            min(match_date)::text AS "firstMatchDate",
            max(match_date)::text AS "lastMatchDate"
       FROM d GROUP BY bowler_id`,
    [playerIds, before, BOWLER_KINDS],
  );
  return new Map(result.rows.map((row) => [row.playerId, row]));
}

export async function getBattingCountsAsOf(
  db: Queryable,
  playerIds: readonly string[],
  before: string,
): Promise<Map<string, BattingCountsAsOf>> {
  if (playerIds.length === 0) return new Map();
  const result = await db.query<BattingCountsAsOf>(
    `WITH faced AS (
       SELECT d.batter_id AS player_id,
              count(*) FILTER (WHERE d.wides = 0)::int AS balls,
              sum(d.batter_runs)::int AS runs,
              count(*) FILTER (WHERE d.batter_runs = 4 AND NOT d.non_boundary)::int AS fours,
              count(*) FILTER (WHERE d.batter_runs = 6 AND NOT d.non_boundary)::int AS sixes,
              count(*) FILTER (WHERE d.wides = 0 AND d.over_number BETWEEN ${DEATH_FIRST} AND ${DEATH_LAST})::int
                AS death_balls,
              coalesce(sum(d.batter_runs) FILTER (WHERE d.over_number BETWEEN ${DEATH_FIRST} AND ${DEATH_LAST}), 0)::int
                AS death_runs
         ${ELIGIBLE} AND d.batter_id = ANY($1::uuid[])
        GROUP BY d.batter_id
     ),
     -- Batting innings: at the crease as striker or non-striker, or dismissed (same as the engine).
     appearances AS (
       SELECT DISTINCT d.match_id, d.innings, d.batter_id AS player_id ${ELIGIBLE} AND d.batter_id = ANY($1::uuid[])
       UNION
       SELECT DISTINCT d.match_id, d.innings, d.non_striker_id ${ELIGIBLE} AND d.non_striker_id = ANY($1::uuid[])
       UNION
       SELECT DISTINCT w.match_id, w.innings, w.player_out_id
         FROM delivery_wickets w
         JOIN deliveries d USING (match_id, innings, over_number, ball_number)
         JOIN matches m ON m.id = d.match_id
        WHERE m.format = 't20' AND m.match_date < $2::date AND NOT d.is_super_over
          AND w.player_out_id = ANY($1::uuid[])
     ),
     outs AS (
       SELECT w.player_out_id AS player_id, count(*)::int AS n
         FROM delivery_wickets w
         JOIN deliveries d USING (match_id, innings, over_number, ball_number)
         JOIN matches m ON m.id = d.match_id
        WHERE m.format = 't20' AND m.match_date < $2::date AND NOT d.is_super_over
          AND w.player_out_id = ANY($1::uuid[]) AND w.kind <> ALL($3::text[])
        GROUP BY w.player_out_id
     ),
     innings AS (SELECT player_id, count(*)::int AS n FROM appearances GROUP BY player_id)
     SELECT i.player_id AS "playerId",
            i.n AS innings,
            coalesce(f.runs, 0) AS runs,
            coalesce(f.balls, 0) AS "ballsFaced",
            coalesce(o.n, 0) AS dismissals,
            coalesce(f.fours, 0) AS fours,
            coalesce(f.sixes, 0) AS sixes,
            coalesce(f.death_balls, 0) AS "deathBallsFaced",
            coalesce(f.death_runs, 0) AS "deathRuns"
       FROM innings i
       LEFT JOIN faced f ON f.player_id = i.player_id
       LEFT JOIN outs o ON o.player_id = i.player_id`,
    [playerIds, before, NOT_OUT],
  );
  return new Map(result.rows.map((row) => [row.playerId, row]));
}

export async function getMatchupCountsAsOf(
  db: Queryable,
  batterIds: readonly string[],
  bowlerIds: readonly string[],
  before: string,
): Promise<MatchupCountsAsOf[]> {
  if (batterIds.length === 0 || bowlerIds.length === 0) return [];
  const result = await db.query<MatchupCountsAsOf>(
    `WITH d AS (
       SELECT d.*,
              -- The batter dismissed by a bowler-credited wicket on this ball (as in the engine).
              (SELECT count(*)::int FROM delivery_wickets w
                WHERE w.match_id = d.match_id AND w.innings = d.innings AND w.over_number = d.over_number
                  AND w.ball_number = d.ball_number AND w.kind = ANY($4::text[])
                  AND w.player_out_id = d.batter_id) AS outs
         ${ELIGIBLE} AND d.batter_id = ANY($1::uuid[]) AND d.bowler_id = ANY($3::uuid[])
     )
     SELECT batter_id AS "batterId", bowler_id AS "bowlerId",
            count(*) FILTER (WHERE wides = 0)::int AS "ballsFaced",
            count(*) FILTER (WHERE wides = 0 AND noballs = 0)::int AS "legalBalls",
            sum(batter_runs)::int AS runs,
            sum(batter_runs + wides + noballs)::int AS "runsConceded",
            sum(outs)::int AS dismissals,
            count(*) FILTER (WHERE wides = 0 AND noballs = 0 AND batter_runs = 0)::int AS "dotBalls",
            count(*) FILTER (WHERE batter_runs = 4 AND NOT non_boundary)::int AS fours,
            count(*) FILTER (WHERE batter_runs = 6 AND NOT non_boundary)::int AS sixes
       FROM d GROUP BY batter_id, bowler_id`,
    [batterIds, before, bowlerIds, BOWLER_KINDS],
  );
  return result.rows;
}

/** Each bowler's last `limit` eligible matches in which they bowled, most recent first. */
export async function getBowlingFormAsOf(
  db: Queryable,
  playerIds: readonly string[],
  before: string,
  limit: number,
): Promise<Map<string, BowlingFormLine[]>> {
  const byPlayer = new Map<string, BowlingFormLine[]>();
  if (playerIds.length === 0) return byPlayer;
  const result = await db.query<BowlingFormLine & { rn: number }>(
    `WITH d AS (
       SELECT d.bowler_id, d.match_id, m.match_date, m.competition, d.batting_team,
              (d.wides = 0 AND d.noballs = 0) AS legal,
              d.batter_runs + d.wides + d.noballs AS charged,
              ${BOWLER_WICKETS_ON_DELIVERY} AS wkts
         ${ELIGIBLE} AND d.bowler_id = ANY($1::uuid[])
     ),
     per_match AS (
       SELECT bowler_id, match_id, match_date, competition, min(batting_team) AS opponent,
              count(*) FILTER (WHERE legal)::int AS balls, sum(charged)::int AS runs, sum(wkts)::int AS wickets
         FROM d GROUP BY bowler_id, match_id, match_date, competition
     ),
     ranked AS (
       SELECT p.*, row_number() OVER (PARTITION BY p.bowler_id ORDER BY p.match_date DESC, mt.external_id DESC) AS rn
         FROM per_match p JOIN matches mt ON mt.id = p.match_id
     )
     SELECT bowler_id AS "playerId", match_date::text AS "matchDate", opponent, competition,
            balls, runs AS "runsConceded", wickets, rn
       FROM ranked WHERE rn <= $4 ORDER BY bowler_id, rn`,
    [playerIds, before, BOWLER_KINDS, limit],
  );
  for (const { rn: _rn, ...line } of result.rows) {
    const list = byPlayer.get(line.playerId) ?? [];
    list.push(line);
    byPlayer.set(line.playerId, list);
  }
  return byPlayer;
}
