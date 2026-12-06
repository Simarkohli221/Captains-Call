import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
// Must be imported before application modules: it points DATABASE_URL at the test database.
import { TEST_URL, resetTestDatabase, skipReason as skip } from './support/test-database.js';

const { createPool, checkDatabase, closePool } = await import('../src/db/pool.js');
const { loadMigrations, migrateDown, migrateUp, getMigrationStatus } = await import('../src/db/migrator.js');
const { createMatchSnapshot, getMatchSnapshot } = await import('../src/db/repositories/match-snapshots.repository.js');
const { submitDecision, getEvaluationInput } = await import('../src/db/repositories/captain-decisions.repository.js');
const { saveEvaluation } = await import('../src/db/repositories/ai-evaluations.repository.js');
const { recordActualDecision, revealActualDecision } = await import(
  '../src/db/repositories/actual-decisions.repository.js'
);
type NewMatchSnapshot = import('../src/db/repositories/match-snapshots.repository.js').NewMatchSnapshot;

let pool: pg.Pool;

/** Asserts that a query fails with the given PostgreSQL SQLSTATE code. */
async function expectPgError(promise: Promise<unknown>, code: string, pattern?: RegExp): Promise<void> {
  await assert.rejects(promise, (error: { code?: string; message: string }) => {
    assert.equal(error.code, code, `expected SQLSTATE ${code}, got ${error.code}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

async function count(table: string): Promise<number> {
  // Table names come only from this file's literals, never from input.
  const result = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return result.rows[0]!.n;
}

// ── Fixtures ────────────────────────────────────────────────────────────────
// Clearly synthetic test data: fictional players and a manual-source match.
interface Fixtures {
  batter: string;
  nonStriker: string;
  bowler: string;
  matchId: string;
}

async function insertPlayer(externalId: string, name: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO players (external_id, name, playing_role) VALUES ($1, $2, 'batter') RETURNING id`,
    [externalId, name],
  );
  return result.rows[0]!.id;
}

async function insertMatch(externalId: string, matchDate = '2024-05-01'): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO matches (external_id, data_source, format, competition, season, venue, match_date, team_a, team_b)
     VALUES ($1, 'manual', 't20', 'Fixture League', '2024', 'Fixture Ground', $2, 'Fixture XI', 'Sample XI')
     RETURNING id`,
    [externalId, matchDate],
  );
  return result.rows[0]!.id;
}

async function seedFixtures(): Promise<Fixtures> {
  return {
    batter: await insertPlayer('fixture-p1', 'Fixture Batter One'),
    nonStriker: await insertPlayer('fixture-p2', 'Fixture Batter Two'),
    bowler: await insertPlayer('fixture-p3', 'Fixture Bowler Three'),
    matchId: await insertMatch('fixture-match-1'),
  };
}

function insertDelivery(f: Fixtures, values: Partial<Record<string, unknown>> = {}) {
  const row = {
    over_number: 0,
    ball_number: 1,
    batter_runs: 0,
    extra_runs: 0,
    extras_type: null,
    is_wicket: false,
    wicket_kind: null,
    dismissed_player_id: null,
    batter_id: f.batter,
    noballs: 0,
    ...values,
  };
  return pool.query<{ total_runs: number }>(
    `INSERT INTO deliveries (match_id, innings, over_number, ball_number, batting_team, bowling_team,
                             batter_id, bowler_id, non_striker_id, batter_runs, extra_runs, extras_type,
                             is_wicket, wicket_kind, dismissed_player_id, noballs)
     VALUES ($1, 1, $2, $3, 'Fixture XI', 'Sample XI', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING total_runs`,
    [
      f.matchId,
      row.over_number,
      row.ball_number,
      row.batter_id,
      f.bowler,
      f.nonStriker,
      row.batter_runs,
      row.extra_runs,
      row.extras_type,
      row.is_wicket,
      row.wicket_kind,
      row.dismissed_player_id,
      row.noballs,
    ],
  );
}

function snapshotInput(f: Fixtures, overrides: Partial<NewMatchSnapshot> = {}): NewMatchSnapshot {
  return {
    matchId: f.matchId,
    innings: 2,
    overNumber: 18,
    ballNumber: 1,
    battingTeam: 'Sample XI',
    bowlingTeam: 'Fixture XI',
    score: 150,
    wickets: 5,
    target: 171,
    requiredRuns: 21,
    remainingBalls: 12,
    availablePlayers: { bowling: [{ id: f.bowler, name: 'Fixture Bowler Three' }] },
    playerStatistics: { [f.bowler]: { format: 't20', economy: 8.1 } },
    statisticsAsOf: '2024-04-30',
    dataSource: 'manual',
    ...overrides,
  };
}

const evaluationInput = (captainDecisionId: string) => ({
  captainDecisionId,
  scores: { statisticalReasoning: 20, tacticalUnderstanding: 18, riskAssessment: 15, justification: 22 },
  feedback: 'Sound use of matchup data.',
  strengths: ['Used economy rate'],
  weaknesses: ['Ignored dew'],
  evaluationRubricVersion: 'test-1',
  model: 'fixture-model',
});

describe('PostgreSQL integration', { skip }, () => {
  before(async () => {
    pool = createPool(TEST_URL!, { applicationName: 'captains-call-tests' });
    await resetTestDatabase(pool);
  });

  after(async () => {
    await pool?.end();
    await closePool();
  });

  describe('migrations', () => {
    it('apply every migration to an empty database', async () => {
      const files = await loadMigrations();
      const applied = await migrateUp(pool);
      assert.equal(applied.length, files.length);
    });

    it('are a no-op when run again', async () => {
      assert.deepEqual(await migrateUp(pool), []);
    });

    it('roll back completely, leaving only the history table', async () => {
      const files = await loadMigrations();
      const rolledBack = await migrateDown(pool, { steps: files.length });
      assert.equal(rolledBack.length, files.length);
      const tables = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
      );
      assert.deepEqual(tables.rows.map((row) => row.table_name), ['schema_migrations']);
    });

    it('serialize concurrent runners with an advisory lock', async () => {
      const files = await loadMigrations();
      const [first, second] = await Promise.all([migrateUp(pool), migrateUp(pool)]);
      assert.equal(first.length + second.length, files.length);
      const status = await getMigrationStatus(pool);
      assert.equal(status.pending.length, 0);
      assert.equal(status.applied.length, files.length);
    });

    it('refuse to run when an applied migration was modified', async () => {
      const files = await loadMigrations();
      const tampered = files.map((m, i) => (i === 0 ? { ...m, checksum: 'f'.repeat(64) } : m));
      await assert.rejects(migrateUp(pool, { migrations: tampered }), /modified after being applied/);
    });

    it('roll back a failing migration atomically', async () => {
      const files = await loadMigrations();
      const broken = {
        version: 9999,
        name: 'broken',
        upSql: 'CREATE TABLE should_not_exist (id int); SELECT * FROM table_that_does_not_exist;',
        downSql: null,
        checksum: 'x',
      };
      await assert.rejects(migrateUp(pool, { migrations: [...files, broken] }), /9999_broken failed/);
      const leftover = await pool.query(`SELECT to_regclass('should_not_exist') AS t`);
      assert.equal(leftover.rows[0].t, null);
      const recorded = await pool.query('SELECT 1 FROM schema_migrations WHERE version = 9999');
      assert.equal(recorded.rowCount, 0);
    });
  });

  describe('historical data constraints', () => {
    let f: Fixtures;
    before(async () => {
      f = await seedFixtures();
    });

    it('compute total_runs from batter and extra runs', async () => {
      const result = await insertDelivery(f, { batter_runs: 4, extra_runs: 1, extras_type: 'noballs', noballs: 1 });
      assert.equal(result.rows[0]!.total_runs, 5);
    });

    it('reject duplicate deliveries at the same position', async () => {
      await expectPgError(insertDelivery(f), '23505', /deliveries_position_key/);
    });

    it('reject deliveries referencing unknown players', async () => {
      await expectPgError(
        insertDelivery(f, { ball_number: 2, batter_id: '00000000-0000-0000-0000-000000000000' }),
        '23503',
      );
    });

    it('reject inconsistent wicket and extras data', async () => {
      await expectPgError(insertDelivery(f, { ball_number: 3, is_wicket: true }), '23514', /deliveries_wicket_check/);
      // Extra runs need both a type and a matching per-type breakdown.
      await expectPgError(insertDelivery(f, { ball_number: 3, extra_runs: 1 }), '23514', /deliveries_extras/);
      await expectPgError(
        insertDelivery(f, { ball_number: 3, extra_runs: 1, extras_type: 'wides' }),
        '23514',
        /deliveries_extras_breakdown_check/,
      );
    });

    it('reject duplicate matches from the same source', async () => {
      await expectPgError(insertMatch('fixture-match-1'), '23505', /matches_source_external_id_key/);
    });

    it('reject duplicate player external ids', async () => {
      await expectPgError(insertPlayer('fixture-p1', 'Someone Else'), '23505', /players_external_id_key/);
    });

    it('enforce one statistics row per player and format, with valid ranges', async () => {
      const insertStats = (format: string, dot: number) =>
        pool.query(
          `INSERT INTO player_statistics (player_id, format, matches, dot_ball_percentage) VALUES ($1, $2, 1, $3)`,
          [f.bowler, format, dot],
        );
      await insertStats('t20', 40.5);
      await expectPgError(insertStats('t20', 40.5), '23505');
      await expectPgError(insertStats('odi', 120), '23514');
      const row = await pool.query<{ dot: number }>(
        `SELECT dot_ball_percentage AS dot FROM player_statistics WHERE player_id = $1`,
        [f.bowler],
      );
      assert.equal(row.rows[0]!.dot, 40.5); // NUMERIC parsed to a JS number
    });

    it('maintain updated_at on update', async () => {
      const before = await pool.query<{ updated_at: Date }>('SELECT updated_at FROM players WHERE id = $1', [f.batter]);
      const after = await pool.query<{ updated_at: Date }>(
        `UPDATE players SET country = 'Fixtureland' WHERE id = $1 RETURNING updated_at`,
        [f.batter],
      );
      assert.ok(after.rows[0]!.updated_at > before.rows[0]!.updated_at);
    });

    it('cascade deliveries when a match without snapshots is deleted', async () => {
      const otherMatch = await insertMatch('fixture-match-delete');
      await insertDelivery({ ...f, matchId: otherMatch });
      await pool.query('DELETE FROM matches WHERE id = $1', [otherMatch]);
      const remaining = await pool.query('SELECT 1 FROM deliveries WHERE match_id = $1', [otherMatch]);
      assert.equal(remaining.rowCount, 0);
    });
  });

  describe('decision flow and separation of outcomes', () => {
    let f: Fixtures;
    let snapshotId: string;
    let decisionId: string;

    before(async () => {
      const players = await pool.query<{ id: string; external_id: string }>('SELECT id, external_id FROM players');
      const byExternal = Object.fromEntries(players.rows.map((row) => [row.external_id, row.id]));
      const match = await pool.query<{ id: string }>(`SELECT id FROM matches WHERE external_id = 'fixture-match-1'`);
      f = {
        batter: byExternal['fixture-p1']!,
        nonStriker: byExternal['fixture-p2']!,
        bowler: byExternal['fixture-p3']!,
        matchId: match.rows[0]!.id,
      };
    });

    it('reject snapshots whose statistics post-date the match (hindsight)', async () => {
      await expectPgError(
        createMatchSnapshot(pool, snapshotInput(f, { statisticsAsOf: '2024-06-01' })),
        '23514',
        /hindsight/,
      );
    });

    it('store a snapshot exactly as provided', async () => {
      const input = snapshotInput(f);
      const snapshot = await createMatchSnapshot(pool, input);
      snapshotId = snapshot.id;
      const stored = await getMatchSnapshot(pool, snapshotId);
      assert.ok(stored);
      assert.deepEqual(stored.availablePlayers, input.availablePlayers);
      assert.deepEqual(stored.playerStatistics, input.playerStatistics);
      assert.equal(stored.statisticsAsOf, '2024-04-30');
      assert.equal(stored.requiredRuns, 21);
    });

    it('make snapshots immutable and unique per decision point', async () => {
      await expectPgError(pool.query('UPDATE match_snapshots SET score = 0 WHERE id = $1', [snapshotId]), '23001');
      await expectPgError(createMatchSnapshot(pool, snapshotInput(f)), '23505', /match_snapshots_position_key/);
    });

    it('enforce chase consistency (target and required runs together)', async () => {
      await expectPgError(
        createMatchSnapshot(pool, snapshotInput(f, { ballNumber: 2, target: null })),
        '23514',
        /match_snapshots_chase_check/,
      );
    });

    it('submit a decision with its reason and lock it atomically', async () => {
      const { decision, reason } = await submitDecision(pool, {
        matchSnapshotId: snapshotId,
        userId: null,
        decisionType: 'bowling_change',
        selectedOption: { bowlerId: f.bowler },
        reasoningText: 'Best death-over economy among available bowlers.',
      });
      decisionId = decision.id;
      assert.ok(decision.lockedAt instanceof Date);
      assert.equal(reason.captainDecisionId, decision.id);
      assert.equal(decision.userId, null);
    });

    it('roll back the whole submission when any part fails', async () => {
      const before = await count('captain_decisions');
      await expectPgError(
        submitDecision(pool, {
          matchSnapshotId: snapshotId,
          userId: null,
          decisionType: 'bowling_change',
          selectedOption: {},
          reasoningText: '   ', // violates the non-empty reason check after the decision insert
        }),
        '23514',
      );
      assert.equal(await count('captain_decisions'), before);
    });

    it('prevent bypassing the lock workflow', async () => {
      // Inserting an already-locked decision skips the reason requirement.
      await expectPgError(
        pool.query(
          `INSERT INTO captain_decisions (match_snapshot_id, decision_type, selected_option, locked_at)
           VALUES ($1, 'bowling_change', '{}', now())`,
          [snapshotId],
        ),
        '23514',
      );
      // Locking a decision that has no reason.
      const unlocked = await pool.query<{ id: string }>(
        `INSERT INTO captain_decisions (match_snapshot_id, decision_type, selected_option)
         VALUES ($1, 'field_setting', '{}') RETURNING id`,
        [snapshotId],
      );
      await expectPgError(
        pool.query('UPDATE captain_decisions SET locked_at = now() WHERE id = $1', [unlocked.rows[0]!.id]),
        '23514',
        /without a reason/,
      );
      // Evaluating an unlocked decision.
      await expectPgError(saveEvaluation(pool, evaluationInput(unlocked.rows[0]!.id)), '23514', /locked/);
      assert.equal(await getEvaluationInput(pool, unlocked.rows[0]!.id), null);
    });

    it('freeze decisions and reasons once locked', async () => {
      await expectPgError(
        pool.query(`UPDATE captain_decisions SET selected_option = '{"changed": true}' WHERE id = $1`, [decisionId]),
        '23001',
      );
      await expectPgError(
        pool.query(`UPDATE decision_reasons SET reasoning_text = 'edited' WHERE captain_decision_id = $1`, [decisionId]),
        '23001',
      );
    });

    it('expose only pre-decision context through evaluation_inputs', async () => {
      const usage = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.view_table_usage
          WHERE view_name = 'evaluation_inputs' ORDER BY table_name`,
      );
      assert.deepEqual(
        usage.rows.map((row) => row.table_name),
        ['captain_decisions', 'decision_reasons', 'match_snapshots', 'matches'],
      );

      const input = await getEvaluationInput(pool, decisionId);
      assert.ok(input);
      assert.equal(input.reasoningText, 'Best death-over economy among available bowlers.');
      assert.equal(input.requiredRuns, 21);
      for (const key of Object.keys(input)) {
        assert.doesNotMatch(key, /actual|outcome|reveal|status|result|winner|total_runs/i, `leaked field ${key}`);
      }
    });

    it('withhold the actual decision until the evaluation is stored', async () => {
      await recordActualDecision(pool, {
        matchSnapshotId: snapshotId,
        actualDecision: { bowlerId: f.bowler },
        actualOutcome: { runsConceded: 9, wickets: 1 },
        source: 'fixture',
      });
      assert.deepEqual(await revealActualDecision(pool, decisionId), { status: 'not_evaluated' });
      const row = await pool.query('SELECT revealed_at FROM actual_decisions WHERE match_snapshot_id = $1', [snapshotId]);
      assert.equal(row.rows[0].revealed_at, null);
    });

    it('store one immutable evaluation per decision with a consistent total', async () => {
      const evaluation = await saveEvaluation(pool, evaluationInput(decisionId));
      assert.equal(evaluation.totalScore, 75);
      assert.deepEqual(evaluation.strengths, ['Used economy rate']);

      await expectPgError(saveEvaluation(pool, evaluationInput(decisionId)), '23505');
      await expectPgError(
        pool.query('UPDATE ai_evaluations SET total_score = 100 WHERE captain_decision_id = $1', [decisionId]),
        '23001',
      );
    });

    it('reject evaluations with out-of-range or inconsistent scores', async () => {
      const { decision } = await submitDecision(pool, {
        matchSnapshotId: snapshotId,
        userId: '11111111-1111-1111-1111-111111111111',
        decisionType: 'field_setting',
        selectedOption: { field: 'deep square leg' },
        reasoningText: 'Protect the short boundary.',
      });
      const raw = (scores: number[], total: number) =>
        pool.query(
          `INSERT INTO ai_evaluations (captain_decision_id, statistical_reasoning_score, tactical_understanding_score,
             risk_assessment_score, justification_score, total_score, feedback, evaluation_rubric_version, model)
           VALUES ($1, $2, $3, $4, $5, $6, 'x', 'test-1', 'fixture-model')`,
          [decision.id, ...scores, total],
        );
      await expectPgError(raw([30, 0, 0, 0], 30), '23514');
      await expectPgError(raw([10, 10, 10, 10], 50), '23514', /ai_evaluations_total_check/);

      // Evaluated decision on a snapshot without an actual decision recorded.
      await saveEvaluation(pool, evaluationInput(decision.id));
    });

    it('reveal the actual decision after evaluation and record the first reveal time', async () => {
      const first = await revealActualDecision(pool, decisionId);
      assert.equal(first.status, 'revealed');
      assert.ok(first.status === 'revealed' && first.actual.revealedAt instanceof Date);
      const second = await revealActualDecision(pool, decisionId);
      assert.ok(first.status === 'revealed' && second.status === 'revealed');
      assert.equal(second.actual.revealedAt?.getTime(), first.actual.revealedAt?.getTime());

      assert.deepEqual(await revealActualDecision(pool, '00000000-0000-0000-0000-000000000000'), {
        status: 'decision_not_found',
      });
    });

    it('report when no actual decision exists yet', async () => {
      const otherMatch = await insertMatch('fixture-match-2');
      const snapshot = await createMatchSnapshot(pool, snapshotInput({ ...f, matchId: otherMatch }));
      const { decision } = await submitDecision(pool, {
        matchSnapshotId: snapshot.id,
        userId: null,
        decisionType: 'bowling_change',
        selectedOption: {},
        reasoningText: 'Fresh bowler.',
      });
      await saveEvaluation(pool, evaluationInput(decision.id));
      const result = await revealActualDecision(pool, decision.id);
      assert.equal(result.status, 'actual_not_available');
    });

    it('protect decision history when deleting matches, and erase user data by cascade', async () => {
      // ON DELETE RESTRICT reports restrict_violation (23001).
      await expectPgError(
        pool.query('DELETE FROM matches WHERE id = $1', [f.matchId]),
        '23001',
        /match_snapshots_match_id_fkey/,
      );

      await pool.query('DELETE FROM captain_decisions WHERE id = $1', [decisionId]);
      const reason = await pool.query('SELECT 1 FROM decision_reasons WHERE captain_decision_id = $1', [decisionId]);
      const evaluation = await pool.query('SELECT 1 FROM ai_evaluations WHERE captain_decision_id = $1', [decisionId]);
      assert.equal(reason.rowCount, 0);
      assert.equal(evaluation.rowCount, 0);
    });
  });

  describe('health endpoints backed by PostgreSQL', () => {
    let server: Server;
    let baseUrl: string;

    before(async () => {
      const { createApp } = await import('../src/app.js');
      server = createApp().listen(0);
      await new Promise<void>((resolve) => server.once('listening', resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(() => {
      server.close();
    });

    it('report ready when connected and fully migrated', async () => {
      const res = await fetch(`${baseUrl}/api/health/ready`);
      const body = (await res.json()) as { status: string; checks: { database: { status: string }; migrations: { status: string } } };
      assert.equal(res.status, 200);
      assert.equal(body.status, 'ready');
      assert.equal(body.checks.database.status, 'up');
      assert.equal(body.checks.migrations.status, 'up_to_date');
    });

    it('expose server version and migration state on /api/health/db', async () => {
      const res = await fetch(`${baseUrl}/api/health/db`);
      const body = (await res.json()) as { server: { version: string; database: string }; migrations: { applied: number } };
      assert.equal(res.status, 200);
      assert.match(body.server.version, /^\d+/);
      assert.match(body.server.database, /_test$/);
      assert.equal(body.migrations.applied, (await loadMigrations()).length);
      assert.ok(!JSON.stringify(body).includes(new URL(TEST_URL!).password || '\u0000'));
    });

    it('report degraded (503) while migrations are pending', async () => {
      await migrateDown(pool, { steps: 1 });
      try {
        const res = await fetch(`${baseUrl}/api/health/ready`);
        const body = (await res.json()) as { checks: { migrations: { status: string; pending: string[] } } };
        assert.equal(res.status, 503);
        assert.equal(body.checks.migrations.status, 'pending');
        assert.equal(body.checks.migrations.pending.length, 1);
      } finally {
        await migrateUp(pool);
      }
    });

    it('report an unreachable server as down with a clear message', async () => {
      const unreachable = createPool('postgres://nobody:nothing@127.0.0.1:1/none');
      try {
        const health = await checkDatabase(unreachable);
        assert.equal(health.status, 'down');
        assert.ok(health.status === 'down' && /refused|timed out/i.test(health.error));
      } finally {
        await unreachable.end();
      }
    });
  });
});
