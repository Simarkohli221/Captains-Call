import type { Queryable } from '../pool.js';

export type DataSource = 'cricsheet' | 'cricketdata' | 'manual';

export interface NewMatchSnapshot {
  matchId: string;
  innings: number;
  overNumber: number;
  ballNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number | null;
  /** Players each side could use at the decision point (e.g. { bowling: [...], batting: [...] }). */
  availablePlayers: Record<string, unknown>;
  /** Statistics as known on `statisticsAsOf`, keyed by player id. */
  playerStatistics: Record<string, unknown>;
  /** Cut-off date (YYYY-MM-DD) for the statistics; must not be after the match date. */
  statisticsAsOf: string;
  dataSource: DataSource;
}

export interface MatchSnapshot extends NewMatchSnapshot {
  id: string;
  snapshotTimestamp: Date;
}

const SNAPSHOT_COLUMNS = `
  id,
  match_id           AS "matchId",
  innings,
  over_number        AS "overNumber",
  ball_number        AS "ballNumber",
  batting_team       AS "battingTeam",
  bowling_team       AS "bowlingTeam",
  score,
  wickets,
  target,
  required_runs      AS "requiredRuns",
  remaining_balls    AS "remainingBalls",
  available_players  AS "availablePlayers",
  player_statistics  AS "playerStatistics",
  statistics_as_of   AS "statisticsAsOf",
  snapshot_timestamp AS "snapshotTimestamp",
  data_source        AS "dataSource"`;

/** Freezes the match context at a decision point. Snapshots can never be updated. */
export async function createMatchSnapshot(db: Queryable, input: NewMatchSnapshot): Promise<MatchSnapshot> {
  const result = await db.query<MatchSnapshot>(
    `INSERT INTO match_snapshots (
       match_id, innings, over_number, ball_number, batting_team, bowling_team,
       score, wickets, target, required_runs, remaining_balls,
       available_players, player_statistics, statistics_as_of, data_source
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14, $15)
     RETURNING ${SNAPSHOT_COLUMNS}`,
    [
      input.matchId,
      input.innings,
      input.overNumber,
      input.ballNumber,
      input.battingTeam,
      input.bowlingTeam,
      input.score,
      input.wickets,
      input.target,
      input.requiredRuns,
      input.remainingBalls,
      JSON.stringify(input.availablePlayers),
      JSON.stringify(input.playerStatistics),
      input.statisticsAsOf,
      input.dataSource,
    ],
  );
  return result.rows[0]!;
}

export async function getMatchSnapshot(db: Queryable, id: string): Promise<MatchSnapshot | null> {
  const result = await db.query<MatchSnapshot>(
    `SELECT ${SNAPSHOT_COLUMNS} FROM match_snapshots WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}
