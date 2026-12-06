import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
// Must be imported before application modules: it points DATABASE_URL at the test database.
import { TEST_URL, resetTestDatabase, skipReason as skip } from './support/test-database.js';
import { seedCaptainModeMatches } from './support/captain-mode-seed.js';
import { MockEvaluator, validModelResponse } from './support/ai-coach-fixtures.js';

const { createPool, closePool } = await import('../src/db/pool.js');
const { migrateUp } = await import('../src/db/migrator.js');
const { createApp } = await import('../src/app.js');
const { generateChallenge, ACTUAL_DECISION_SOURCE } = await import('../src/services/captain-mode/scenario-generator.js');
const { setReasoningEvaluatorForTesting } = await import('../src/services/ai-coach/evaluator-registry.js');
const { participantLimiter, globalLimiter } = await import('../src/services/ai-coach/usage-limiter.js');
const { getChallenge } = await import('../src/db/repositories/captain-challenges.repository.js');
const { buildComparison } = await import('../src/services/captain-mode/comparison.js');

/**
 * Captain vs You against PostgreSQL (mock AI model). Uses the synthetic
 * Captain Mode fixture: the chase in "cc-scenario", before the 17th over.
 */

let pool: pg.Pool;
let server: Server;
let baseUrl: string;
let ids: Map<string, string>;
let matchIds: Map<string, string>;
let challengeId: string;
let actual: { bowlerId: string; bowlerName: string };

const uuid = (key: string) => ids.get(key)!;

interface Response {
  status: number;
  body: any;
  headers: Headers;
}

async function request(method: string, path: string, options: { participant?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.participant) headers['X-Participant-Id'] = options.participant;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  return { status: res.status, body: await res.json(), headers: res.headers };
}

async function lockedDecision(bowlerKey = 'F9') {
  const participant = randomUUID();
  const r = await request('POST', `/api/captain-mode/challenges/${challengeId}/decisions`, {
    participant,
    body: { bowlerId: uuid(bowlerKey), reasoning: 'Has overs left and the batters have not faced this bowler much.' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { participant, decisionId: r.body.data.id as string };
}

async function evaluatedDecision(bowlerKey = 'F9') {
  setReasoningEvaluatorForTesting(new MockEvaluator(validModelResponse()));
  const d = await lockedDecision(bowlerKey);
  const e = await request('POST', `/api/captain-mode/decisions/${d.decisionId}/evaluate`, { participant: d.participant });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  return { ...d, evaluationId: e.body.data.id as string };
}

const compare = (decisionId: string, participant?: string) =>
  request('GET', `/api/captain-mode/decisions/${decisionId}/comparison`, participant ? { participant } : {});

async function revealedAt(): Promise<Date | null> {
  const r = await pool.query<{ revealed_at: Date | null }>('SELECT revealed_at FROM actual_decisions WHERE match_snapshot_id = $1', [challengeId]);
  return r.rows[0]!.revealed_at;
}

const resetReveal = () => pool.query('UPDATE actual_decisions SET revealed_at = NULL WHERE match_snapshot_id = $1', [challengeId]);

const ALL_KEYS = (value: unknown, keys = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach((v) => ALL_KEYS(v, keys));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      ALL_KEYS(v, keys);
    }
  }
  return keys;
};

describe('Captain vs You (PostgreSQL)', { skip }, () => {
  before(async () => {
    pool = createPool(TEST_URL!);
    await resetTestDatabase(pool);
    await migrateUp(pool);
    ({ ids, matchIds } = await seedCaptainModeMatches(pool));
    const outcome = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 17 });
    assert.equal(outcome.status, 'created');
    challengeId = outcome.status === 'created' ? outcome.snapshotId : '';
    const a = await pool.query<{ actual_decision: { bowlerId: string; bowlerName: string } }>(
      'SELECT actual_decision FROM actual_decisions WHERE match_snapshot_id = $1',
      [challengeId],
    );
    actual = a.rows[0]!.actual_decision;
    server = createApp().listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    setReasoningEvaluatorForTesting(undefined);
    participantLimiter.reset();
    globalLimiter.reset();
    await resetReveal();
  });

  after(async () => {
    setReasoningEvaluatorForTesting(undefined);
    server?.close();
    await pool?.end();
    await closePool();
  });

  describe('access control (backend-enforced)', () => {
    it('pre-submission and other APIs never expose the captain’s choice', async () => {
      const { participant, decisionId } = await evaluatedDecision();
      const responses = [
        await request('GET', '/api/captain-mode/challenges'),
        await request('GET', `/api/captain-mode/challenges/${challengeId}`),
        await request('GET', `/api/captain-mode/challenges/${challengeId}`, { participant }),
        await request('GET', `/api/captain-mode/decisions/${decisionId}`, { participant }),
        await request('GET', `/api/captain-mode/decisions/${decisionId}/evaluation`, { participant }),
      ];
      for (const r of responses) {
        assert.equal(r.status, 200);
        for (const key of ALL_KEYS(r.body)) assert.doesNotMatch(key, /actual|outcome|reveal|captain/i, key);
        assert.ok(!JSON.stringify(r.body).includes(ACTUAL_DECISION_SOURCE));
      }
      assert.equal(await revealedAt(), null, 'none of these reveal anything');
    });

    it('requires the participant header and a valid id', async () => {
      const { decisionId } = await lockedDecision();
      const noHeader = await compare(decisionId);
      assert.equal(noHeader.status, 400);
      assert.equal(noHeader.body.error.code, 'PARTICIPANT_REQUIRED');
      const badId = await compare('not-a-uuid', randomUUID());
      assert.equal(badId.status, 400);
      assert.equal(await revealedAt(), null);
    });

    it('hides other participants’ decisions and unknown ids (404, nothing revealed)', async () => {
      const { decisionId } = await evaluatedDecision();
      const other = await compare(decisionId, randomUUID());
      assert.equal(other.status, 404);
      assert.equal(other.body.error.code, 'DECISION_NOT_FOUND');
      assert.equal((await compare(randomUUID(), randomUUID())).status, 404);
      assert.equal(await revealedAt(), null);
    });

    it('refuses an unlocked decision', async () => {
      const participant = randomUUID();
      const d = await pool.query<{ id: string }>(
        `INSERT INTO captain_decisions (match_snapshot_id, participant_id, decision_type, selected_option)
         VALUES ($1, $2, 'bowler_selection', $3::jsonb) RETURNING id`,
        [challengeId, participant, JSON.stringify({ bowlerId: uuid('F9'), bowlerName: 'draft' })],
      );
      await pool.query(`INSERT INTO decision_reasons (captain_decision_id, reasoning_text) VALUES ($1, 'draft')`, [d.rows[0]!.id]);
      const r = await compare(d.rows[0]!.id, participant);
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'DECISION_NOT_LOCKED');
      assert.equal(await revealedAt(), null);
      await pool.query('DELETE FROM captain_decisions WHERE id = $1', [d.rows[0]!.id]);
    });

    it('refuses a locked decision that has not been evaluated, without touching actual_decisions', async () => {
      const { participant, decisionId } = await lockedDecision();
      const r = await compare(decisionId, participant);
      assert.equal(r.status, 409);
      assert.equal(r.body.error.code, 'EVALUATION_REQUIRED');
      assert.ok(!JSON.stringify(r.body).includes(actual.bowlerName));
      assert.equal(await revealedAt(), null);
    });
  });

  describe('the comparison', () => {
    it('reveals the captain’s bowler for the owner, records the first reveal, and is idempotent', async () => {
      const { participant, decisionId, evaluationId } = await evaluatedDecision('F9');
      const r = await compare(decisionId, participant);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.headers.get('cache-control') ?? '', /no-store/);
      const c = r.body.data;
      assert.equal(c.decisionId, decisionId);
      assert.equal(c.challengeId, challengeId);
      assert.equal(c.you.bowler.id, uuid('F9'));
      assert.equal(c.captain.bowler.id, actual.bowlerId);
      assert.equal(c.captain.bowler.name, actual.bowlerName);
      assert.equal(c.sameChoice, uuid('F9') === actual.bowlerId);
      assert.equal(c.reasoning, 'Has overs left and the batters have not faced this bowler much.');
      assert.equal(c.situation.overToBowl, 17);
      assert.equal(c.statisticsAsOf, '2024-05-31');
      assert.equal(c.evaluation.id, evaluationId);
      assert.equal(c.evaluation.totalScore, 62);
      assert.ok(c.metrics.length > 0 && c.facts.length > 0);
      assert.ok(c.interpretations.captain.length > 0 && c.interpretations.you.length > 0);
      assert.ok(c.notes.some((n: string) => /not automatically the better one/.test(n)));

      const first = await revealedAt();
      assert.ok(first instanceof Date);
      const again = await compare(decisionId, participant);
      assert.deepEqual(again.body, r.body);
      assert.equal((await revealedAt())?.getTime(), first.getTime(), 'first reveal time kept');
    });

    it('handles the same choice as the captain', async () => {
      const key = [...ids.entries()].find(([, id]) => id === actual.bowlerId)![0];
      const { participant, decisionId } = await evaluatedDecision(key);
      const c = (await compare(decisionId, participant)).body.data;
      assert.equal(c.sameChoice, true);
      assert.match(c.facts[0], /both chose/);
    });

    it('never returns the recorded outcome, and does not change when outcomes or later data change', async () => {
      const { participant, decisionId } = await evaluatedDecision();
      const before = (await compare(decisionId, participant)).body;
      for (const key of ALL_KEYS(before)) assert.doesNotMatch(key, /outcome|deliveries|revealedAt|^source$/i, key);
      assert.ok(!JSON.stringify(before).includes(ACTUAL_DECISION_SOURCE));

      // Change the stored outcome (a different over) and delete the decision over and everything after.
      const outcome = await pool.query('SELECT actual_outcome FROM actual_decisions WHERE match_snapshot_id = $1', [challengeId]);
      await pool.query(
        `UPDATE actual_decisions SET actual_outcome = '{"runsConceded":99,"wickets":5,"result":"TAMPERED"}' WHERE match_snapshot_id = $1`,
        [challengeId],
      );
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM delivery_wickets WHERE match_id = $1 AND innings = 2 AND over_number >= 16`, [matchIds.get('cc-scenario')]);
        await client.query(`DELETE FROM deliveries WHERE match_id = $1 AND innings = 2 AND over_number >= 16`, [matchIds.get('cc-scenario')]);
        const row = (await getChallenge(client, challengeId))!;
        assert.deepEqual(buildComparison(row, uuid('F9'), actual.bowlerId), buildComparison((await getChallenge(pool, challengeId))!, uuid('F9'), actual.bowlerId));
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
      const after = (await compare(decisionId, participant)).body;
      assert.deepEqual(after, before);
      assert.ok(!JSON.stringify(after).includes('TAMPERED'));
      await pool.query('UPDATE actual_decisions SET actual_outcome = $2::jsonb WHERE match_snapshot_id = $1', [
        challengeId,
        JSON.stringify(outcome.rows[0]!.actual_outcome),
      ]);
    });

    it('leaves decisions, reasons, evaluations and snapshots unchanged', async () => {
      const { participant, decisionId } = await evaluatedDecision();
      const snapshot = async () =>
        (await pool.query(
          `SELECT s::text AS s, d.locked_at, r.reasoning_text, e.total_score
             FROM match_snapshots s
             JOIN captain_decisions d ON d.match_snapshot_id = s.id
             JOIN decision_reasons r ON r.captain_decision_id = d.id
             JOIN ai_evaluations e ON e.captain_decision_id = d.id
            WHERE d.id = $1`,
          [decisionId],
        )).rows[0];
      const beforeRow = await snapshot();
      assert.equal((await compare(decisionId, participant)).status, 200);
      assert.deepEqual(await snapshot(), beforeRow);
    });
  });
});
