import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
// Must be imported before application modules: it points DATABASE_URL at the test database.
import { TEST_URL, resetTestDatabase, skipReason as skip } from './support/test-database.js';

const { createPool, closePool } = await import('../src/db/pool.js');
const { migrateUp } = await import('../src/db/migrator.js');
const { createApp } = await import('../src/app.js');

// Clearly synthetic rows (fictional players, 'manual' source). Real Cricsheet
// statistics are verified by the Python pipeline's own tests.
let pool: pg.Pool;
let server: Server;
let baseUrl: string;
const ids: Record<string, string> = {};

async function seed(): Promise<void> {
  const players: Array<[string, string, string | null]> = [
    ['alpha', 'Fixture Alpha', 'Fixtureland'],
    ['bravo', 'Fixture Bravo', 'Fixtureland'],
    ['charlie', 'Fixture Charlie', null],
    ['delta', 'Percent_Delta', null],
  ];
  for (const [key, name, country] of players) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO players (external_id, name, country) VALUES ($1, $2, $3) RETURNING id`,
      [`fixture-${key}`, name, country],
    );
    ids[key] = r.rows[0]!.id;
  }
  for (const [ext, date, teamA, teamB, gender] of [
    ['m1', '2024-01-10', 'Fixture XI', 'Sample XI', 'male'],
    ['m2', '2024-03-05', 'Sample XI', 'Other XI', 'male'],
    ['m3', '2023-07-01', 'Fixture XI', 'Other XI', 'female'],
  ] as const) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO matches (external_id, data_source, format, competition, season, match_date, team_a, team_b,
                            gender, team_type, source_dataset)
       VALUES ($1, 'manual', 't20', 'Fixture League', '2024', $2, $3, $4, $5, 'club', 'fixture') RETURNING id`,
      [ext, date, teamA, teamB, gender],
    );
    ids[ext] = r.rows[0]!.id;
  }
  await pool.query(`INSERT INTO match_players (match_id, player_id, team, source_name) VALUES ($1, $2, 'Fixture XI', 'Fixture Alpha')`, [
    ids.m1,
    ids.alpha,
  ]);
  for (const [player, team] of [['charlie', 'Fixture XI'], ['delta', 'Fixture XI'], ['bravo', 'Sample XI']] as const) {
    await pool.query(`INSERT INTO match_players (match_id, player_id, team, source_name) VALUES ($1, $2, $3, $4)`, [
      ids.m1,
      ids[player],
      team,
      `Source ${player}`,
    ]);
  }
  // Four synthetic deliveries in m1: a four, a wide, a bowled wicket, a leg-bye.
  const deliveries: Array<[number, string, number, number, number, number, string | null, boolean]> = [
    // ball, batter, batter_runs, extra_runs, wides, legbyes, wicket_kind, is_wicket
    [1, 'alpha', 4, 0, 0, 0, null, false],
    [2, 'alpha', 0, 1, 1, 0, null, false],
    [3, 'alpha', 0, 0, 0, 0, 'bowled', true],
    [4, 'charlie', 0, 1, 0, 1, null, false],
  ];
  for (const [ball, batter, runs, extras, wides, legbyes, kind, isWicket] of deliveries) {
    await pool.query(
      `INSERT INTO deliveries (match_id, innings, over_number, ball_number, batting_team, bowling_team, batter_id,
          bowler_id, non_striker_id, batter_runs, extra_runs, extras_type, wides, legbyes, is_wicket, wicket_kind,
          dismissed_player_id)
       VALUES ($1, 1, 0, $2, 'Fixture XI', 'Sample XI', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        ids.m1, ball, ids[batter], ids.bravo, batter === 'alpha' ? ids.charlie : ids.alpha, runs, extras,
        wides ? 'wides' : legbyes ? 'legbyes' : null, wides, legbyes, isWicket, kind, isWicket ? ids[batter] : null,
      ],
    );
  }
  await pool.query(
    `INSERT INTO delivery_wickets (match_id, innings, over_number, ball_number, wicket_number, player_out_id, kind)
     VALUES ($1, 1, 0, 3, 1, $2, 'bowled')`,
    [ids.m1, ids.alpha],
  );
  // alpha: a batter with no dismissals (average undefined), bravo: a bowler.
  await pool.query(
    `INSERT INTO player_statistics (player_id, format, matches, innings, runs, balls_faced, dismissals, fours, sixes,
        strike_rate, batting_average, boundary_percentage, recent_form, first_match_date, last_match_date)
     VALUES ($1, 't20', 3, 2, 52, 49, 0, 5, 1, 106.12, NULL, 12.24, '{"last_5": {"matches": 3}}', '2023-07-01', '2024-03-05')`,
    [ids.alpha],
  );
  await pool.query(
    `INSERT INTO player_statistics (player_id, format, matches, wickets, balls_bowled, runs_conceded, economy,
        bowling_average, bowling_strike_rate, bowling_innings, death_balls_bowled, death_runs_conceded, death_wickets,
        death_economy)
     VALUES ($1, 't20', 2, 3, 24, 12, 3.00, 4.00, 8.00, 1, 12, 7, 2, 3.50)`,
    [ids.bravo],
  );
  await pool.query(
    `INSERT INTO player_matchups (batter_id, bowler_id, format, deliveries, balls_faced, legal_balls, runs,
        runs_conceded, dismissals, dot_balls, fours, sixes, strike_rate, economy)
     VALUES ($1, $2, 't20', 13, 11, 11, 17, 19, 0, 3, 2, 0, 154.55, 10.36),
            ($1, $3, 't20', 7, 7, 7, 1, 1, 1, 6, 0, 0, 14.29, 0.86)`,
    [ids.alpha, ids.bravo, ids.charlie],
  );
}

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: await res.json() };
}

describe('read-only data APIs', { skip }, () => {
  before(async () => {
    pool = createPool(TEST_URL!);
    await resetTestDatabase(pool);
    await migrateUp(pool);
    await seed();
    server = createApp().listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server?.close();
    await pool?.end();
    await closePool();
  });

  it('lists players with pagination and default name order', async () => {
    const { status, body } = await get('/api/players?pageSize=2');
    assert.equal(status, 200);
    assert.deepEqual(body.pagination, { page: 1, pageSize: 2, total: 4, totalPages: 2 });
    assert.deepEqual(body.data.map((p: { name: string }) => p.name), ['Fixture Alpha', 'Fixture Bravo']);
    assert.deepEqual(Object.keys(body.data[0]).sort(), [
      'country', 'cricsheetId', 'firstMatchDate', 'id', 'lastMatchDate', 'matches', 'name', 'runs', 'wickets',
    ]);
  });

  it('sorts by a whitelisted statistic with NULLs last', async () => {
    const { body } = await get('/api/players?sort=wickets');
    assert.equal(body.data[0].name, 'Fixture Bravo');
    assert.equal(body.data[0].wickets, 3);
    assert.equal(body.data.at(-1).wickets, null);
  });

  it('searches names literally (LIKE wildcards escaped) and filters by country', async () => {
    assert.equal((await get('/api/players?search=t_D')).body.pagination.total, 1);
    assert.equal((await get('/api/players?search=%25%25')).body.pagination.total, 0);
    assert.equal((await get('/api/players?country=fixtureland')).body.pagination.total, 2);
  });

  it('rejects invalid and unknown query parameters with a 400 envelope', async () => {
    for (const query of ['pageSize=500', 'page=0', 'sort=password', 'order=sideways', 'format=hundred', 'foo=1']) {
      const { status, body } = await get(`/api/players?${query}`);
      assert.equal(status, 400, query);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
    }
  });

  it('returns one player, 404 for an unknown id and 400 for a malformed id', async () => {
    const ok = await get(`/api/players/${ids.alpha}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.name, 'Fixture Alpha');
    const missing = await get('/api/players/00000000-0000-4000-8000-000000000000');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'PLAYER_NOT_FOUND');
    const bad = await get('/api/players/not-a-uuid');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  });

  it('returns statistics grouped by discipline, keeping undefined ratios as null', async () => {
    const { status, body } = await get(`/api/players/${ids.alpha}/statistics`);
    assert.equal(status, 200);
    assert.equal(body.data.player.name, 'Fixture Alpha');
    assert.equal(body.data.batting.runs, 52);
    assert.equal(body.data.batting.strikeRate, 106.12);
    assert.equal(body.data.batting.average, null);
    assert.equal(body.data.bowling.economy, null);
    assert.deepEqual(body.data.recentForm, { last_5: { matches: 3 } });

    const bowler = await get(`/api/players/${ids.bravo}/statistics`);
    assert.equal(bowler.body.data.deathOvers.wickets, 2);
    assert.equal(bowler.body.data.deathOvers.economy, 3.5);

    const none = await get(`/api/players/${ids.charlie}/statistics`);
    assert.equal(none.status, 404);
    assert.equal(none.body.error.code, 'STATISTICS_NOT_FOUND');
  });

  it('lists matchups from either side', async () => {
    const asBatter = await get(`/api/players/${ids.alpha}/matchups`);
    assert.equal(asBatter.status, 200);
    assert.equal(asBatter.body.pagination.total, 2);
    assert.equal(asBatter.body.data[0].bowler.name, 'Fixture Bravo');
    assert.equal(asBatter.body.data[0].strikeRate, 154.55);

    const asBowler = await get(`/api/players/${ids.bravo}/matchups?role=bowler`);
    assert.equal(asBowler.body.pagination.total, 1);
    assert.equal(asBowler.body.data[0].batter.name, 'Fixture Alpha');

    const filtered = await get(`/api/players/${ids.alpha}/matchups?minBalls=10&sort=runs`);
    assert.equal(filtered.body.pagination.total, 1);

    const opponent = await get(`/api/players/${ids.alpha}/matchups?opponentId=${ids.charlie}`);
    assert.equal(opponent.body.data[0].dismissals, 1);

    assert.equal((await get(`/api/players/${ids.alpha}/matchups?role=keeper`)).status, 400);
    assert.equal((await get('/api/players/00000000-0000-4000-8000-000000000000/matchups')).status, 404);
  });

  it('lists matches newest first with filters', async () => {
    const all = await get('/api/matches');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.data.map((m: { date: string }) => m.date), ['2024-03-05', '2024-01-10', '2023-07-01']);
    assert.deepEqual(all.body.data[0].source, { provider: 'manual', dataset: 'fixture', matchId: 'm2' });
    assert.equal('winner' in all.body.data[0], false);

    assert.equal((await get('/api/matches?team=fixture%20xi')).body.pagination.total, 2);
    assert.equal((await get('/api/matches?gender=female')).body.pagination.total, 1);
    assert.equal((await get('/api/matches?from=2024-01-01&to=2024-02-01')).body.pagination.total, 1);
    assert.equal((await get(`/api/matches?playerId=${ids.alpha}`)).body.pagination.total, 1);
    assert.equal((await get('/api/matches?sort=date&order=asc')).body.data[0].date, '2023-07-01');
  });

  it('validates match filters', async () => {
    for (const query of ['from=2024-13-01', 'from=2024-02-01&to=2024-01-01', 'gender=other', 'playerId=x', 'dataset=../x']) {
      const { status, body } = await get(`/api/matches?${query}`);
      assert.equal(status, 400, query);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
    }
  });

  it('returns platform overview counts from the data', async () => {
    const { status, body } = await get('/api/overview');
    assert.equal(status, 200);
    assert.equal(body.data.matches, 3);
    assert.equal(body.data.players, 4);
    assert.equal(body.data.deliveries, 4);
    assert.equal(body.data.matchups, 2);
    assert.equal(body.data.firstMatchDate, '2023-07-01');
    assert.equal(body.data.lastMatchDate, '2024-03-05');
    assert.equal((await get('/api/overview?x=1')).status, 400);
  });

  it('returns filter options that occur in the data', async () => {
    const { status, body } = await get('/api/matches/filters');
    assert.equal(status, 200);
    assert.deepEqual(body.data.formats, [{ value: 't20', matches: 3 }]);
    assert.deepEqual(body.data.competitions, [{ value: 'Fixture League', matches: 3 }]);
    assert.deepEqual(
      body.data.teams.map((t: { value: string }) => t.value),
      ['Fixture XI', 'Other XI', 'Sample XI'],
    );
    assert.deepEqual(body.data.dateRange, { from: '2023-07-01', to: '2024-03-05' });
  });

  it('searches matches across teams, competition and venue', async () => {
    assert.equal((await get('/api/matches?search=other')).body.pagination.total, 2);
    assert.equal((await get('/api/matches?search=league')).body.pagination.total, 3);
    assert.equal((await get('/api/matches?search=%25')).status, 400); // too short
  });

  it('returns a match scorecard derived from deliveries', async () => {
    const { status, body } = await get(`/api/matches/${ids.m1}`);
    assert.equal(status, 200);
    const { match, squads, innings, scorecards } = body.data;
    assert.equal(match.teamA, 'Fixture XI');
    assert.equal('winner' in match, false);
    assert.deepEqual(squads.map((s: { team: string; players: unknown[] }) => [s.team, s.players.length]), [
      ['Fixture XI', 3],
      ['Sample XI', 1],
    ]);
    const first = innings[0];
    assert.equal(first.runs, 6);
    assert.equal(first.wickets, 1);
    assert.equal(first.legalBalls, 3);
    assert.deepEqual(first.extras, { total: 2, wides: 1, noballs: 0, byes: 0, legbyes: 1, penalty: 0 });
    assert.equal(first.fours, 1);
    assert.deepEqual(first.phases[0], { phase: 'powerplay', overs: '1-6', runs: 6, wickets: 1, legalBalls: 3 });

    const card = scorecards[0];
    const alpha = card.batting.find((b: { player: { name: string } }) => b.player.name === 'Fixture Alpha');
    assert.equal(alpha.runs, 4);
    assert.equal(alpha.balls, 2); // the wide is not a ball faced
    assert.equal(alpha.strikeRate, 200);
    assert.deepEqual(alpha.dismissal, { kind: 'bowled', bowler: { id: ids.bravo, name: 'Fixture Bravo' } });
    const charlie = card.batting.find((b: { player: { name: string } }) => b.player.name === 'Fixture Charlie');
    assert.equal(charlie.dismissal, null);
    assert.deepEqual(card.didNotBat.map((p: { name: string }) => p.name), ['Percent_Delta']);
    const [bowler] = card.bowling;
    // Leg-bye not charged to the bowler: 4 + 1 wide = 5.
    assert.deepEqual(
      [bowler.player.name, bowler.legalBalls, bowler.runs, bowler.wickets, bowler.wides, bowler.maidens],
      ['Fixture Bravo', 3, 5, 1, 1, 0],
    );
    assert.equal(bowler.economy, 10);
  });

  it('returns 404 for an unknown match and 400 for a malformed id', async () => {
    const missing = await get('/api/matches/00000000-0000-4000-8000-000000000000');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'MATCH_NOT_FOUND');
    assert.equal((await get('/api/matches/not-a-uuid')).status, 400);
  });
});
