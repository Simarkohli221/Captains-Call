import type pg from 'pg';
import type { Queryable } from '../pool.js';
import { withTransaction } from '../transaction.js';
import type { AiEvaluation } from './ai-evaluations.repository.js';
import { getEvaluationForDecision } from './ai-evaluations.repository.js';

export interface NewActualDecision {
  matchSnapshotId: string;
  actualDecision: Record<string, unknown>;
  actualOutcome: Record<string, unknown>;
  source: string;
}

export interface ActualDecision extends NewActualDecision {
  id: string;
  createdAt: Date;
  revealedAt: Date | null;
}

const ACTUAL_COLUMNS = `
  id,
  match_snapshot_id AS "matchSnapshotId",
  actual_decision   AS "actualDecision",
  actual_outcome    AS "actualOutcome",
  source,
  created_at        AS "createdAt",
  revealed_at       AS "revealedAt"`;

export async function recordActualDecision(db: Queryable, input: NewActualDecision): Promise<ActualDecision> {
  const result = await db.query<ActualDecision>(
    `INSERT INTO actual_decisions (match_snapshot_id, actual_decision, actual_outcome, source)
     VALUES ($1, $2::jsonb, $3::jsonb, $4)
     RETURNING ${ACTUAL_COLUMNS}`,
    [input.matchSnapshotId, JSON.stringify(input.actualDecision), JSON.stringify(input.actualOutcome), input.source],
  );
  return result.rows[0]!;
}

export type RevealResult =
  | { status: 'decision_not_found' }
  | { status: 'not_evaluated' }
  | { status: 'actual_not_available'; evaluation: AiEvaluation }
  | { status: 'revealed'; evaluation: AiEvaluation; actual: ActualDecision };

export interface ComparisonHistoryRow {
  decisionId: string;
  challengeId: string;
  lockedAt: Date;
  yourBowlerId: string | null;
  yourBowlerName: string | null;
  captainBowlerId: string | null;
  captainBowlerName: string | null;
  totalScore: number;
  reasoningQuality: string | null;
  overToBowl: number;
  bowlingTeam: string;
  teamA: string;
  teamB: string;
  matchDate: string;
}

/**
 * Cricket IQ's captain comparison history: the real captain's bowler for each
 * of ONE participant's own locked decisions that HAS a stored evaluation (the
 * inner join on ai_evaluations is the "evaluate before reveal" rule). Only the
 * bowler identity leaves actual_decisions: never actual_outcome or source.
 * Records the first reveal time, like revealActualDecision().
 */
export async function revealComparisonHistory(pool: pg.Pool, participantId: string): Promise<ComparisonHistoryRow[]> {
  return withTransaction(pool, async (client) => {
    const result = await client.query<ComparisonHistoryRow & { snapshotId: string }>(
      `SELECT d.id                                  AS "decisionId",
              d.match_snapshot_id                   AS "challengeId",
              d.match_snapshot_id                   AS "snapshotId",
              d.locked_at                           AS "lockedAt",
              d.selected_option ->> 'bowlerId'      AS "yourBowlerId",
              d.selected_option ->> 'bowlerName'    AS "yourBowlerName",
              a.actual_decision ->> 'bowlerId'      AS "captainBowlerId",
              a.actual_decision ->> 'bowlerName'    AS "captainBowlerName",
              e.total_score                         AS "totalScore",
              e.reasoning_quality                   AS "reasoningQuality",
              s.over_number + 1                     AS "overToBowl",
              s.bowling_team                        AS "bowlingTeam",
              m.team_a                              AS "teamA",
              m.team_b                              AS "teamB",
              m.match_date                          AS "matchDate"
         FROM captain_decisions d
         JOIN ai_evaluations e   ON e.captain_decision_id = d.id
         JOIN actual_decisions a ON a.match_snapshot_id = d.match_snapshot_id
         JOIN match_snapshots s  ON s.id = d.match_snapshot_id
         JOIN matches m          ON m.id = s.match_id
        WHERE d.participant_id = $1
          AND d.decision_type = 'bowler_selection'
          AND d.locked_at IS NOT NULL
        ORDER BY d.locked_at DESC, d.id DESC`,
      [participantId],
    );
    const snapshots = result.rows.map((row) => row.snapshotId);
    if (snapshots.length > 0) {
      await client.query(
        `UPDATE actual_decisions SET revealed_at = now()
          WHERE revealed_at IS NULL AND match_snapshot_id = ANY($1::uuid[])`,
        [snapshots],
      );
    }
    return result.rows.map(({ snapshotId: _snapshotId, ...row }) => row);
  });
}

/**
 * "Captain vs You": returns the real captain's decision for a user's decision,
 * but ONLY once that decision has a stored AI evaluation. actual_decisions is
 * not even queried before then. Records the first reveal time.
 */
export async function revealActualDecision(pool: pg.Pool, captainDecisionId: string): Promise<RevealResult> {
  return withTransaction(pool, async (client) => {
    const decision = await client.query<{ matchSnapshotId: string }>(
      `SELECT match_snapshot_id AS "matchSnapshotId" FROM captain_decisions WHERE id = $1`,
      [captainDecisionId],
    );
    const snapshotId = decision.rows[0]?.matchSnapshotId;
    if (!snapshotId) return { status: 'decision_not_found' };

    const evaluation = await getEvaluationForDecision(client, captainDecisionId);
    if (!evaluation) return { status: 'not_evaluated' };

    const actual = await client.query<ActualDecision>(
      `UPDATE actual_decisions
          SET revealed_at = COALESCE(revealed_at, now())
        WHERE match_snapshot_id = $1
        RETURNING ${ACTUAL_COLUMNS}`,
      [snapshotId],
    );
    const row = actual.rows[0];
    return row ? { status: 'revealed', evaluation, actual: row } : { status: 'actual_not_available', evaluation };
  });
}
