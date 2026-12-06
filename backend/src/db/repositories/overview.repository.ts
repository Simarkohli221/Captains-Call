import type { Queryable } from '../pool.js';

/** Platform-wide counts, read straight from the imported data. */
export interface Overview {
  matches: number;
  players: number;
  deliveries: number;
  matchups: number;
  playersWithStatistics: number;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  datasets: Array<{ dataset: string | null; gender: string | null; teamType: string | null; matches: number }>;
  statisticsUpdatedAt: Date | null;
}

export async function getOverview(db: Queryable): Promise<Overview> {
  const [totals, datasets] = await Promise.all([
    db.query<Omit<Overview, 'datasets'>>(
      `SELECT (SELECT count(*) FROM matches)::int                AS matches,
              (SELECT count(*) FROM players)::int                AS players,
              (SELECT count(*) FROM deliveries)::int             AS deliveries,
              (SELECT count(*) FROM player_matchups)::int        AS matchups,
              (SELECT count(*) FROM player_statistics)::int      AS "playersWithStatistics",
              (SELECT min(match_date) FROM matches)              AS "firstMatchDate",
              (SELECT max(match_date) FROM matches)              AS "lastMatchDate",
              (SELECT max(updated_at) FROM player_statistics)    AS "statisticsUpdatedAt"`,
    ),
    db.query<Overview['datasets'][number]>(
      `SELECT source_dataset AS dataset, gender, team_type AS "teamType", count(*)::int AS matches
         FROM matches GROUP BY 1, 2, 3 ORDER BY count(*) DESC`,
    ),
  ]);
  const row = totals.rows[0]!;
  return { ...row, datasets: datasets.rows };
}
