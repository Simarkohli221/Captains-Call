import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
// Must be imported before application modules: it points DATABASE_URL at the test database.
import { TEST_URL, resetTestDatabase, skipReason as skip } from './support/test-database.js';
import { seedCaptainModeMatches } from './support/captain-mode-seed.js';
import { MockEvaluator } from './support/ai-coach-fixtures.js';

const { createPool, closePool } = await import('../src/db/pool.js');
const { migrateUp } = await import('../src/db/migrator.js');
const { createApp } = await import('../src/app.js');
const { generateChallenge } = await import('../src/services/captain-mode/scenario-generator.js');
const { createMatchSnapshot } = await import('../src/db/repositories/match-snapshots.repository.js');
const { insertLockedDecision } = await import('../src/db/repositories/captain-decisions.repository.js');
const { setReasoningEvaluatorForTesting } = await import('../src/services/ai-coach/evaluator-registry.js');
const { RUBRIC_VERSION } = await import('../src/services/ai-coach/rubric.js');

/**
 * Cricket IQ against PostgreSQL. Evaluations are inserted directly (stored
 * rows are all Cricket IQ ever reads), so no model is involved. A mock
 * evaluator is installed to prove it is never called.
 */

let pool: pg.Pool;
let server: Server;
let baseUrl: string;
let ids: Map<string, string>;
let matchIds: Map<string, string>;
let realChallenge: string; // generated, with an actual captain decision
let actualBowlerId: string;
const snapshots: string[] = []; // extra synthetic challenges (no actual decision)
const model = new MockEvaluator();

async function get(path: string, participant?: string) {
  const res = await fetch(`${baseUrl}${path}`, participant ? { headers: { 'X-Participant-Id': participant } } : {});
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
}
const summary = async (p: string) => (await get('/api/cricket-iq/summary', p)).body.data;
const history = async (p: string, query = '') => (await get(`/api/cricket-iq/decisions${query}`, p)).body;

/** Locks a decision for `participant` on `snapshotId`. */
async function decide(participant: string, snapshotId: string, reasoning = 'Has overs left.', bowlerId: string = randomUUID()) {
  const client = await pool.connect();
  try {
    const { decision } = await insertLockedDecision(client, {
      matchSnapshotId: snapshotId,
      userId: null,
      participantId: participant,
      decisionType: 'bowler_selection',
      selectedOption: { bowlerId, bowlerName: 'Some Bowler' },
      reasoningText: reasoning,
    });
    return decision.id as string;
  } finally {
    client.release();
  }
}

/** Stores an evaluation whose four dimension scores sum to `total`. */
async function evaluate(decisionId: string, total: number, options: { at?: string; rubric?: string; dims?: [number, number, number, number] } = {}) {
  const dims = options.dims ?? split(total);
  await pool.query(
    `INSERT INTO ai_evaluations (captain_decision_id, statistical_reasoning_score, tactical_understanding_score,
       risk_assessment_score, justification_score, total_score, feedback, evaluation_rubric_version, model, evaluated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'Fixture feedback.', $7, 'fixture-model', $8)`,
    [decisionId, ...dims, total, options.rubric ?? RUBRIC_VERSION, options.at ?? new Date().toISOString()],
  );
}
const split = (total: number): [number, number, number, number] => {
  const base = Math.floor(total / 4);
  const rest = total - base * 4;
  return [base + (rest > 0 ? 1 : 0), base + (rest > 1 ? 1 : 0), base + (rest > 2 ? 1 : 0), base];
};

/** Decides and evaluates one challenge per score, in order, at increasing times. */
async function participantWith(scores: number[], reasoning = 'Has overs left.') {
  const p = randomUUID();
  for (const [i, score] of scores.entries()) {
    const id = await decide(p, snapshots[i]!, reasoning);
    await evaluate(id, score, { at: new Date(Date.UTC(2026, 0, 1, 12, i)).toISOString() });
  }
  return p;
}

async function tableChecksums() {
  const r = await pool.query<{ t: string; md5: string }>(
    `SELECT 'decisions' t, md5(coalesce(string_agg(x::text, '|' ORDER BY x.id), '')) md5 FROM captain_decisions x
     UNION ALL SELECT 'reasons', md5(coalesce(string_agg(x::text, '|' ORDER BY x.id), '')) FROM decision_reasons x
     UNION ALL SELECT 'evaluations', md5(coalesce(string_agg(x::text, '|' ORDER BY x.id), '')) FROM ai_evaluations x
     UNION ALL SELECT 'snapshots', md5(coalesce(string_agg(x::text, '|' ORDER BY x.id), '')) FROM match_snapshots x
     UNION ALL SELECT 'actuals', md5(coalesce(string_agg(x::text, '|' ORDER BY x.id), '')) FROM actual_decisions x`,
  );
  return Object.fromEntries(r.rows.map((row) => [row.t, row.md5]));
}

describe('Cricket IQ (PostgreSQL)', { skip }, () => {
  before(async () => {
    pool = createPool(TEST_URL!);
    await resetTestDatabase(pool);
    await migrateUp(pool);
    ({ ids, matchIds } = await seedCaptainModeMatches(pool));
    const outcome = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 17 });
    assert.equal(outcome.status, 'created');
    realChallenge = outcome.status === 'created' ? outcome.snapshotId : '';
    actualBowlerId = (await pool.query('SELECT actual_decision->>\'bowlerId\' AS id FROM actual_decisions')).rows[0].id;
    // Nine further bowler-selection challenges on the same match (different overs).
    for (let over = 3; over <= 11; over++) {
      const s = await createMatchSnapshot(pool, {
        matchId: matchIds.get('cc-scenario')!,
        innings: 1,
        overNumber: over,
        ballNumber: 1,
        battingTeam: 'Fixture XI',
        bowlingTeam: 'Sample XI',
        score: over * 8,
        wickets: 1,
        target: null,
        requiredRuns: null,
        remainingBalls: (20 - over) * 6,
        availablePlayers: { decisionType: 'bowler_selection' },
        playerStatistics: {},
        statisticsAsOf: '2024-05-31',
        dataSource: 'cricsheet',
      });
      snapshots.push(s.id);
    }
    setReasoningEvaluatorForTesting(model);
    server = createApp().listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => assert.equal(model.calls, 0, 'Cricket IQ never calls the AI model'));

  after(async () => {
    setReasoningEvaluatorForTesting(undefined);
    server?.close();
    await pool?.end();
    await closePool();
  });

  describe('access', () => {
    it('every endpoint requires a valid participant header', async () => {
      for (const path of ['/api/cricket-iq/summary', '/api/cricket-iq/decisions', '/api/cricket-iq/comparisons']) {
        const none = await get(path);
        assert.equal(none.status, 400, path);
        assert.equal(none.body.error.code, 'PARTICIPANT_REQUIRED');
        assert.equal((await get(path, 'not-a-uuid')).status, 400, path);
        const ok = await get(path, randomUUID());
        assert.equal(ok.status, 200, path);
        assert.match(ok.headers.get('cache-control') ?? '', /no-store/);
      }
      assert.equal((await get('/api/cricket-iq/summary?participant=x', randomUUID())).status, 400, 'no other inputs accepted');
    });

    it('isolates participants: nobody sees or is affected by anyone else', async () => {
      const a = await participantWith([90, 90, 90]);
      const aBefore = await summary(a);
      const b = await participantWith([10, 20, 30, 40, 50]);
      assert.deepEqual(await summary(a), aBefore, 'B’s decisions do not change A’s profile');
      assert.equal(aBefore.counts.evaluated, 3);
      assert.equal((await summary(b)).counts.evaluated, 5);
      const aRows = (await history(a)).data;
      const bIds = new Set((await history(b)).data.map((r: { decisionId: string }) => r.decisionId));
      assert.equal(aRows.length, 3);
      assert.ok(aRows.every((r: { decisionId: string }) => !bIds.has(r.decisionId)));
      const owners = await pool.query('SELECT DISTINCT participant_id FROM captain_decisions WHERE id = ANY($1::uuid[])', [
        aRows.map((r: { decisionId: string }) => r.decisionId),
      ]);
      assert.deepEqual(owners.rows.map((r) => r.participant_id), [a]);
      const json = JSON.stringify(await summary(a));
      assert.ok(!json.includes(b), 'no other participant ids');
    });
  });

  describe('states', () => {
    it('empty: a new participant', async () => {
      const s = await summary(randomUUID());
      assert.deepEqual(s.counts, { attempted: 0, evaluated: 0, awaitingEvaluation: 0, otherRubricEvaluations: 0, availableChallenges: 10 });
      assert.equal(s.cricketIq.status, 'no_evaluations');
      assert.equal(s.cricketIq.score, null);
      assert.equal(s.averageReasoningScore, null);
      assert.deepEqual(s.progression, []);
      assert.equal(s.areas.status, 'no_evaluations');
      assert.ok(s.dimensions.every((d: { average: number | null }) => d.average === null));
      assert.equal(s.methodology.theoreticalMaximum, 92, '10 challenges in this fixture: (10×100 + 2×50) ÷ 12 = 91.7');
    });

    it('pending decisions are counted separately and never affect the IQ', async () => {
      const p = randomUUID();
      await decide(p, snapshots[0]!);
      await decide(p, snapshots[1]!);
      let s = await summary(p);
      assert.deepEqual([s.counts.attempted, s.counts.evaluated, s.counts.awaitingEvaluation], [2, 0, 2]);
      assert.equal(s.cricketIq.status, 'no_evaluations');

      const q = await participantWith([80, 85, 90]);
      const before = await summary(q);
      await decide(q, snapshots[5]!);
      s = await summary(q);
      assert.deepEqual([s.counts.attempted, s.counts.evaluated, s.counts.awaitingEvaluation], [4, 3, 1]);
      assert.deepEqual(s.cricketIq, before.cricketIq);
      assert.deepEqual(s.progression, before.progression);
    });

    it('insufficient → provisional → medium → high as evaluations accumulate', async () => {
      const p = randomUUID();
      const scores = [80, 85, 90, 70, 75, 95, 60, 88];
      const seen: Array<[string, number | null]> = [];
      for (const [i, score] of scores.entries()) {
        const id = await decide(p, snapshots[i]!);
        await evaluate(id, score, { at: new Date(Date.UTC(2026, 1, 1, 9, i)).toISOString() });
        const s = await summary(p);
        seen.push([s.cricketIq.status, s.cricketIq.score]);
      }
      assert.deepEqual(seen.map(([status]) => status), [
        'insufficient', 'insufficient', 'provisional', 'provisional', 'medium', 'medium', 'medium', 'high',
      ]);
      assert.equal(seen[1]![1], null, 'no IQ below three');
      assert.equal(seen[2]![1], 70, '80, 85, 90 → 70 (worked example)');
      const s = await summary(p);
      assert.equal(s.averageReasoningScore, 80.38);
      assert.equal(s.cricketIq.components.mean, 80.38);
      assert.equal(s.areas.status === 'balanced' || s.areas.status === 'varied', true);
    });
  });

  describe('rubric versions', () => {
    it('aggregates only the current rubric version and lists others separately', async () => {
      const p = await participantWith([80, 85, 90]);
      const before = await summary(p);
      const old = await decide(p, snapshots[3]!);
      await evaluate(old, 10, { rubric: 'bowler-selection-v0' });
      const s = await summary(p);
      assert.deepEqual(s.cricketIq, before.cricketIq, 'old-rubric score of 10 is not mixed in');
      assert.equal(s.counts.evaluated, 3);
      assert.equal(s.counts.otherRubricEvaluations, 1);
      assert.equal(s.counts.awaitingEvaluation, 0);
      assert.equal(s.methodology.rubricVersion, RUBRIC_VERSION);
      const row = (await history(p)).data.find((r: { decisionId: string }) => r.decisionId === old);
      assert.equal(row.status, 'other_rubric');
      assert.equal(row.evaluation.countsTowardIq, false);
    });
  });

  describe('progression', () => {
    it('recomputes the IQ after each evaluation, in evaluation order', async () => {
      const p = await participantWith([90, 90, 90, 40]);
      const s = await summary(p);
      assert.deepEqual(s.progression.map((x: { score: number }) => x.score), [90, 90, 90, 40]);
      assert.deepEqual(s.progression.map((x: { cricketIq: number | null }) => x.cricketIq), [null, null, 74, 62]);
      assert.deepEqual(s.progression.map((x: { index: number }) => x.index), [1, 2, 3, 4]);
      assert.equal(s.progression.at(-1).cricketIq, s.cricketIq.score, 'the last point is the headline IQ');
      assert.ok(s.progression[3].cricketIq < s.progression[2].cricketIq, 'IQ can go down');
    });

    it('breaks tied evaluation timestamps deterministically (by evaluation id)', async () => {
      const p = randomUUID();
      const at = '2026-03-01T10:00:00.000Z';
      for (const [i, score] of [55, 95, 75].entries()) await evaluate(await decide(p, snapshots[i]!), score, { at });
      const first = await summary(p);
      const order = await pool.query(
        `SELECT e.total_score FROM ai_evaluations e JOIN captain_decisions d ON d.id = e.captain_decision_id
          WHERE d.participant_id = $1 ORDER BY e.evaluated_at, e.id`,
        [p],
      );
      assert.deepEqual(first.progression.map((x: { score: number }) => x.score), order.rows.map((r) => r.total_score));
      for (let i = 0; i < 3; i++) assert.deepEqual(await summary(p), first, 'stable across requests');
    });
  });

  describe('history', () => {
    it('lists locked decisions newest first, with evaluation details, paginated', async () => {
      const p = await participantWith([61, 62, 63]);
      await decide(p, snapshots[3]!); // awaiting
      const page1 = await history(p, '?page=1&pageSize=2');
      assert.equal(page1.pagination.total, 4);
      assert.equal(page1.pagination.totalPages, 2);
      assert.equal(page1.data[0].status, 'awaiting_evaluation');
      assert.equal(page1.data[0].evaluation, null);
      assert.equal(page1.data[1].evaluation.totalScore, 63);
      assert.equal(page1.data[1].evaluation.countsTowardIq, true);
      assert.deepEqual(Object.keys(page1.data[1].evaluation.scores).sort(), ['decisionJustification', 'riskAssessment', 'statisticalReasoning', 'tacticalUnderstanding']);
      assert.equal(page1.data[1].situation.overToBowl, 6, 'third synthetic challenge: before over 6');
      const page2 = await history(p, '?page=2&pageSize=2');
      assert.deepEqual(page2.data.map((r: { evaluation: { totalScore: number } }) => r.evaluation.totalScore), [62, 61]);
    });
  });

  describe('no hindsight, no outcome-based scoring', () => {
    it('ignores reasoning length: identical scores give an identical IQ', async () => {
      const short = await participantWith([70, 80, 90], 'Death specialist.');
      const long = await participantWith([70, 80, 90], 'A very long and polished explanation. '.repeat(80));
      assert.deepEqual((await summary(short)).cricketIq, (await summary(long)).cricketIq);
    });

    it('does not reward matching the captain, and ignores actual decisions and outcomes', async () => {
      const matcher = randomUUID();
      const differ = randomUUID();
      for (const [p, bowler] of [[matcher, actualBowlerId], [differ, ids.get('F9')!]] as const) {
        await evaluate(await decide(p, realChallenge, 'Same reasoning.', bowler), 70, { at: '2026-04-01T10:00:00Z' });
        await evaluate(await decide(p, snapshots[0]!), 80, { at: '2026-04-01T10:01:00Z' });
        await evaluate(await decide(p, snapshots[1]!), 90, { at: '2026-04-01T10:02:00Z' });
      }
      const m = await summary(matcher);
      assert.deepEqual(m.cricketIq, (await summary(differ)).cricketIq, 'matching the captain earns nothing');

      const outcome = await pool.query('SELECT actual_decision, actual_outcome FROM actual_decisions WHERE match_snapshot_id = $1', [realChallenge]);
      await pool.query(
        `UPDATE actual_decisions SET actual_decision = '{"bowlerId":"x","bowlerName":"TAMPERED"}', actual_outcome = '{"runsConceded":99}' WHERE match_snapshot_id = $1`,
        [realChallenge],
      );
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM delivery_wickets WHERE match_id = $1', [matchIds.get('cc-scenario')]);
        await client.query('DELETE FROM deliveries WHERE match_id = $1', [matchIds.get('cc-scenario')]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      assert.deepEqual(await summary(matcher), m, 'outcomes, actual decisions and deliveries play no part');
      await pool.query('UPDATE actual_decisions SET actual_decision = $2, actual_outcome = $3 WHERE match_snapshot_id = $1', [
        realChallenge, outcome.rows[0].actual_decision, outcome.rows[0].actual_outcome,
      ]);
    });

    it('summary and history never contain captain choices or outcomes', async () => {
      const p = await participantWith([50, 60, 70]);
      for (const body of [await summary(p), (await history(p)).data]) {
        const json = JSON.stringify(body);
        assert.doesNotMatch(json, /actual|outcome|captain|revealed/i);
      }
    });
  });

  describe('captain comparison history', () => {
    it('shows the captain only for the participant’s own evaluated decisions, never outcomes', async () => {
      await pool.query('UPDATE actual_decisions SET revealed_at = NULL');
      const p = randomUUID();
      const pending = randomUUID();
      await decide(pending, realChallenge, 'Pending.', ids.get('F9'));
      assert.deepEqual((await get('/api/cricket-iq/comparisons', pending)).body.data, [], 'unevaluated: nothing revealed');
      assert.equal((await pool.query('SELECT revealed_at FROM actual_decisions')).rows[0].revealed_at, null);

      await evaluate(await decide(p, realChallenge, 'Matches.', actualBowlerId), 72);
      await evaluate(await decide(p, snapshots[0]!), 60); // no actual decision recorded for synthetic challenges
      const rows = (await get('/api/cricket-iq/comparisons', p)).body.data;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].captain.id, actualBowlerId);
      assert.equal(rows[0].sameChoice, true);
      assert.equal(rows[0].reasoningScore, 72);
      assert.doesNotMatch(JSON.stringify(rows), /outcome|runsConceded|deliveries|source/i);
      assert.ok((await pool.query('SELECT revealed_at FROM actual_decisions')).rows[0].revealed_at instanceof Date);
      assert.deepEqual((await get('/api/cricket-iq/comparisons', randomUUID())).body.data, [], 'others see nothing');
    });
  });

  describe('read-only', () => {
    it('summary and history change nothing; comparisons only set the first-reveal time', async () => {
      const p = await participantWith([66, 77, 88]);
      await evaluate(await decide(p, realChallenge, 'x', ids.get('F9')), 50);
      await pool.query('UPDATE actual_decisions SET revealed_at = NULL');
      const before = await tableChecksums();
      await summary(p);
      await history(p);
      assert.deepEqual(await tableChecksums(), before);
      await get('/api/cricket-iq/comparisons', p);
      const after = await tableChecksums();
      assert.deepEqual({ ...after, actuals: '' }, { ...before, actuals: '' });
      const changed = await pool.query(`SELECT count(*)::int n FROM actual_decisions WHERE revealed_at IS NOT NULL`);
      assert.equal(changed.rows[0].n, 1, 'only revealed_at moved');
    });
  });
});
