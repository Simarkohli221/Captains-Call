import type { Queryable } from '../pool.js';
import { likePattern, type Page, type SortOrder, type StatsFormat } from './players.repository.js';

/**
 * Read-only match listing. Matches carry no result/winner column by design
 * (outcomes live in actual_decisions), so none is exposed here.
 */

export interface MatchSummary {
  id: string;
  date: string;
  format: StatsFormat;
  competition: string | null;
  season: string | null;
  venue: string | null;
  city: string | null;
  teamA: string;
  teamB: string;
  status: string;
  gender: string | null;
  teamType: string | null;
  source: { provider: string; dataset: string | null; matchId: string };
}

export const MATCH_SORTS = {
  date: 'm.match_date',
  competition: 'lower(m.competition)',
} as const;
export type MatchSort = keyof typeof MATCH_SORTS;

export interface ListMatchesQuery {
  /** Free text matched against teams, competition, venue and city. */
  search?: string | undefined;
  format?: StatsFormat | undefined;
  team?: string | undefined;
  competition?: string | undefined;
  season?: string | undefined;
  gender?: 'male' | 'female' | undefined;
  teamType?: 'international' | 'club' | undefined;
  dataset?: string | undefined;
  playerId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  sort: MatchSort;
  order: SortOrder;
  limit: number;
  offset: number;
}

export async function listMatches(db: Queryable, q: ListMatchesQuery): Promise<Page<MatchSummary>> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (placeholder: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if (q.search) {
    add(
      (p) =>
        `(m.team_a ILIKE ${p} OR m.team_b ILIKE ${p} OR m.competition ILIKE ${p} OR m.venue ILIKE ${p} OR m.city ILIKE ${p})`,
      likePattern(q.search),
    );
  }
  if (q.format) add((p) => `m.format = ${p}`, q.format);
  if (q.team) add((p) => `(lower(m.team_a) = lower(${p}) OR lower(m.team_b) = lower(${p}))`, q.team);
  if (q.competition) add((p) => `lower(m.competition) = lower(${p})`, q.competition);
  if (q.season) add((p) => `m.season = ${p}`, q.season);
  if (q.gender) add((p) => `m.gender = ${p}`, q.gender);
  if (q.teamType) add((p) => `m.team_type = ${p}`, q.teamType);
  if (q.dataset) add((p) => `m.source_dataset = ${p}`, q.dataset);
  if (q.from) add((p) => `m.match_date >= ${p}`, q.from);
  if (q.to) add((p) => `m.match_date <= ${p}`, q.to);
  if (q.playerId) {
    add((p) => `EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND mp.player_id = ${p})`, q.playerId);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = await db.query<{ total: number }>(`SELECT count(*) AS total FROM matches m ${whereSql}`, params);
  const direction = q.order === 'asc' ? 'ASC' : 'DESC';
  params.push(q.limit, q.offset);
  const rows = await db.query<MatchSummary>(
    `SELECT m.id, m.match_date AS date, m.format, m.competition, m.season, m.venue, m.city,
            m.team_a AS "teamA", m.team_b AS "teamB", m.status, m.gender, m.team_type AS "teamType",
            json_build_object('provider', m.data_source, 'dataset', m.source_dataset, 'matchId', m.external_id)
              AS source
       FROM matches m ${whereSql}
      ORDER BY ${MATCH_SORTS[q.sort]} ${direction} NULLS LAST, m.match_date DESC, m.external_id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows: rows.rows, total: total.rows[0]?.total ?? 0 };
}

export interface MatchFilterOptions {
  formats: Array<{ value: string; matches: number }>;
  competitions: Array<{ value: string; matches: number }>;
  teams: Array<{ value: string; matches: number }>;
  dateRange: { from: string | null; to: string | null };
}

/** Values that actually occur in the data, for filter controls. */
export async function getMatchFilterOptions(db: Queryable): Promise<MatchFilterOptions> {
  const [formats, competitions, teams, range] = await Promise.all([
    db.query<{ value: string; matches: number }>(
      `SELECT format AS value, count(*)::int AS matches FROM matches GROUP BY format ORDER BY count(*) DESC`,
    ),
    db.query<{ value: string; matches: number }>(
      `SELECT competition AS value, count(*)::int AS matches FROM matches
        WHERE competition IS NOT NULL GROUP BY competition ORDER BY count(*) DESC, competition`,
    ),
    db.query<{ value: string; matches: number }>(
      `SELECT team AS value, count(*)::int AS matches
         FROM (SELECT team_a AS team FROM matches UNION ALL SELECT team_b FROM matches) t
        GROUP BY team ORDER BY team`,
    ),
    db.query<{ from: string | null; to: string | null }>(
      `SELECT min(match_date) AS "from", max(match_date) AS "to" FROM matches`,
    ),
  ]);
  return {
    formats: formats.rows,
    competitions: competitions.rows,
    teams: teams.rows,
    dateRange: range.rows[0] ?? { from: null, to: null },
  };
}
