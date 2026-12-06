import type { Queryable } from '../pool.js';
import type { MatchSummary } from './matches.repository.js';

/**
 * Read-only match detail: squads, innings summaries and scorecards derived
 * from the imported ball-by-ball deliveries. Scoring rules are the same as the
 * data pipeline's (data-pipeline/captains_call_pipeline/statistics/rules.py):
 *   - legal ball = neither a wide nor a no-ball; batters face every non-wide
 *   - bowler is charged batter runs + wides + no-balls (not byes/leg-byes/penalty)
 *   - bowler wickets exclude run outs, retirements, obstructing, timed out, etc.
 *   - "retired hurt" / "retired not out" are not dismissals
 * Results are deliberately absent: the schema stores no winner (see architecture.md).
 */

export const BOWLER_WICKET_KINDS = ['bowled', 'caught', 'caught and bowled', 'lbw', 'stumped', 'hit wicket'];
export const NOT_OUT_KINDS = ['retired hurt', 'retired not out'];

export interface SquadPlayer {
  id: string;
  name: string;
  /** The name as recorded in this match's source file. */
  nameInMatch: string;
}

export interface Squad {
  team: string;
  players: SquadPlayer[];
}

export interface PhaseSummary {
  phase: 'powerplay' | 'middle' | 'death';
  /** 1-based overs covered, e.g. 1-6. */
  overs: string;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface InningsSummary {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  isSuperOver: boolean;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { total: number; wides: number; noballs: number; byes: number; legbyes: number; penalty: number };
  fours: number;
  sixes: number;
  dotBalls: number;
  phases: PhaseSummary[];
}

export interface BattingEntry {
  player: { id: string; name: string };
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  /** null = not out. */
  dismissal: { kind: string; bowler: { id: string; name: string } | null } | null;
  /** e.g. 'retired hurt' when the batter left the field without being dismissed. */
  notOutNote: string | null;
}

export interface BowlingEntry {
  player: { id: string; name: string };
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number | null;
  dotBalls: number;
  wides: number;
  noballs: number;
}

export interface InningsScorecard {
  innings: number;
  batting: BattingEntry[];
  didNotBat: Array<{ id: string; name: string }>;
  bowling: BowlingEntry[];
}

export interface MatchDetail {
  match: MatchSummary;
  squads: Squad[];
  innings: InningsSummary[];
  scorecards: InningsScorecard[];
}

function ratio(numerator: number, denominator: number, multiplier: number): number | null {
  if (denominator === 0) return null;
  return Math.round(((numerator * multiplier) / denominator) * 100 + Number.EPSILON) / 100;
}

const MATCH_COLUMNS = `
  m.id, m.match_date AS date, m.format, m.competition, m.season, m.venue, m.city,
  m.team_a AS "teamA", m.team_b AS "teamB", m.status, m.gender, m.team_type AS "teamType",
  json_build_object('provider', m.data_source, 'dataset', m.source_dataset, 'matchId', m.external_id) AS source`;

export async function getMatchDetail(db: Queryable, id: string): Promise<MatchDetail | null> {
  const matchResult = await db.query<MatchSummary>(`SELECT ${MATCH_COLUMNS} FROM matches m WHERE m.id = $1`, [id]);
  const match = matchResult.rows[0];
  if (!match) return null;

  const [squads, innings, phases, batting, bowling] = await Promise.all([
    loadSquads(db, id, match),
    loadInnings(db, id),
    loadPhases(db, id),
    loadBatting(db, id),
    loadBowling(db, id),
  ]);

  for (const summary of innings) {
    summary.phases = phases.filter((p) => p.innings === summary.innings).map(({ innings: _ignored, ...p }) => p);
  }

  const scorecards: InningsScorecard[] = innings.map((summary) => {
    const entries = batting.filter((b) => b.innings === summary.innings).map(({ innings: _i, ...b }) => b);
    const batted = new Set(entries.map((b) => b.player.id));
    const squad = squads.find((s) => s.team === summary.battingTeam);
    return {
      innings: summary.innings,
      batting: entries,
      // Super overs only involve a few players: listing the rest as "did not bat" would mislead.
      didNotBat: summary.isSuperOver
        ? []
        : (squad?.players ?? []).filter((p) => !batted.has(p.id)).map((p) => ({ id: p.id, name: p.name })),
      bowling: bowling.filter((b) => b.innings === summary.innings).map(({ innings: _i, ...b }) => b),
    };
  });

  return { match, squads, innings, scorecards };
}

async function loadSquads(db: Queryable, matchId: string, match: MatchSummary): Promise<Squad[]> {
  // Order each squad by first appearance at the crease (batting order), then by name.
  // Same positions as the batting card: on a shared first ball the striker comes before the non-striker.
  const result = await db.query<{ team: string; id: string; name: string; nameInMatch: string }>(
    `WITH appearances AS (
       SELECT player_id, min(position) AS position FROM (
         SELECT batter_id AS player_id, innings * 1000000 + over_number * 1000 + ball_number * 10 AS position
           FROM deliveries WHERE match_id = $1 AND NOT is_super_over
         UNION ALL
         SELECT non_striker_id, innings * 1000000 + over_number * 1000 + ball_number * 10 + 1
           FROM deliveries WHERE match_id = $1 AND NOT is_super_over
       ) a GROUP BY player_id
     )
     SELECT mp.team, p.id, p.name, mp.source_name AS "nameInMatch"
       FROM match_players mp
       JOIN players p ON p.id = mp.player_id
       LEFT JOIN appearances a ON a.player_id = mp.player_id
      WHERE mp.match_id = $1
      ORDER BY mp.team, a.position NULLS LAST, mp.source_name`,
    [matchId],
  );
  const order = [match.teamA, match.teamB];
  const byTeam = new Map<string, SquadPlayer[]>();
  for (const row of result.rows) {
    const list = byTeam.get(row.team) ?? [];
    list.push({ id: row.id, name: row.name, nameInMatch: row.nameInMatch });
    byTeam.set(row.team, list);
  }
  return [...byTeam.entries()]
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([team, players]) => ({ team, players }));
}

async function loadInnings(db: Queryable, matchId: string): Promise<InningsSummary[]> {
  const result = await db.query<{
    innings: number;
    battingTeam: string;
    bowlingTeam: string;
    isSuperOver: boolean;
    runs: number;
    legalBalls: number;
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
    penalty: number;
    fours: number;
    sixes: number;
    dotBalls: number;
    wickets: number;
  }>(
    `SELECT d.innings, min(d.batting_team) AS "battingTeam", min(d.bowling_team) AS "bowlingTeam",
            bool_or(d.is_super_over) AS "isSuperOver",
            sum(d.total_runs)::int AS runs,
            count(*) FILTER (WHERE d.wides = 0 AND d.noballs = 0)::int AS "legalBalls",
            sum(d.wides)::int AS wides, sum(d.noballs)::int AS noballs, sum(d.byes)::int AS byes,
            sum(d.legbyes)::int AS legbyes, sum(d.penalty)::int AS penalty,
            count(*) FILTER (WHERE d.batter_runs = 4 AND NOT d.non_boundary)::int AS fours,
            count(*) FILTER (WHERE d.batter_runs = 6 AND NOT d.non_boundary)::int AS sixes,
            count(*) FILTER (WHERE d.wides = 0 AND d.noballs = 0 AND d.total_runs = 0)::int AS "dotBalls",
            (SELECT count(*) FROM delivery_wickets w
              WHERE w.match_id = d.match_id AND w.innings = d.innings AND w.kind <> ALL($2))::int AS wickets
       FROM deliveries d WHERE d.match_id = $1
      GROUP BY d.match_id, d.innings ORDER BY d.innings`,
    [matchId, NOT_OUT_KINDS],
  );
  return result.rows.map((r) => ({
    innings: r.innings,
    battingTeam: r.battingTeam,
    bowlingTeam: r.bowlingTeam,
    isSuperOver: r.isSuperOver,
    runs: r.runs,
    wickets: r.wickets,
    legalBalls: r.legalBalls,
    extras: {
      total: r.wides + r.noballs + r.byes + r.legbyes + r.penalty,
      wides: r.wides,
      noballs: r.noballs,
      byes: r.byes,
      legbyes: r.legbyes,
      penalty: r.penalty,
    },
    fours: r.fours,
    sixes: r.sixes,
    dotBalls: r.dotBalls,
    phases: [],
  }));
}

async function loadPhases(db: Queryable, matchId: string): Promise<Array<PhaseSummary & { innings: number }>> {
  const result = await db.query<{ innings: number; phase: PhaseSummary['phase']; runs: number; wickets: number; legalBalls: number }>(
    `WITH d AS (
       SELECT d.*, CASE WHEN over_number < 6 THEN 'powerplay' WHEN over_number < 15 THEN 'middle' ELSE 'death' END AS phase
         FROM deliveries d WHERE d.match_id = $1 AND NOT d.is_super_over
     )
     SELECT d.innings, d.phase, sum(d.total_runs)::int AS runs,
            count(*) FILTER (WHERE d.wides = 0 AND d.noballs = 0)::int AS "legalBalls",
            coalesce(sum((SELECT count(*) FROM delivery_wickets w
                           WHERE (w.match_id, w.innings, w.over_number, w.ball_number)
                               = (d.match_id, d.innings, d.over_number, d.ball_number)
                             AND w.kind <> ALL($2))), 0)::int AS wickets
       FROM d GROUP BY d.innings, d.phase`,
    [matchId, NOT_OUT_KINDS],
  );
  const label = { powerplay: '1-6', middle: '7-15', death: '16-20' } as const;
  const order = ['powerplay', 'middle', 'death'];
  return result.rows
    .map((r) => ({ ...r, overs: label[r.phase] }))
    .sort((a, b) => a.innings - b.innings || order.indexOf(a.phase) - order.indexOf(b.phase));
}

async function loadBatting(db: Queryable, matchId: string): Promise<Array<BattingEntry & { innings: number }>> {
  const result = await db.query<{
    innings: number;
    id: string;
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    outKind: string | null;
    outBowlerId: string | null;
    outBowlerName: string | null;
    notOutKind: string | null;
  }>(
    `WITH d AS (SELECT * FROM deliveries WHERE match_id = $1),
     appearances AS (
       SELECT innings, player_id, min(position) AS position FROM (
         SELECT innings, batter_id AS player_id, over_number * 1000 + ball_number * 10 AS position FROM d
         UNION ALL SELECT innings, non_striker_id, over_number * 1000 + ball_number * 10 + 1 FROM d
         UNION ALL SELECT w.innings, w.player_out_id, w.over_number * 1000 + w.ball_number * 10 + 2
           FROM delivery_wickets w WHERE w.match_id = $1
       ) a GROUP BY innings, player_id
     ),
     figures AS (
       SELECT innings, batter_id AS player_id, sum(batter_runs)::int AS runs,
              count(*) FILTER (WHERE wides = 0)::int AS balls,
              count(*) FILTER (WHERE batter_runs = 4 AND NOT non_boundary)::int AS fours,
              count(*) FILTER (WHERE batter_runs = 6 AND NOT non_boundary)::int AS sixes
         FROM d GROUP BY innings, batter_id
     ),
     outs AS (
       SELECT DISTINCT ON (w.innings, w.player_out_id) w.innings, w.player_out_id, w.kind, d.bowler_id
         FROM delivery_wickets w JOIN d USING (innings, over_number, ball_number)
        WHERE w.match_id = $1 AND w.kind <> ALL($2)
        ORDER BY w.innings, w.player_out_id, w.over_number DESC, w.ball_number DESC
     ),
     not_outs AS (
       SELECT DISTINCT ON (w.innings, w.player_out_id) w.innings, w.player_out_id, w.kind
         FROM delivery_wickets w
        WHERE w.match_id = $1 AND w.kind = ANY($2)
        ORDER BY w.innings, w.player_out_id, w.over_number DESC, w.ball_number DESC
     )
     SELECT a.innings, p.id, p.name, coalesce(f.runs, 0) AS runs, coalesce(f.balls, 0) AS balls,
            coalesce(f.fours, 0) AS fours, coalesce(f.sixes, 0) AS sixes,
            o.kind AS "outKind",
            CASE WHEN o.kind = ANY($3) THEN bw.id END AS "outBowlerId",
            CASE WHEN o.kind = ANY($3) THEN bw.name END AS "outBowlerName",
            n.kind AS "notOutKind"
       FROM appearances a
       JOIN players p ON p.id = a.player_id
       LEFT JOIN figures f ON f.innings = a.innings AND f.player_id = a.player_id
       LEFT JOIN outs o ON o.innings = a.innings AND o.player_out_id = a.player_id
       LEFT JOIN players bw ON bw.id = o.bowler_id
       LEFT JOIN not_outs n ON n.innings = a.innings AND n.player_out_id = a.player_id
      ORDER BY a.innings, a.position`,
    [matchId, NOT_OUT_KINDS, BOWLER_WICKET_KINDS],
  );
  return result.rows.map((r) => ({
    innings: r.innings,
    player: { id: r.id, name: r.name },
    runs: r.runs,
    balls: r.balls,
    fours: r.fours,
    sixes: r.sixes,
    strikeRate: ratio(r.runs, r.balls, 100),
    dismissal: r.outKind
      ? { kind: r.outKind, bowler: r.outBowlerId ? { id: r.outBowlerId, name: r.outBowlerName ?? '' } : null }
      : null,
    notOutNote: r.outKind ? null : r.notOutKind,
  }));
}

async function loadBowling(db: Queryable, matchId: string): Promise<Array<BowlingEntry & { innings: number }>> {
  const result = await db.query<{
    innings: number;
    id: string;
    name: string;
    legalBalls: number;
    runs: number;
    dotBalls: number;
    wides: number;
    noballs: number;
    wickets: number;
    maidens: number;
  }>(
    `WITH d AS (SELECT * FROM deliveries WHERE match_id = $1),
     overs AS (
       -- A maiden: a complete over (6 legal balls) by one bowler with no runs charged to them.
       SELECT innings, min(bowler_id::text)::uuid AS bowler_id
         FROM d GROUP BY innings, over_number
        HAVING count(DISTINCT bowler_id) = 1
           AND count(*) FILTER (WHERE wides = 0 AND noballs = 0) >= 6
           AND sum(batter_runs + wides + noballs) = 0
     ),
     wkts AS (
       SELECT d.innings, d.bowler_id, count(*)::int AS wickets
         FROM delivery_wickets w JOIN d USING (innings, over_number, ball_number)
        WHERE w.match_id = $1 AND w.kind = ANY($2)
        GROUP BY d.innings, d.bowler_id
     )
     SELECT d.innings, p.id, p.name,
            count(*) FILTER (WHERE d.wides = 0 AND d.noballs = 0)::int AS "legalBalls",
            sum(d.batter_runs + d.wides + d.noballs)::int AS runs,
            count(*) FILTER (WHERE d.wides = 0 AND d.noballs = 0 AND d.batter_runs = 0)::int AS "dotBalls",
            count(*) FILTER (WHERE d.wides > 0)::int AS wides,
            count(*) FILTER (WHERE d.noballs > 0)::int AS noballs,
            coalesce(min(k.wickets), 0)::int AS wickets,
            (SELECT count(*) FROM overs o WHERE o.innings = d.innings AND o.bowler_id = d.bowler_id)::int AS maidens
       FROM d
       JOIN players p ON p.id = d.bowler_id
       LEFT JOIN wkts k ON k.innings = d.innings AND k.bowler_id = d.bowler_id
      GROUP BY d.innings, d.bowler_id, p.id, p.name
      ORDER BY d.innings, min(d.over_number * 1000 + d.ball_number)`,
    [matchId, BOWLER_WICKET_KINDS],
  );
  return result.rows.map((r) => ({
    innings: r.innings,
    player: { id: r.id, name: r.name },
    legalBalls: r.legalBalls,
    maidens: r.maidens,
    runs: r.runs,
    wickets: r.wickets,
    economy: ratio(r.runs, r.legalBalls, 6),
    dotBalls: r.dotBalls,
    wides: r.wides,
    noballs: r.noballs,
  }));
}
