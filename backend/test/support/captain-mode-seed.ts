import type pg from 'pg';
import { type FixtureTeam, buildFixtureMatch } from './t20-fixture.js';

/**
 * Seeds the synthetic Captain Mode matches used by the PostgreSQL tests:
 * "Fixture XI" v "Sample XI", played four times:
 *   cc-prior     2024-05-01  before the scenario: the ONLY match statistics may use
 *   cc-scenario  2024-06-01  the challenge: innings 2, decision before the 17th over
 *   cc-sameday   2024-06-01  same day: excluded (no start times in the data)
 *   cc-later     2024-07-01  after: excluded
 * Returns player ids ('F8' → uuid) and match ids ('cc-scenario' → uuid).
 */
export async function seedCaptainModeMatches(pool: pg.Pool): Promise<{ ids: Map<string, string>; matchIds: Map<string, string> }> {
  const ids = new Map<string, string>();
  const matchIds = new Map<string, string>();
  const uuid = (key: string) => ids.get(key)!;
  for (const side of ['F', 'S']) {
    for (let i = 1; i <= 11; i++) {
      const team = side === 'F' ? 'Fixture XI' : 'Sample XI';
      const r = await pool.query<{ id: string }>(
        `INSERT INTO players (external_id, name) VALUES ($1, $2) RETURNING id`,
        [`fixture-${side}${i}`, `${team} Player ${i}`],
      );
      ids.set(`${side}${i}`, r.rows[0]!.id);
    }
  }
  const team = (name: string, side: string): FixtureTeam => ({
    name,
    players: Array.from({ length: 11 }, (_, i) => uuid(`${side}${i + 1}`)),
  });
  const match = buildFixtureMatch(team('Fixture XI', 'F'), team('Sample XI', 'S'));

  for (const [ext, date] of [
    ['cc-prior', '2024-05-01'],
    ['cc-scenario', '2024-06-01'],
    ['cc-sameday', '2024-06-01'],
    ['cc-later', '2024-07-01'],
  ] as const) {
    const m = await pool.query<{ id: string }>(
      `INSERT INTO matches (external_id, data_source, format, competition, season, venue, city, match_date,
                            team_a, team_b, gender, team_type, source_dataset)
       VALUES ($1, 'cricsheet', 't20', 'Fixture League', '2024', 'Fixture Ground', 'Fixtureville', $2,
               'Fixture XI', 'Sample XI', 'male', 'club', 'ipl')
       RETURNING id`,
      [ext, date],
    );
    const matchId = m.rows[0]!.id;
    matchIds.set(ext, matchId);
    const d = match.deliveries;
    const wicketKey = new Map(match.wickets.map((w) => [`${w.innings}:${w.overNumber}:${w.ballNumber}`, w]));
    await pool.query(
      `INSERT INTO deliveries (match_id, innings, over_number, ball_number, batting_team, bowling_team, batter_id,
                               bowler_id, non_striker_id, batter_runs, extra_runs, is_wicket, wicket_kind, dismissed_player_id)
       SELECT $1, * FROM unnest($2::int[], $3::int[], $4::int[], $5::text[], $6::text[], $7::uuid[], $8::uuid[],
                                 $9::uuid[], $10::int[], $11::int[], $12::bool[], $13::text[], $14::uuid[])`,
      [
        matchId,
        d.map((x) => x.innings), d.map((x) => x.overNumber), d.map((x) => x.ballNumber),
        d.map((x) => x.battingTeam), d.map((x) => x.bowlingTeam), d.map((x) => x.batterId),
        d.map((x) => x.bowlerId), d.map((x) => x.nonStrikerId), d.map((x) => x.batterRuns), d.map(() => 0),
        d.map((x) => wicketKey.has(`${x.innings}:${x.overNumber}:${x.ballNumber}`)),
        d.map((x) => wicketKey.get(`${x.innings}:${x.overNumber}:${x.ballNumber}`)?.kind ?? null),
        d.map((x) => wicketKey.get(`${x.innings}:${x.overNumber}:${x.ballNumber}`)?.playerOutId ?? null),
      ],
    );
    for (const w of match.wickets) {
      await pool.query(
        `INSERT INTO delivery_wickets (match_id, innings, over_number, ball_number, wicket_number, player_out_id, kind)
         VALUES ($1, $2, $3, $4, 1, $5, $6)`,
        [matchId, w.innings, w.overNumber, w.ballNumber, w.playerOutId, w.kind],
      );
    }
    for (const s of match.squads) {
      await pool.query(
        `INSERT INTO match_players (match_id, player_id, team, source_name) VALUES ($1, $2, $3, $4)`,
        [matchId, s.playerId, s.team, s.name],
      );
    }
  }
  return { ids, matchIds };
}
