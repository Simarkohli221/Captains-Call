import type pg from 'pg';
import type { Queryable } from '../pool.js';
import { withTransaction } from '../transaction.js';
import type { DataSource } from './match-snapshots.repository.js';

export interface SubmitDecisionInput {
  matchSnapshotId: string;
  /** Null for anonymous demo users. */
  userId: string | null;
  /**
   * Anonymous browser-generated id (not authentication). When set, the database
   * allows only one decision per (snapshot, participant); a second one fails
   * with unique_violation (23505).
   */
  participantId?: string | null;
  decisionType: string;
  selectedOption: Record<string, unknown>;
  reasoningText: string;
}

export interface CaptainDecision {
  id: string;
  matchSnapshotId: string;
  userId: string | null;
  participantId: string | null;
  decisionType: string;
  selectedOption: Record<string, unknown>;
  createdAt: Date;
  lockedAt: Date | null;
}

export interface DecisionReason {
  id: string;
  captainDecisionId: string;
  reasoningText: string;
  createdAt: Date;
}

const DECISION_COLUMNS = `
  id,
  match_snapshot_id AS "matchSnapshotId",
  user_id           AS "userId",
  participant_id    AS "participantId",
  decision_type     AS "decisionType",
  selected_option   AS "selectedOption",
  created_at        AS "createdAt",
  locked_at         AS "lockedAt"`;

/**
 * Saves a decision and its reasoning, then locks it, atomically.
 * Either all three steps succeed or nothing is stored. Once locked, neither
 * the decision nor the reason can change (enforced by database triggers).
 */
export async function submitDecision(
  pool: pg.Pool,
  input: SubmitDecisionInput,
): Promise<{ decision: CaptainDecision; reason: DecisionReason }> {
  return withTransaction(pool, (client) => insertLockedDecision(client, input));
}

/**
 * The three steps of {@link submitDecision} on a client that is ALREADY inside
 * a transaction, for callers that must validate or lock other rows in the
 * same transaction first.
 */
export async function insertLockedDecision(
  client: pg.PoolClient,
  input: SubmitDecisionInput,
): Promise<{ decision: CaptainDecision; reason: DecisionReason }> {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO captain_decisions (match_snapshot_id, user_id, participant_id, decision_type, selected_option)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     RETURNING id`,
    [
      input.matchSnapshotId,
      input.userId,
      input.participantId ?? null,
      input.decisionType,
      JSON.stringify(input.selectedOption),
    ],
  );
  const decisionId = inserted.rows[0]!.id;

  const reason = await client.query<DecisionReason>(
    `INSERT INTO decision_reasons (captain_decision_id, reasoning_text)
     VALUES ($1, $2)
     RETURNING id, captain_decision_id AS "captainDecisionId",
               reasoning_text AS "reasoningText", created_at AS "createdAt"`,
    [decisionId, input.reasoningText],
  );

  const locked = await client.query<CaptainDecision>(
    `UPDATE captain_decisions SET locked_at = now() WHERE id = $1 RETURNING ${DECISION_COLUMNS}`,
    [decisionId],
  );

  return { decision: locked.rows[0]!, reason: reason.rows[0]! };
}

export async function getCaptainDecision(db: Queryable, id: string): Promise<CaptainDecision | null> {
  const result = await db.query<CaptainDecision>(
    `SELECT ${DECISION_COLUMNS} FROM captain_decisions WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

/**
 * Everything the AI coach may see for one decision, and nothing more.
 * Read exclusively from the evaluation_inputs view, which has no access to
 * deliveries after the snapshot, match results or actual captain decisions.
 */
export interface EvaluationInput {
  captainDecisionId: string;
  decisionType: string;
  selectedOption: Record<string, unknown>;
  lockedAt: Date;
  reasoningText: string;
  matchSnapshotId: string;
  innings: number;
  overNumber: number;
  ballNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number | null;
  availablePlayers: Record<string, unknown>;
  playerStatistics: Record<string, unknown>;
  statisticsAsOf: string;
  snapshotTimestamp: Date;
  dataSource: DataSource;
  matchId: string;
  format: string;
  competition: string | null;
  season: string | null;
  venue: string | null;
  matchDate: string;
  teamA: string;
  teamB: string;
}

/** Returns null if the decision does not exist or is not locked yet. */
export async function getEvaluationInput(db: Queryable, captainDecisionId: string): Promise<EvaluationInput | null> {
  const result = await db.query<EvaluationInput>(
    `SELECT
       captain_decision_id AS "captainDecisionId",
       decision_type       AS "decisionType",
       selected_option     AS "selectedOption",
       locked_at           AS "lockedAt",
       reasoning_text      AS "reasoningText",
       match_snapshot_id   AS "matchSnapshotId",
       innings,
       over_number         AS "overNumber",
       ball_number         AS "ballNumber",
       batting_team        AS "battingTeam",
       bowling_team        AS "bowlingTeam",
       score,
       wickets,
       target,
       required_runs       AS "requiredRuns",
       remaining_balls     AS "remainingBalls",
       available_players   AS "availablePlayers",
       player_statistics   AS "playerStatistics",
       statistics_as_of    AS "statisticsAsOf",
       snapshot_timestamp  AS "snapshotTimestamp",
       data_source         AS "dataSource",
       match_id            AS "matchId",
       format,
       competition,
       season,
       venue,
       match_date          AS "matchDate",
       team_a              AS "teamA",
       team_b              AS "teamB"
     FROM evaluation_inputs
     WHERE captain_decision_id = $1`,
    [captainDecisionId],
  );
  return result.rows[0] ?? null;
}
