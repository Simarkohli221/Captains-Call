import type { Queryable } from '../pool.js';

/**
 * Read-only access to players, their pre-computed statistics and matchups.
 * Statistics are produced by the Python pipeline (data-pipeline/); this module
 * never computes or alters them. Every value is passed as a parameter; sort
 * columns come only from the whitelists below.
 */

export type StatsFormat = 't20' | 'odi' | 'test' | 'other';

export interface PlayerSummary {
  id: string;
  name: string;
  country: string | null;
  cricsheetId: string | null;
  matches: number | null;
  runs: number | null;
  wickets: number | null;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
}

export interface PlayerDetail extends PlayerSummary {
  playingRole: string | null;
  battingStyle: string | null;
  bowlingStyle: string | null;
}

export const PLAYER_SORTS = {
  name: 'lower(p.name)',
  matches: 's.matches',
  runs: 's.runs',
  wickets: 's.wickets',
  lastMatchDate: 's.last_match_date',
} as const;
export type PlayerSort = keyof typeof PLAYER_SORTS;
export type SortOrder = 'asc' | 'desc';

export interface ListPlayersQuery {
  format: StatsFormat;
  search?: string | undefined;
  country?: string | undefined;
  sort: PlayerSort;
  order: SortOrder;
  limit: number;
  offset: number;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

const SUMMARY_COLUMNS = `
  p.id,
  p.name,
  p.country,
  p.external_id       AS "cricsheetId",
  s.matches,
  s.runs,
  s.wickets,
  s.first_match_date  AS "firstMatchDate",
  s.last_match_date   AS "lastMatchDate"`;

/** Escapes LIKE wildcards so user input matches literally. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function listPlayers(db: Queryable, q: ListPlayersQuery): Promise<Page<PlayerSummary>> {
  const where: string[] = [];
  const params: unknown[] = [q.format];
  if (q.search) {
    params.push(likePattern(q.search));
    where.push(`p.name ILIKE $${params.length}`);
  }
  if (q.country) {
    params.push(q.country);
    where.push(`lower(p.country) = lower($${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM players p LEFT JOIN player_statistics s ON s.player_id = p.id AND s.format = $1`;

  const total = await db.query<{ total: number }>(`SELECT count(*) AS total ${from} ${whereSql}`, params);
  const direction = q.order === 'asc' ? 'ASC' : 'DESC';
  params.push(q.limit, q.offset);
  const rows = await db.query<PlayerSummary>(
    `SELECT ${SUMMARY_COLUMNS} ${from} ${whereSql}
      ORDER BY ${PLAYER_SORTS[q.sort]} ${direction} NULLS LAST, lower(p.name) ASC, p.id ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows: rows.rows, total: total.rows[0]?.total ?? 0 };
}

export async function getPlayer(db: Queryable, id: string, format: StatsFormat): Promise<PlayerDetail | null> {
  const result = await db.query<PlayerDetail>(
    `SELECT ${SUMMARY_COLUMNS},
            p.playing_role  AS "playingRole",
            p.batting_style AS "battingStyle",
            p.bowling_style AS "bowlingStyle"
       FROM players p
       LEFT JOIN player_statistics s ON s.player_id = p.id AND s.format = $2
      WHERE p.id = $1`,
    [id, format],
  );
  return result.rows[0] ?? null;
}

export interface PlayerStatistics {
  format: StatsFormat;
  matches: number;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  batting: {
    innings: number;
    runs: number;
    ballsFaced: number;
    dismissals: number;
    average: number | null;
    strikeRate: number | null;
    fours: number;
    sixes: number;
    boundaryPercentage: number | null;
  };
  bowling: {
    innings: number;
    balls: number;
    wickets: number;
    runsConceded: number;
    average: number | null;
    economy: number | null;
    strikeRate: number | null;
    dotBalls: number;
    dotBallPercentage: number | null;
  };
  deathOvers: {
    balls: number;
    runsConceded: number;
    wickets: number;
    dotBalls: number;
    economy: number | null;
    dotBallPercentage: number | null;
  };
  recentForm: Record<string, unknown> | null;
  updatedAt: Date;
}

interface StatisticsRow {
  format: StatsFormat;
  matches: number;
  first_match_date: string | null;
  last_match_date: string | null;
  innings: number;
  runs: number;
  balls_faced: number;
  dismissals: number;
  batting_average: number | null;
  strike_rate: number | null;
  fours: number;
  sixes: number;
  boundary_percentage: number | null;
  bowling_innings: number;
  balls_bowled: number;
  wickets: number;
  runs_conceded: number;
  bowling_average: number | null;
  economy: number | null;
  bowling_strike_rate: number | null;
  dot_balls: number;
  dot_ball_percentage: number | null;
  death_balls_bowled: number;
  death_runs_conceded: number;
  death_wickets: number;
  death_dot_balls: number;
  death_economy: number | null;
  death_dot_ball_percentage: number | null;
  recent_form: Record<string, unknown> | null;
  updated_at: Date;
}

export async function getPlayerStatistics(
  db: Queryable,
  playerId: string,
  format: StatsFormat,
): Promise<PlayerStatistics | null> {
  const result = await db.query<StatisticsRow>(
    `SELECT format, matches, first_match_date, last_match_date, innings, runs, balls_faced, dismissals,
            batting_average, strike_rate, fours, sixes, boundary_percentage, bowling_innings, balls_bowled,
            wickets, runs_conceded, bowling_average, economy, bowling_strike_rate, dot_balls,
            dot_ball_percentage, death_balls_bowled, death_runs_conceded, death_wickets, death_dot_balls,
            death_economy, death_dot_ball_percentage, recent_form, updated_at
       FROM player_statistics WHERE player_id = $1 AND format = $2`,
    [playerId, format],
  );
  const r = result.rows[0];
  if (!r) return null;
  return {
    format: r.format,
    matches: r.matches,
    firstMatchDate: r.first_match_date,
    lastMatchDate: r.last_match_date,
    batting: {
      innings: r.innings,
      runs: r.runs,
      ballsFaced: r.balls_faced,
      dismissals: r.dismissals,
      average: r.batting_average,
      strikeRate: r.strike_rate,
      fours: r.fours,
      sixes: r.sixes,
      boundaryPercentage: r.boundary_percentage,
    },
    bowling: {
      innings: r.bowling_innings,
      balls: r.balls_bowled,
      wickets: r.wickets,
      runsConceded: r.runs_conceded,
      average: r.bowling_average,
      economy: r.economy,
      strikeRate: r.bowling_strike_rate,
      dotBalls: r.dot_balls,
      dotBallPercentage: r.dot_ball_percentage,
    },
    deathOvers: {
      balls: r.death_balls_bowled,
      runsConceded: r.death_runs_conceded,
      wickets: r.death_wickets,
      dotBalls: r.death_dot_balls,
      economy: r.death_economy,
      dotBallPercentage: r.death_dot_ball_percentage,
    },
    recentForm: r.recent_form,
    updatedAt: r.updated_at,
  };
}

export const MATCHUP_SORTS = {
  balls: 'm.balls_faced',
  runs: 'm.runs',
  dismissals: 'm.dismissals',
  strikeRate: 'm.strike_rate',
  economy: 'm.economy',
} as const;
export type MatchupSort = keyof typeof MATCHUP_SORTS;
export type MatchupRole = 'batter' | 'bowler';

export interface ListMatchupsQuery {
  playerId: string;
  role: MatchupRole;
  format: StatsFormat;
  opponentId?: string | undefined;
  minBalls: number;
  sort: MatchupSort;
  order: SortOrder;
  limit: number;
  offset: number;
}

export interface Matchup {
  batter: { id: string; name: string };
  bowler: { id: string; name: string };
  deliveries: number;
  ballsFaced: number;
  legalBalls: number;
  runs: number;
  runsConceded: number;
  dismissals: number;
  dotBalls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  economy: number | null;
}

export async function listMatchups(db: Queryable, q: ListMatchupsQuery): Promise<Page<Matchup>> {
  // `role` picks which side of the matchup the player is on; it maps to a fixed column.
  const playerColumn = q.role === 'batter' ? 'm.batter_id' : 'm.bowler_id';
  const opponentColumn = q.role === 'batter' ? 'm.bowler_id' : 'm.batter_id';
  const params: unknown[] = [q.playerId, q.format, q.minBalls];
  let where = `${playerColumn} = $1 AND m.format = $2 AND m.balls_faced >= $3`;
  if (q.opponentId) {
    params.push(q.opponentId);
    where += ` AND ${opponentColumn} = $${params.length}`;
  }
  const total = await db.query<{ total: number }>(
    `SELECT count(*) AS total FROM player_matchups m WHERE ${where}`,
    params,
  );
  const direction = q.order === 'asc' ? 'ASC' : 'DESC';
  params.push(q.limit, q.offset);
  const rows = await db.query<Matchup>(
    `SELECT json_build_object('id', bt.id, 'name', bt.name) AS batter,
            json_build_object('id', bw.id, 'name', bw.name) AS bowler,
            m.deliveries, m.balls_faced AS "ballsFaced", m.legal_balls AS "legalBalls", m.runs,
            m.runs_conceded AS "runsConceded", m.dismissals, m.dot_balls AS "dotBalls", m.fours, m.sixes,
            m.strike_rate AS "strikeRate", m.economy
       FROM player_matchups m
       JOIN players bt ON bt.id = m.batter_id
       JOIN players bw ON bw.id = m.bowler_id
      WHERE ${where}
      ORDER BY ${MATCHUP_SORTS[q.sort]} ${direction} NULLS LAST, m.balls_faced DESC, ${opponentColumn} ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows: rows.rows, total: total.rows[0]?.total ?? 0 };
}
