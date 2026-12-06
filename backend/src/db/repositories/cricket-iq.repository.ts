import type { Queryable } from '../pool.js';
import { BOWLER_SELECTION } from './captain-challenges.repository.js';

/**
 * Cricket IQ: read-only aggregation of ONE participant's own decisions and
 * stored AI evaluations. Every query filters by participant_id ($1); there is
 * no query across participants. Aggregation happens in SQL; only one row per
 * evaluated decision (at most one per challenge) ever reaches the application.
 *
 * No hindsight: these queries read only captain_decisions, ai_evaluations,
 * match_snapshots and the static facts of matches (teams, date, competition).
 * Never deliveries, actual_decisions, results or the reasoning text.
 *
 * Only evaluations of the given rubric version are aggregated ($2).
 */

const MINE = `
  SELECT d.id, d.match_snapshot_id, d.locked_at
    FROM captain_decisions d
   WHERE d.participant_id = $1
     AND d.decision_type = '${BOWLER_SELECTION}'
     AND d.locked_at IS NOT NULL`;

export interface IqAggregateRow {
  attempted: number;
  evaluated: number;
  awaitingEvaluation: number;
  otherRubricEvaluations: number;
  availableChallenges: number;
  meanTotal: number | null;
  sdTotal: number | null;
  meanStatistical: number | null;
  meanTactical: number | null;
  meanRisk: number | null;
  meanJustification: number | null;
  firstEvaluatedAt: Date | null;
  lastEvaluatedAt: Date | null;
}

export async function getIqAggregate(db: Queryable, participantId: string, rubricVersion: string): Promise<IqAggregateRow> {
  const result = await db.query<IqAggregateRow>(
    `WITH mine AS (${MINE}),
          current_rubric AS (
            SELECT e.*
              FROM ai_evaluations e
              JOIN mine m ON m.id = e.captain_decision_id
             WHERE e.evaluation_rubric_version = $2
          )
     SELECT (SELECT count(*) FROM mine)::int AS attempted,
            (SELECT count(*) FROM current_rubric)::int AS evaluated,
            (SELECT count(*) FROM mine m
              WHERE NOT EXISTS (SELECT 1 FROM ai_evaluations e WHERE e.captain_decision_id = m.id))::int AS "awaitingEvaluation",
            (SELECT count(*) FROM ai_evaluations e JOIN mine m ON m.id = e.captain_decision_id
              WHERE e.evaluation_rubric_version <> $2)::int AS "otherRubricEvaluations",
            (SELECT count(*) FROM match_snapshots s
              WHERE s.available_players ->> 'decisionType' = '${BOWLER_SELECTION}' AND s.ball_number = 1)::int AS "availableChallenges",
            avg(c.total_score)::float8                  AS "meanTotal",
            stddev_samp(c.total_score)::float8          AS "sdTotal",
            avg(c.statistical_reasoning_score)::float8  AS "meanStatistical",
            avg(c.tactical_understanding_score)::float8 AS "meanTactical",
            avg(c.risk_assessment_score)::float8        AS "meanRisk",
            avg(c.justification_score)::float8          AS "meanJustification",
            min(c.evaluated_at)                         AS "firstEvaluatedAt",
            max(c.evaluated_at)                         AS "lastEvaluatedAt"
       FROM current_rubric c`,
    [participantId, rubricVersion],
  );
  return result.rows[0]!;
}

export interface ProgressionRow {
  decisionId: string;
  challengeId: string;
  evaluatedAt: Date;
  score: number;
  n: number;
  mean: number;
  sd: number | null;
  teamA: string;
  teamB: string;
  overToBowl: number;
}

/**
 * One row per evaluated decision (current rubric), in evaluation order, with
 * running count / mean / sample SD computed by window functions. Ties on
 * evaluated_at are broken by evaluation id, so the order is deterministic.
 */
export async function getIqProgression(db: Queryable, participantId: string, rubricVersion: string): Promise<ProgressionRow[]> {
  const result = await db.query<ProgressionRow>(
    `WITH mine AS (${MINE})
     SELECT e.captain_decision_id AS "decisionId",
            m.match_snapshot_id   AS "challengeId",
            e.evaluated_at        AS "evaluatedAt",
            e.total_score         AS score,
            count(*)                   OVER w ::int    AS n,
            avg(e.total_score)         OVER w ::float8 AS mean,
            stddev_samp(e.total_score) OVER w ::float8 AS sd,
            mt.team_a             AS "teamA",
            mt.team_b             AS "teamB",
            s.over_number + 1     AS "overToBowl"
       FROM ai_evaluations e
       JOIN mine m             ON m.id = e.captain_decision_id
       JOIN match_snapshots s  ON s.id = m.match_snapshot_id
       JOIN matches mt         ON mt.id = s.match_id
      WHERE e.evaluation_rubric_version = $2
     WINDOW w AS (ORDER BY e.evaluated_at, e.id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
      ORDER BY e.evaluated_at, e.id`,
    [participantId, rubricVersion],
  );
  return result.rows;
}

export interface IqHistoryRow {
  decisionId: string;
  challengeId: string;
  bowlerName: string | null;
  lockedAt: Date;
  innings: number;
  overNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number;
  competition: string | null;
  season: string | null;
  matchDate: string;
  teamA: string;
  teamB: string;
  evaluationId: string | null;
  rubricVersion: string | null;
  totalScore: number | null;
  statisticalReasoning: number | null;
  tacticalUnderstanding: number | null;
  riskAssessment: number | null;
  decisionJustification: number | null;
  reasoningQuality: string | null;
  summary: string | null;
  evaluatedAt: Date | null;
}

/** The participant's locked decisions, newest first, with their evaluation (if any). */
export async function listIqHistory(
  db: Queryable,
  participantId: string,
  options: { limit: number; offset: number },
): Promise<{ rows: IqHistoryRow[]; total: number }> {
  const [rows, total] = await Promise.all([
    db.query<IqHistoryRow>(
      `WITH mine AS (${MINE})
       SELECT m.id                          AS "decisionId",
              m.match_snapshot_id           AS "challengeId",
              d.selected_option ->> 'bowlerName' AS "bowlerName",
              m.locked_at                   AS "lockedAt",
              s.innings,
              s.over_number                 AS "overNumber",
              s.batting_team                AS "battingTeam",
              s.bowling_team                AS "bowlingTeam",
              s.score,
              s.wickets,
              s.target,
              s.required_runs               AS "requiredRuns",
              s.remaining_balls             AS "remainingBalls",
              mt.competition,
              mt.season,
              mt.match_date                 AS "matchDate",
              mt.team_a                     AS "teamA",
              mt.team_b                     AS "teamB",
              e.id                          AS "evaluationId",
              e.evaluation_rubric_version   AS "rubricVersion",
              e.total_score                 AS "totalScore",
              e.statistical_reasoning_score AS "statisticalReasoning",
              e.tactical_understanding_score AS "tacticalUnderstanding",
              e.risk_assessment_score       AS "riskAssessment",
              e.justification_score         AS "decisionJustification",
              e.reasoning_quality           AS "reasoningQuality",
              e.feedback                    AS summary,
              e.evaluated_at                AS "evaluatedAt"
         FROM mine m
         JOIN captain_decisions d     ON d.id = m.id
         JOIN match_snapshots s       ON s.id = m.match_snapshot_id
         JOIN matches mt              ON mt.id = s.match_id
         LEFT JOIN ai_evaluations e   ON e.captain_decision_id = m.id
        ORDER BY m.locked_at DESC, m.id DESC
        LIMIT $2 OFFSET $3`,
      [participantId, options.limit, options.offset],
    ),
    db.query<{ n: number }>(`WITH mine AS (${MINE}) SELECT count(*)::int AS n FROM mine`, [participantId]),
  ]);
  return { rows: rows.rows, total: total.rows[0]!.n };
}
