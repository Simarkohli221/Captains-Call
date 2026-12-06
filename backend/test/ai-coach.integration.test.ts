import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
const { generateChallenge } = await import('../src/services/captain-mode/scenario-generator.js');
const { setReasoningEvaluatorForTesting } = await import('../src/services/ai-coach/evaluator-registry.js');
const { participantLimiter, globalLimiter } = await import('../src/services/ai-coach/usage-limiter.js');
const { getEvaluationInput } = await import('../src/db/repositories/evaluation-inputs.repository.js');
const { buildEvaluationContext, serializeContext } = await import('../src/services/ai-coach/evaluation-context.js');
const { EvaluatorError } = await import('../src/services/ai-coach/gemini-evaluator.js');
const { RUBRIC_VERSION } = await import('../src/services/ai-coach/rubric.js');

/**
 * AI Reasoning Coach against PostgreSQL with a MOCK model (no network, no
 * quota). Uses the synthetic Captain Mode fixture (support/captain-mode-seed.ts):
 * the challenge is the chase in "cc-scenario", before the 17th over.
 */

let pool: pg.Pool;
let server: Server;
let baseUrl: string;
let ids: Map<string, string>;
let matchIds: Map<string, string>;
let challengeId: string;

const uuid = (key: string) => ids.get(key)!;
const CONTEXT_MARKER = 'EVALUATION CONTEXT (JSON):\n';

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

/** Submits and locks a decision for a fresh participant. */
async function lockedDecision(reasoning = 'Player 9 has overs left and the batters have not faced him; keep Player 8 for the 19th.') {
  const participant = randomUUID();
  const r = await request('POST', `/api/captain-mode/challenges/${challengeId}/decisions`, {
    participant,
    body: { bowlerId: uuid('F9'), reasoning },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { participant, decisionId: r.body.data.id as string };
}

const evaluate = (decisionId: string, participant?: string, body?: unknown) =>
  request('POST', `/api/captain-mode/decisions/${decisionId}/evaluate`, { ...(participant ? { participant } : {}), body });

async function evaluationRows(decisionId?: string): Promise<number> {
  const r = decisionId
    ? await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM ai_evaluations WHERE captain_decision_id = $1', [decisionId])
    : await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM ai_evaluations');
  return r.rows[0]!.n;
}

async function decisionRow(decisionId: string) {
  const r = await pool.query(
    `SELECT d.selected_option, d.locked_at, r.reasoning_text
       FROM captain_decisions d JOIN decision_reasons r ON r.captain_decision_id = d.id WHERE d.id = $1`,
    [decisionId],
  );
  return r.rows[0];
}

describe('AI Reasoning Coach (PostgreSQL, mock model)', { skip }, () => {
  before(async () => {
    pool = createPool(TEST_URL!);
    await resetTestDatabase(pool);
    await migrateUp(pool);
    ({ ids, matchIds } = await seedCaptainModeMatches(pool));
    const outcome = await generateChallenge(pool, { externalId: 'cc-scenario', innings: 2, over: 17 });
    assert.equal(outcome.status, 'created');
    challengeId = outcome.status === 'created' ? outcome.snapshotId : '';
    server = createApp().listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    setReasoningEvaluatorForTesting(undefined);
    participantLimiter.reset();
    globalLimiter.reset();
  });

  after(async () => {
    setReasoningEvaluatorForTesting(undefined);
    server?.close();
    await pool?.end();
    await closePool();
  });

  describe('configuration and access', () => {
    it('reports a missing Gemini configuration clearly and stores nothing', async () => {
      setReasoningEvaluatorForTesting(null);
      const { participant, decisionId } = await lockedDecision();
      const before = await decisionRow(decisionId);
      const r = await evaluate(decisionId, participant);
      assert.equal(r.status, 503);
      assert.equal(r.body.error.code, 'AI_NOT_CONFIGURED');
      assert.match(r.body.error.message, /GEMINI_API_KEY/);
      assert.equal(await evaluationRows(decisionId), 0);
      assert.deepEqual(await decisionRow(decisionId), before, 'decision untouched');
    });

    it('evaluates only the participant’s own decision', async () => {
      const mock = new MockEvaluator();
      setReasoningEvaluatorForTesting(mock);
      const { participant, decisionId } = await lockedDecision();
      assert.equal((await evaluate(decisionId)).body.error.code, 'PARTICIPANT_REQUIRED');
      assert.equal((await evaluate(decisionId, randomUUID())).body.error.code, 'DECISION_NOT_FOUND');
      assert.equal((await evaluate(randomUUID(), participant)).status, 404);
      assert.equal((await evaluate('not-a-uuid', participant)).status, 400);
      assert.equal((await evaluate(decisionId, participant, { score: 100 })).status, 400, 'no request body accepted');

      const notYet = await request('GET', `/api/captain-mode/decisions/${decisionId}/evaluation`, { participant });
      assert.equal(notYet.status, 404);
      assert.equal(notYet.body.error.code, 'EVALUATION_NOT_FOUND');
      assert.equal(mock.calls, 0);

      assert.equal((await evaluate(decisionId, participant)).status, 201);
      const other = await request('GET', `/api/captain-mode/decisions/${decisionId}/evaluation`, { participant: randomUUID() });
      assert.equal(other.status, 404);
      assert.equal(other.body.error.code, 'DECISION_NOT_FOUND');
      assert.equal((await request('GET', `/api/captain-mode/decisions/${decisionId}/evaluation`)).status, 400);
    });
  });

  describe('successful evaluation', () => {
    const mock = new MockEvaluator(validModelResponse());
    let decision: { participant: string; decisionId: string };
    let first: Response;

    it('stores and returns a validated evaluation (201)', async () => {
      setReasoningEvaluatorForTesting(mock);
      decision = await lockedDecision();
      first = await evaluate(decision.decisionId, decision.participant);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const e = first.body.data;
      assert.deepEqual(e.scores, { statisticalReasoning: 15, tacticalUnderstanding: 18, riskAssessment: 12, decisionJustification: 17 });
      assert.equal(e.totalScore, 62);
      assert.equal(e.maxScore, 100);
      assert.equal(e.maxPerDimension, 25);
      assert.equal(e.reasoningQuality, 'good');
      assert.equal(e.rubricVersion, RUBRIC_VERSION);
      assert.equal(e.model, 'mock-gemini-001');
      assert.equal(e.decisionId, decision.decisionId);
      assert.equal(e.improvements.length, 1);
      assert.equal(e.missedFactors.length, 1);
      assert.equal(e.evidence[0].source, 'selectedBowler.preMatch.deathOvers.economy');
      for (const hidden of ['contextSha256', 'prompt', 'systemInstruction', 'captainDecisionId']) assert.ok(!(hidden in e), hidden);

      const row = await pool.query('SELECT * FROM ai_evaluations WHERE captain_decision_id = $1', [decision.decisionId]);
      assert.equal(row.rows.length, 1);
      const stored = row.rows[0];
      assert.equal(stored.total_score, 15 + 18 + 12 + 17);
      assert.equal(stored.evaluation_rubric_version, RUBRIC_VERSION);
      assert.equal(stored.model, 'mock-gemini-001');
      assert.equal(stored.reasoning_quality, 'good');

      // The stored hash is the hash of exactly what the model received.
      const sent = mock.requests[0]!.userPrompt;
      const json = sent.slice(sent.indexOf(CONTEXT_MARKER) + CONTEXT_MARKER.length);
      assert.equal(stored.context_sha256, createHash('sha256').update(json).digest('hex'));
    });

    it('returns the stored evaluation to its participant', async () => {
      const r = await request('GET', `/api/captain-mode/decisions/${decision.decisionId}/evaluation`, { participant: decision.participant });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.data, first.body.data);
    });

    it('never evaluates twice: a repeat returns the same evaluation (200) without a model call', async () => {
      const callsBefore = mock.calls;
      const again = await evaluate(decision.decisionId, decision.participant);
      assert.equal(again.status, 200);
      assert.equal(again.body.data.id, first.body.data.id);
      assert.equal(mock.calls, callsBefore);
      assert.equal(await evaluationRows(decision.decisionId), 1);
    });

    it('keeps evaluations, decisions and reasons immutable', async () => {
      await assert.rejects(pool.query('UPDATE ai_evaluations SET total_score = 100 WHERE captain_decision_id = $1', [decision.decisionId]));
      await assert.rejects(pool.query(`UPDATE captain_decisions SET selected_option = '{}' WHERE id = $1`, [decision.decisionId]));
      await assert.rejects(pool.query(`UPDATE decision_reasons SET reasoning_text = 'edited' WHERE captain_decision_id = $1`, [decision.decisionId]));
    });

    it('evaluates a very short explanation like any other (no length rule)', async () => {
      setReasoningEvaluatorForTesting(mock);
      const short = await lockedDecision('Best option left.');
      const r = await evaluate(short.decisionId, short.participant);
      assert.equal(r.status, 201);
      assert.match(mock.requests.at(-1)!.userPrompt, /"reasoning":"Best option left\."/);
    });
  });

  describe('concurrency', () => {
    it('lets concurrent requests share ONE model call and ONE stored row', async () => {
      const mock = new MockEvaluator(validModelResponse());
      mock.delayMs = 250;
      setReasoningEvaluatorForTesting(mock);
      const { participant, decisionId } = await lockedDecision();
      const results = await Promise.all(Array.from({ length: 6 }, () => evaluate(decisionId, participant)));
      assert.equal(mock.calls, 1);
      assert.equal(await evaluationRows(decisionId), 1);
      assert.equal(results.filter((r) => r.status === 201).length, 1);
      assert.ok(results.every((r) => r.status === 201 || r.status === 200));
      assert.equal(new Set(results.map((r) => r.body.data.id)).size, 1);
    });

    it('reports EVALUATION_IN_PROGRESS while another server process holds the evaluation', async () => {
      const mock = new MockEvaluator(validModelResponse());
      setReasoningEvaluatorForTesting(mock);
      const { participant, decisionId } = await lockedDecision();
      const other = await pool.connect(); // stands in for a second backend instance
      try {
        await other.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [`ai-evaluation:${decisionId}`]);
        const r = await evaluate(decisionId, participant);
        assert.equal(r.status, 409);
        assert.equal(r.body.error.code, 'EVALUATION_IN_PROGRESS');
        assert.ok(r.headers.get('retry-after'));
        assert.equal(mock.calls, 0);
      } finally {
        await other.query('SELECT pg_advisory_unlock_all()');
        other.release();
      }
      assert.equal((await evaluate(decisionId, participant)).status, 201);
    });
  });

  describe('failures store nothing and allow a safe retry', () => {
    it('Gemini unavailable: bounded retry, then 503; decision unchanged; a later retry succeeds', async () => {
      const failing = new MockEvaluator(new EvaluatorError('unavailable', 'HTTP 503'));
      setReasoningEvaluatorForTesting(failing);
      const { participant, decisionId } = await lockedDecision();
      const before = await decisionRow(decisionId);
      const r = await evaluate(decisionId, participant);
      assert.equal(r.status, 503);
      assert.equal(r.body.error.code, 'AI_UNAVAILABLE');
      assert.match(r.body.error.message, /still locked/);
      assert.equal(failing.calls, 2, 'GEMINI_MAX_ATTEMPTS (default 2)');
      assert.equal(await evaluationRows(decisionId), 0);
      assert.deepEqual(await decisionRow(decisionId), before);

      setReasoningEvaluatorForTesting(new MockEvaluator(validModelResponse()));
      assert.equal((await evaluate(decisionId, participant)).status, 201);
    });

    it('an invalid model response is rejected, not stored', async () => {
      const bad = new MockEvaluator(validModelResponse({ total_score: 99 }));
      setReasoningEvaluatorForTesting(bad);
      const { participant, decisionId } = await lockedDecision();
      const r = await evaluate(decisionId, participant);
      assert.equal(r.status, 502);
      assert.equal(r.body.error.code, 'AI_INVALID_RESPONSE');
      assert.ok(!JSON.stringify(r.body).includes('99'), 'raw model output is not echoed');
      assert.equal(await evaluationRows(decisionId), 0);
    });

    it('Gemini rate limit / quota: 429 with Retry-After, not retried automatically', async () => {
      const limited = new MockEvaluator(new EvaluatorError('rate_limited', 'busy', 17));
      setReasoningEvaluatorForTesting(limited);
      const { participant, decisionId } = await lockedDecision();
      const r = await evaluate(decisionId, participant);
      assert.equal(r.status, 429);
      assert.equal(r.body.error.code, 'AI_RATE_LIMITED');
      assert.equal(r.headers.get('retry-after'), '17');
      assert.equal(limited.calls, 1);

      setReasoningEvaluatorForTesting(new MockEvaluator(new EvaluatorError('quota_exhausted', 'per day')));
      const q = await evaluate(decisionId, participant);
      assert.equal(q.status, 429);
      assert.equal(q.body.error.code, 'AI_QUOTA_EXHAUSTED');
      assert.equal(await evaluationRows(decisionId), 0);
    });

    it('the server limits model calls per participant', async () => {
      const failing = new MockEvaluator(new EvaluatorError('configuration', 'bad key'));
      setReasoningEvaluatorForTesting(failing);
      const { participant, decisionId } = await lockedDecision();
      for (let i = 0; i < participantLimiter.limit; i++) {
        assert.equal((await evaluate(decisionId, participant)).body.error.code, 'AI_CONFIGURATION_ERROR');
      }
      const limited = await evaluate(decisionId, participant);
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(limited.headers.get('retry-after')) > 0);
      assert.equal(failing.calls, participantLimiter.limit, 'the limited request never reached the model');
    });
  });

  describe('no-hindsight boundary', () => {
    it('builds the context from evaluation_inputs only: changing actual decisions or later deliveries changes nothing', async () => {
      const mock = new MockEvaluator(validModelResponse());
      setReasoningEvaluatorForTesting(mock);
      const { participant, decisionId } = await lockedDecision();
      const beforeContext = serializeContext(buildEvaluationContext((await getEvaluationInput(pool, decisionId))!));

      // Tamper with everything the coach must never see, inside a transaction we roll back.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE actual_decisions SET actual_decision = '{"bowlerId":"tampered","bowlerName":"TAMPERED BOWLER"}',
                                     actual_outcome = '{"runsConceded":99,"result":"TAMPERED RESULT"}'
            WHERE match_snapshot_id = $1`,
          [challengeId],
        );
        await client.query(`DELETE FROM delivery_wickets WHERE match_id = $1 AND innings = 2 AND over_number >= 16`, [matchIds.get('cc-scenario')]);
        await client.query(`DELETE FROM deliveries WHERE match_id = $1 AND innings = 2 AND over_number >= 16`, [matchIds.get('cc-scenario')]);
        await client.query(`DELETE FROM deliveries WHERE match_id = ANY($1::uuid[])`, [[matchIds.get('cc-sameday'), matchIds.get('cc-later')]]);
        const tampered = serializeContext(buildEvaluationContext((await getEvaluationInput(client, decisionId))!));
        assert.equal(tampered.json, beforeContext.json);
        assert.equal(tampered.sha256, beforeContext.sha256);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }

      assert.equal((await evaluate(decisionId, participant)).status, 201);
      const sent = mock.requests[0]!;
      const context = JSON.parse(sent.userPrompt.slice(sent.userPrompt.indexOf(CONTEXT_MARKER) + CONTEXT_MARKER.length));
      assert.equal(sent.userPrompt.slice(sent.userPrompt.indexOf(CONTEXT_MARKER) + CONTEXT_MARKER.length), beforeContext.json);
      // State before the 17th over only.
      assert.equal(context.situation.overAboutToBeBowled, 17);
      assert.equal(context.situation.score, 95);
      assert.equal(context.runsPerOverSoFar.length, 16);
      assert.ok(context.runsPerOverSoFar.every((o: { over: number }) => o.over <= 16));
      assert.equal(context.dataNotes.statisticsAsOf, '2024-05-31');
      for (const s of [...context.alternatives, context.selectedBowler]) {
        assert.ok((s.preMatch.t20Bowling?.balls ?? 0) <= 24, 'only the prior match counts');
      }
      const everything = sent.systemInstruction + sent.userPrompt;
      for (const leak of ['actual_decision', 'actualDecision', 'actual_outcome', 'TAMPERED', ACTUAL_SOURCE_HINT]) {
        assert.ok(!everything.includes(leak), leak);
      }
      for (const id of [challengeId, matchIds.get('cc-scenario')!, uuid('F8'), uuid('F9')]) {
        assert.ok(!everything.includes(id), 'no internal ids in the prompt');
      }
    });

    it('the evaluation_inputs view has no path to deliveries, actual decisions or results', async () => {
      const r = await pool.query<{ table_name: string }>(
        `SELECT DISTINCT table_name FROM information_schema.view_table_usage WHERE view_name = 'evaluation_inputs' ORDER BY 1`,
      );
      assert.deepEqual(r.rows.map((x) => x.table_name), ['captain_decisions', 'decision_reasons', 'match_snapshots', 'matches']);
    });

    it('the AI coach code never reads actual decisions, deliveries or full-career statistics', async () => {
      const files = [
        '../src/db/repositories/evaluation-inputs.repository.ts',
        '../src/services/ai-coach/evaluation-context.ts',
        '../src/services/ai-coach/evaluation.service.ts',
        '../src/services/ai-coach/evaluation-response.ts',
        '../src/services/ai-coach/gemini-evaluator.ts',
        '../src/services/ai-coach/rubric.ts',
        '../src/services/ai-coach/cli.ts',
      ];
      for (const file of files) {
        const source = await readFile(new URL(file, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /\b(FROM|JOIN|UPDATE|INTO)\s+(actual_decisions|deliveries|delivery_wickets|player_statistics|player_matchups|match_snapshots|matches)\b/i, file);
        assert.doesNotMatch(source, /actual-decisions\.repository|historical-statistics\.repository|scenario-generator|match-detail\.repository/, file);
      }
    });
  });
});

/** Text the generator stores in actual_decisions.source; must never reach the model. */
const ACTUAL_SOURCE_HINT = 'bowler of every delivery in the decision over';
