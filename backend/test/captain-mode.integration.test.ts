import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
// Must be imported before application modules: it points DATABASE_URL at the test database.
import { TEST_URL, resetTestDatabase, skipReason as skip } from './support/test-database.js';
import { seedCaptainModeMatches } from './support/captain-mode-seed.js';

const { createPool, closePool } = await import('../src/db/pool.js');
const { migrateUp } = await import('../src/db/migrator.js');
const { createApp } = await import('../src/app.js');
const { generateChallenge } = await import('../src/services/captain-mode/scenario-generator.js');
const { getBowlingCountsAsOf } = await import('../src/db/repositories/historical-statistics.repository.js');

/**
 * Captain Mode against PostgreSQL, on clearly synthetic matches between
 * "Fixture XI" and "Sample XI" (see support/t20-fixture.ts). The same match is
 * played four times:
 *   cc-prior     2024-05-01  before the scenario: the ONLY match statistics may use
 *   cc-scenario  2024-06-01  the challenge: innings 2, decision before the 17th over
 *   cc-sameday   2024-06-01  same day: excluded (no start times in the data)
 *   cc-later     2024-07-01  after: excluded
 * In innings 2, Fixture XI player 8 bowls overs 2, 7, 12 and 17 (24 balls, 24 runs).
 */

let pool: pg.Pool;
let server: Server;
let baseUrl: string;
const ids = new Map<string, string>(); // 'F8' → uuid
const matchIds = new Map<string, string>();
let challengeId: string;

const uuid = (key: string) => ids.get(key)!;

async function seed(): Promise<void> {
  const seeded = await seedCaptainModeMatches(pool);
  for (const [k, v] of seeded.ids) ids.set(k, v);
  for (const [k, v] of seeded.matchIds) matchIds.set(k, v);
}

interface Response {
  status: number;
  body: any;
  text: string;
}

async function request(
  method: string,
  path: string,
  options: { participant?: string | undefined; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.participant) headers['X-Participant-Id'] = options.participant;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text };
}

const submit = (participant: string | undefined, body: unknown, id = challengeId) =>
  request('POST', `/api/captain-mode/challenges/${id}/decisions`, { participant, body });

async function decisionCount(): Promise<number> {
  const r = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM captain_decisions');
  return r.rows[0]!.n;
}

describe('Captain Mode (PostgreSQL)', { skip }, () => {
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

  describe('as-of statistics', () => {
    it('use only matches played before the cut-off date', async () => {
      const at = async (date: string) => (await getBowlingCountsAsOf(pool, [uuid('F8')], date)).get(uuid('F8'))?.balls ?? 0;
      assert.equal(await at('2024-05-01'), 0, 'the prior match itself is not before 2024-05-01');
      assert.equal(await at('2024-06-01'), 24, 'only the prior match: same-day and later matches excluded');
      assert.equal(await at('2024-06-02'), 72, 'prior + scenario + same-day');
      assert.equal(await at('2024-07-02'), 96);
    });
  });

  describe('scenario generation', () => {
    it('rejects a decision point that fails validation and stores nothing', async () => {
      const outcome = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 5 });
      assert.equal(outcome.status, 'rejected');
      const outcomeMissing = await generateChallenge(pool, { externalId: 'not-a-match', innings: 2, over: 17 });
      assert.equal(outcomeMissing.status, 'rejected');
      const n = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM match_snapshots');
      assert.equal(n.rows[0]!.n, 0);
    });

    it('stores an immutable snapshot and, separately, the actual decision', async () => {
      const outcome = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 17 });
      assert.equal(outcome.status, 'created');
      challengeId = outcome.status === 'created' ? outcome.snapshotId : '';

      const snap = await pool.query(
        `SELECT innings, over_number, ball_number, score, wickets, target, required_runs, remaining_balls,
                statistics_as_of::text AS as_of, match_id FROM match_snapshots WHERE id = $1`,
        [challengeId],
      );
      assert.deepEqual(
        { ...snap.rows[0], match_id: undefined },
        { innings: 2, over_number: 16, ball_number: 1, score: 95, wickets: 1, target: 121, required_runs: 26,
          remaining_balls: 24, as_of: '2024-05-31', match_id: undefined },
      );
      assert.equal(snap.rows[0].match_id, matchIds.get('cc-scenario'));

      const actual = await pool.query(`SELECT actual_decision, actual_outcome, revealed_at FROM actual_decisions WHERE match_snapshot_id = $1`, [challengeId]);
      assert.equal(actual.rows[0].actual_decision.bowlerId, uuid('F8'));
      assert.equal(actual.rows[0].actual_outcome.runsConceded, 6);
      assert.equal(actual.rows[0].revealed_at, null);

      await assert.rejects(pool.query(`UPDATE match_snapshots SET score = 0 WHERE id = $1`, [challengeId]));
    });

    it('is idempotent', async () => {
      const again = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 17 });
      assert.deepEqual(again, { key: 'cricsheet:cc-scenario:2:17', status: 'exists', snapshotId: challengeId });
    });

    it('freezes candidate statistics as of the day before the match', async () => {
      const r = await pool.query<{ s: Record<string, any> }>(`SELECT player_statistics AS s FROM match_snapshots WHERE id = $1`, [challengeId]);
      const f8 = r.rows[0]!.s[uuid('F8')];
      assert.deepEqual(f8.bowling, {
        matches: 1, innings: 1, balls: 24, runsConceded: 24, wickets: 0,
        economy: 6, average: null, strikeRate: null, dotBallPercentage: 0,
      });
      assert.deepEqual(f8.deathOvers, { balls: 6, runsConceded: 6, wickets: 0, economy: 6, dotBallPercentage: 0 });
      assert.deepEqual(f8.recentForm.matches.map((m: { date: string }) => m.date), ['2024-05-01']);
      assert.equal(f8.lastMatchDate, '2024-05-01');
      const f10 = r.rows[0]!.s[uuid('F10')];
      assert.equal(f10.bowling.wickets, 1);
      assert.equal(f10.bowling.average, 23);
      assert.equal(f10.bowling.strikeRate, 24);
      // Both batters at the crease have as-of batting records from the prior match only.
      const batters = Object.values(r.rows[0]!.s).filter((v: any) => v.role === 'batter_at_crease') as any[];
      assert.equal(batters.length, 2);
      for (const b of batters) assert.equal(b.batting.innings, 1);
      const anyMatchup = Object.values(f8.vsBatters as Record<string, { ballsFaced: number }>);
      assert.ok(anyMatchup.every((m) => m.ballsFaced <= 24));
    });
  });

  describe('challenge APIs', () => {
    it('lists historical challenges without any outcome', async () => {
      const { status, body, text } = await request('GET', '/api/captain-mode/challenges');
      assert.equal(status, 200);
      assert.deepEqual(body.pagination, { page: 1, pageSize: 20, total: 1, totalPages: 1 });
      const [c] = body.data;
      assert.equal(c.id, challengeId);
      assert.equal(c.historical, true);
      assert.equal(c.submitted, false);
      assert.equal(c.candidateCount, 4);
      assert.equal(c.situation.requiredRuns, 26);
      assert.equal(c.situation.overToBowl, 17);
      assert.equal(c.situation.phase, 'death');
      assert.deepEqual(c.match, {
        competition: 'Fixture League', season: '2024', date: '2024-06-01', venue: 'Fixture Ground', city: 'Fixtureville',
        teamA: 'Fixture XI', teamB: 'Sample XI', gender: 'male', dataset: 'ipl',
      });
      assert.ok(!text.includes(matchIds.get('cc-scenario')!), 'no internal match id (it links to the full scorecard)');
      assert.ok(!/actual|outcome|status"\s*:\s*"completed/i.test(text));
    });

    it('returns the challenge detail with eligible bowlers only and no hindsight', async () => {
      const { status, body, text } = await request('GET', `/api/captain-mode/challenges/${challengeId}`);
      assert.equal(status, 200);
      const c = body.data;
      assert.deepEqual(c.candidates.map((x: { id: string }) => x.id), ['F8', 'F9', 'F10', 'F11'].map(uuid));
      assert.deepEqual(c.unavailable.map((x: { id: string; reason: string }) => [x.id, x.reason]), [[uuid('F7'), 'quota_complete']]);
      assert.equal(c.candidates[0].thisInnings.overs, 3);
      assert.equal(c.candidates[0].statistics.bowling.balls, 24);
      assert.equal(c.statisticsAsOf, '2024-05-31');
      assert.equal(c.overs.length, 16);
      assert.equal(c.yourDecision, null);
      assert.equal(c.firstInnings.runs, 120);
      // Nothing from the 17th over onwards: no over-17 summary, no result, no actual decision.
      assert.ok(!c.overs.some((o: { over: number }) => o.over >= 17));
      assert.ok(!/actual|revealed|"result"/i.test(text));
    });

    it('validates ids and reports unknown challenges', async () => {
      assert.equal((await request('GET', '/api/captain-mode/challenges/not-a-uuid')).status, 400);
      const missing = await request('GET', `/api/captain-mode/challenges/${randomUUID()}`);
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'CHALLENGE_NOT_FOUND');
      assert.equal((await request('GET', '/api/captain-mode/challenges?page=0')).status, 400);
      assert.equal((await request('GET', '/api/captain-mode/challenges?foo=1')).status, 400);
      assert.equal((await request('GET', '/api/captain-mode/challenges', { participant: 'nope' })).status, 400);
    });
  });

  describe('decision submission', () => {
    const p1 = randomUUID();
    const reasoning = 'Player 9 has three overs left and has gone at a run a ball; keep Player 8 for the 19th.';
    let decisionId: string;

    it('rejects requests without a participant, an empty explanation or extra fields', async () => {
      const noParticipant = await submit(undefined, { bowlerId: uuid('F9'), reasoning });
      assert.equal(noParticipant.status, 400);
      assert.equal(noParticipant.body.error.code, 'PARTICIPANT_REQUIRED');
      for (const body of [
        { bowlerId: uuid('F9'), reasoning: '   ' },
        { bowlerId: uuid('F9'), reasoning: '' },
        { bowlerId: uuid('F9') },
        { bowlerId: uuid('F9'), reasoning, extra: true },
        { bowlerId: 'F9', reasoning },
        { bowlerId: uuid('F9'), reasoning: 'x'.repeat(4001) },
      ]) {
        const r = await submit(p1, body);
        assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
        assert.equal(r.body.error.code, 'VALIDATION_ERROR');
      }
      assert.equal(await decisionCount(), 0);
    });

    it('rejects a bowler who is not an eligible option', async () => {
      for (const bowlerId of [uuid('F7') /* quota complete */, uuid('F1') /* never bowls */, uuid('S5') /* batting side */, randomUUID()]) {
        const r = await submit(p1, { bowlerId, reasoning });
        assert.equal(r.status, 400);
        assert.equal(r.body.error.code, 'INVALID_CANDIDATE');
      }
      assert.equal((await submit(p1, { bowlerId: uuid('F9'), reasoning }, randomUUID())).status, 404);
      assert.equal(await decisionCount(), 0, 'nothing stored by rejected submissions');
    });

    it('stores and locks a valid decision atomically, without revealing anything', async () => {
      const r = await submit(p1, { bowlerId: uuid('F9'), reasoning: `  ${reasoning}  ` });
      assert.equal(r.status, 201);
      const d = r.body.data;
      decisionId = d.id;
      assert.equal(d.challengeId, challengeId);
      assert.equal(d.status, 'locked');
      assert.deepEqual(d.bowler, { id: uuid('F9'), name: 'Fixture XI Player 9' });
      assert.equal(d.reasoning, reasoning, 'stored trimmed');
      assert.ok(d.lockedAt);
      assert.ok(!/actual|evaluation|score/i.test(r.text));

      const row = await pool.query(
        `SELECT d.locked_at, d.participant_id, d.user_id, d.selected_option, r.reasoning_text
           FROM captain_decisions d JOIN decision_reasons r ON r.captain_decision_id = d.id WHERE d.id = $1`,
        [decisionId],
      );
      assert.ok(row.rows[0].locked_at);
      assert.equal(row.rows[0].participant_id, p1);
      assert.equal(row.rows[0].user_id, null);
      assert.deepEqual(row.rows[0].selected_option, { bowlerId: uuid('F9'), bowlerName: 'Fixture XI Player 9' });
      // The reveal stays untouched.
      const actual = await pool.query(`SELECT revealed_at FROM actual_decisions WHERE match_snapshot_id = $1`, [challengeId]);
      assert.equal(actual.rows[0].revealed_at, null);
    });

    it('prevents edits after locking', async () => {
      await assert.rejects(
        pool.query(`UPDATE captain_decisions SET selected_option = '{"bowlerId":"x"}' WHERE id = $1`, [decisionId]),
        /locked/,
      );
      await assert.rejects(
        pool.query(`UPDATE decision_reasons SET reasoning_text = 'changed' WHERE captain_decision_id = $1`, [decisionId]),
        /locked/,
      );
    });

    it('rejects a second submission for the same challenge', async () => {
      const r = await submit(p1, { bowlerId: uuid('F10'), reasoning: 'Changing my mind.' });
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'DECISION_ALREADY_SUBMITTED');
      assert.equal(await decisionCount(), 1);
    });

    it('lets exactly one of several concurrent submissions win', async () => {
      const p2 = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => submit(p2, { bowlerId: uuid(i % 2 ? 'F10' : 'F11'), reasoning: `Attempt ${i}` })),
      );
      assert.deepEqual(results.map((r) => r.status).toSorted(), [201, 409, 409, 409, 409, 409]);
      const stored = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM captain_decisions WHERE participant_id = $1 AND locked_at IS NOT NULL`,
        [p2],
      );
      assert.equal(stored.rows[0]!.n, 1);
      const reasons = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM decision_reasons r JOIN captain_decisions d ON d.id = r.captain_decision_id WHERE d.participant_id = $1`,
        [p2],
      );
      assert.equal(reasons.rows[0]!.n, 1, 'no orphaned reasons from the losing transactions');
    });

    it('shows the locked decision to its participant only', async () => {
      const mine = await request('GET', `/api/captain-mode/challenges/${challengeId}`, { participant: p1 });
      assert.equal(mine.body.data.yourDecision.id, decisionId);
      assert.equal(mine.body.data.yourDecision.status, 'locked');
      const someoneElse = await request('GET', `/api/captain-mode/challenges/${challengeId}`, { participant: randomUUID() });
      assert.equal(someoneElse.body.data.yourDecision, null);

      const list = await request('GET', '/api/captain-mode/challenges', { participant: p1 });
      assert.equal(list.body.data[0].submitted, true);

      const own = await request('GET', `/api/captain-mode/decisions/${decisionId}`, { participant: p1 });
      assert.equal(own.status, 200);
      assert.equal(own.body.data.bowler.id, uuid('F9'));
      assert.equal(own.body.data.challenge.id, challengeId);
      assert.ok(!/actual|revealed/i.test(own.text));
      assert.equal((await request('GET', `/api/captain-mode/decisions/${decisionId}`, { participant: randomUUID() })).status, 404);
      assert.equal((await request('GET', `/api/captain-mode/decisions/${decisionId}`)).status, 400);
      assert.equal((await request('GET', `/api/captain-mode/decisions/${randomUUID()}`, { participant: p1 })).status, 404);
    });
  });

  describe('no-hindsight boundary', () => {
    it('keeps actual decisions, deliveries and overall statistics out of the challenge code path', async () => {
      const files = [
        '../src/db/repositories/captain-challenges.repository.ts',
        '../src/services/captain-mode/challenges.service.ts',
        '../src/routes/captain-mode.routes.ts',
      ];
      for (const file of files) {
        const source = await readFile(new URL(file, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /\b(FROM|JOIN)\s+(actual_decisions|deliveries|delivery_wickets|player_statistics|player_matchups)\b/i, file);
        assert.doesNotMatch(source, /actual-decisions\.repository|historical-statistics\.repository|scenario-generator/, file);
      }
    });
  });
});
