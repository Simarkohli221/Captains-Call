import type { Queryable } from '../pool.js';

/**
 * The AI coach's ONLY window into the data: the evaluation_inputs view
 * (migration 0003). The view joins a locked decision, its reason, the frozen
 * snapshot and static match facts; it has no path to deliveries,
 * actual_decisions or any result. This module must not query anything else.
 *
 * Columns deliberately NOT selected even though the view has them:
 *   match_id            would lead to the full ball-by-ball record
 *   snapshot_timestamp  when the challenge was generated (not match time)
 *   locked_at           irrelevant to the cricket
 */

export interface EvaluationInputRow {
  captainDecisionId: string;
  decisionType: string;
  selectedOption: Record<string, unknown>;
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
  dataSource: string;
  format: string;
  competition: string | null;
  season: string | null;
  venue: string | null;
  matchDate: string;
  teamA: string;
  teamB: string;
}

export async function getEvaluationInput(db: Queryable, captainDecisionId: string): Promise<EvaluationInputRow | null> {
  const result = await db.query<EvaluationInputRow>(
    `SELECT captain_decision_id AS "captainDecisionId",
            decision_type       AS "decisionType",
            selected_option     AS "selectedOption",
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
            data_source         AS "dataSource",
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
