import type { Queryable } from '../pool.js';

/**
 * Read access for Captain Mode challenges (= bowler-selection match snapshots).
 *
 * No-hindsight boundary: these queries read ONLY match_snapshots, static match
 * facts (no status/result column), captain_decisions and decision_reasons.
 * They never touch deliveries, delivery_wickets, player_statistics,
 * player_matchups or actual_decisions. A test enforces this.
 */

export const BOWLER_SELECTION = 'bowler_selection';

export interface ChallengeRow {
  id: string;
  innings: number;
  overNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  target: number | null;
  requiredRuns: number | null;
  remainingBalls: number;
  availablePlayers: Record<string, unknown>;
  playerStatistics: Record<string, unknown>;
  statisticsAsOf: string;
  competition: string | null;
  season: string | null;
  venue: string | null;
  city: string | null;
  matchDate: string;
  teamA: string;
  teamB: string;
  gender: string | null;
  dataset: string | null;
}

export interface ChallengeListRow extends Omit<ChallengeRow, 'playerStatistics'> {
  submitted: boolean;
}

const CHALLENGE_COLUMNS = `
  s.id,
  s.innings,
  s.over_number        AS "overNumber",
  s.batting_team       AS "battingTeam",
  s.bowling_team       AS "bowlingTeam",
  s.score,
  s.wickets,
  s.target,
  s.required_runs      AS "requiredRuns",
  s.remaining_balls    AS "remainingBalls",
  s.available_players  AS "availablePlayers",
  s.statistics_as_of   AS "statisticsAsOf",
  m.competition,
  m.season,
  m.venue,
  m.city,
  m.match_date         AS "matchDate",
  m.team_a             AS "teamA",
  m.team_b             AS "teamB",
  m.gender,
  m.source_dataset     AS "dataset"`;

const CHALLENGE_FROM = `
  FROM match_snapshots s
  JOIN matches m ON m.id = s.match_id
 WHERE s.available_players ->> 'decisionType' = '${BOWLER_SELECTION}'
   AND s.ball_number = 1`;

/** Deterministic order: newest match first, then innings and over. */
const CHALLENGE_ORDER = `ORDER BY m.match_date DESC, m.external_id DESC, s.innings, s.over_number`;

export async function listChallenges(
  db: Queryable,
  options: { limit: number; offset: number; participantId: string | null },
): Promise<{ rows: ChallengeListRow[]; total: number }> {
  const [rows, total] = await Promise.all([
    db.query<ChallengeListRow>(
      `SELECT ${CHALLENGE_COLUMNS},
              EXISTS (SELECT 1 FROM captain_decisions d
                       WHERE d.match_snapshot_id = s.id AND d.participant_id = $3
                         AND d.locked_at IS NOT NULL) AS submitted
         ${CHALLENGE_FROM}
         ${CHALLENGE_ORDER}
        LIMIT $1 OFFSET $2`,
      [options.limit, options.offset, options.participantId],
    ),
    db.query<{ n: number }>(`SELECT count(*)::int AS n ${CHALLENGE_FROM}`),
  ]);
  return { rows: rows.rows, total: total.rows[0]!.n };
}

export async function getChallenge(db: Queryable, id: string, options: { forShare?: boolean } = {}): Promise<ChallengeRow | null> {
  const result = await db.query<ChallengeRow>(
    `SELECT ${CHALLENGE_COLUMNS}, s.player_statistics AS "playerStatistics"
       ${CHALLENGE_FROM} AND s.id = $1
       ${options.forShare ? 'FOR SHARE OF s' : ''}`,
    [id],
  );
  return result.rows[0] ?? null;
}

export interface ParticipantDecisionRow {
  id: string;
  challengeId: string;
  participantId: string | null;
  decisionType: string;
  selectedOption: Record<string, unknown>;
  reasoning: string;
  createdAt: Date;
  lockedAt: Date | null;
}

const DECISION_SELECT = `
  SELECT d.id,
         d.match_snapshot_id AS "challengeId",
         d.participant_id    AS "participantId",
         d.decision_type     AS "decisionType",
         d.selected_option   AS "selectedOption",
         r.reasoning_text    AS reasoning,
         d.created_at        AS "createdAt",
         d.locked_at         AS "lockedAt"
    FROM captain_decisions d
    JOIN decision_reasons r ON r.captain_decision_id = d.id`;

export async function findParticipantDecision(
  db: Queryable,
  challengeId: string,
  participantId: string,
): Promise<ParticipantDecisionRow | null> {
  const result = await db.query<ParticipantDecisionRow>(
    `${DECISION_SELECT} WHERE d.match_snapshot_id = $1 AND d.participant_id = $2`,
    [challengeId, participantId],
  );
  return result.rows[0] ?? null;
}

export async function getDecision(db: Queryable, id: string): Promise<ParticipantDecisionRow | null> {
  const result = await db.query<ParticipantDecisionRow>(`${DECISION_SELECT} WHERE d.id = $1`, [id]);
  return result.rows[0] ?? null;
}
