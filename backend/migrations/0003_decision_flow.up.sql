-- Decision flow: frozen snapshot → user decision + reasoning → locked →
-- AI evaluation → (only then) reveal of the actual captain's decision.
--
-- Integrity rules enforced here, not just in application code:
--   1. Snapshots are immutable, and their statistics may not post-date the match.
--   2. A decision is inserted unlocked, can only be locked once it has a
--      reason, and is frozen after locking (decision and reason alike).
--   3. An evaluation can only be stored for a locked decision and is immutable.
--   4. Actual decisions/outcomes live in their own table, and the
--      evaluation_inputs view (the ONLY source for AI evaluation input) has no
--      path to them or to the ball-by-ball deliveries table.

-- ── Match snapshots ──────────────────────────────────────────────────────────
--   over_number/ball_number  the decision point: before this delivery
--                            (same numbering as deliveries).
--   statistics_as_of         cut-off date of the statistics captured in
--                            player_statistics; must not be after the match.
CREATE TABLE match_snapshots (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id            uuid NOT NULL REFERENCES matches (id) ON DELETE RESTRICT,
  innings             smallint NOT NULL CHECK (innings >= 1),
  over_number         smallint NOT NULL CHECK (over_number >= 0),
  ball_number         smallint NOT NULL CHECK (ball_number >= 1),
  batting_team        text NOT NULL,
  bowling_team        text NOT NULL,
  score               integer NOT NULL CHECK (score >= 0),
  wickets             smallint NOT NULL CHECK (wickets BETWEEN 0 AND 10),
  target              integer CHECK (target >= 1),
  required_runs       integer CHECK (required_runs >= 1),
  remaining_balls     integer CHECK (remaining_balls >= 0),
  available_players   jsonb NOT NULL CHECK (jsonb_typeof(available_players) = 'object'),
  player_statistics   jsonb NOT NULL CHECK (jsonb_typeof(player_statistics) = 'object'),
  statistics_as_of    date NOT NULL,
  snapshot_timestamp  timestamptz NOT NULL DEFAULT now(),
  data_source         text NOT NULL CHECK (data_source IN ('cricsheet', 'cricketdata', 'manual')),
  CONSTRAINT match_snapshots_position_key UNIQUE (match_id, innings, over_number, ball_number),
  CONSTRAINT match_snapshots_teams_check CHECK (batting_team <> bowling_team),
  CONSTRAINT match_snapshots_chase_check CHECK ((target IS NULL) = (required_runs IS NULL))
);

COMMENT ON TABLE match_snapshots IS
  'Immutable match context exactly as known at a decision point. Never contains future deliveries or outcomes.';

CREATE FUNCTION check_snapshot_statistics_cutoff() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  played_on date;
BEGIN
  SELECT match_date INTO played_on FROM matches WHERE id = NEW.match_id;
  IF NEW.statistics_as_of > played_on THEN
    RAISE EXCEPTION 'snapshot statistics_as_of (%) is after the match date (%): this would leak hindsight',
      NEW.statistics_as_of, played_on
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER match_snapshots_statistics_cutoff
  BEFORE INSERT ON match_snapshots
  FOR EACH ROW EXECUTE FUNCTION check_snapshot_statistics_cutoff();

CREATE TRIGGER match_snapshots_immutable
  BEFORE UPDATE ON match_snapshots
  FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- ── Captain decisions ────────────────────────────────────────────────────────
-- user_id has no foreign key yet: there is no users table in this phase and
-- anonymous demo users have NULL. A FK is added with authentication.
CREATE TABLE captain_decisions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_snapshot_id  uuid NOT NULL REFERENCES match_snapshots (id) ON DELETE RESTRICT,
  user_id            uuid,
  decision_type      text NOT NULL CHECK (decision_type ~ '^[a-z][a-z0-9_]{0,63}$'),
  selected_option    jsonb NOT NULL CHECK (jsonb_typeof(selected_option) = 'object'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  locked_at          timestamptz,
  CONSTRAINT captain_decisions_lock_order_check CHECK (locked_at IS NULL OR locked_at >= created_at)
);

CREATE INDEX captain_decisions_snapshot_idx ON captain_decisions (match_snapshot_id);
CREATE INDEX captain_decisions_user_idx ON captain_decisions (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

CREATE FUNCTION guard_captain_decision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'captain decisions must be inserted unlocked; lock after saving the reason'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'captain decision % is locked and cannot be changed', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.match_snapshot_id IS DISTINCT FROM OLD.match_snapshot_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'match_snapshot_id, user_id and created_at of a captain decision are immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.locked_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM decision_reasons WHERE captain_decision_id = NEW.id) THEN
    RAISE EXCEPTION 'captain decision % cannot be locked without a reason', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ── Decision reasons ─────────────────────────────────────────────────────────
CREATE TABLE decision_reasons (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  captain_decision_id  uuid NOT NULL UNIQUE REFERENCES captain_decisions (id) ON DELETE CASCADE,
  reasoning_text       text NOT NULL
                         CHECK (btrim(reasoning_text) <> '' AND char_length(reasoning_text) <= 4000),
  created_at           timestamptz NOT NULL DEFAULT now()
);

-- The trigger references decision_reasons, so it is created after the table.
CREATE TRIGGER captain_decisions_guard
  BEFORE INSERT OR UPDATE ON captain_decisions
  FOR EACH ROW EXECUTE FUNCTION guard_captain_decision();

-- Shared guard: the parent decision must be locked (evaluations) or
-- unlocked (reasons) for the write to be allowed.
CREATE FUNCTION guard_decision_child() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_locked_at timestamptz;
  require_locked boolean := TG_ARGV[0]::boolean;
BEGIN
  SELECT locked_at INTO parent_locked_at
  FROM captain_decisions WHERE id = NEW.captain_decision_id
  FOR SHARE;

  IF require_locked AND parent_locked_at IS NULL THEN
    RAISE EXCEPTION '% requires a locked captain decision', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  ELSIF NOT require_locked AND parent_locked_at IS NOT NULL THEN
    RAISE EXCEPTION '% cannot be written after the captain decision is locked', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER decision_reasons_guard
  BEFORE INSERT OR UPDATE ON decision_reasons
  FOR EACH ROW EXECUTE FUNCTION guard_decision_child('false');

-- ── AI evaluations ───────────────────────────────────────────────────────────
-- Fixed rubric: four criteria scored 0–25 each; total_score is their sum.
CREATE TABLE ai_evaluations (
  id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  captain_decision_id           uuid NOT NULL UNIQUE REFERENCES captain_decisions (id) ON DELETE CASCADE,
  statistical_reasoning_score   smallint NOT NULL CHECK (statistical_reasoning_score BETWEEN 0 AND 25),
  tactical_understanding_score  smallint NOT NULL CHECK (tactical_understanding_score BETWEEN 0 AND 25),
  risk_assessment_score         smallint NOT NULL CHECK (risk_assessment_score BETWEEN 0 AND 25),
  justification_score           smallint NOT NULL CHECK (justification_score BETWEEN 0 AND 25),
  total_score                   smallint NOT NULL CHECK (total_score BETWEEN 0 AND 100),
  feedback                      text NOT NULL CHECK (btrim(feedback) <> ''),
  strengths                     jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(strengths) = 'array'),
  weaknesses                    jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(weaknesses) = 'array'),
  evaluation_rubric_version     text NOT NULL CHECK (btrim(evaluation_rubric_version) <> ''),
  model                         text NOT NULL CHECK (btrim(model) <> ''),
  evaluated_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_evaluations_total_check CHECK (
    total_score = statistical_reasoning_score + tactical_understanding_score
                  + risk_assessment_score + justification_score
  )
);

CREATE TRIGGER ai_evaluations_require_locked_decision
  BEFORE INSERT ON ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION guard_decision_child('true');

CREATE TRIGGER ai_evaluations_immutable
  BEFORE UPDATE ON ai_evaluations
  FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- ── Actual decisions & outcomes ──────────────────────────────────────────────
-- Kept apart from everything the evaluator can read.
--   revealed_at  first time this record was revealed to a user (NULL = never).
CREATE TABLE actual_decisions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_snapshot_id  uuid NOT NULL UNIQUE REFERENCES match_snapshots (id) ON DELETE RESTRICT,
  actual_decision    jsonb NOT NULL CHECK (jsonb_typeof(actual_decision) = 'object'),
  actual_outcome     jsonb NOT NULL CHECK (jsonb_typeof(actual_outcome) = 'object'),
  source             text NOT NULL CHECK (btrim(source) <> ''),
  created_at         timestamptz NOT NULL DEFAULT now(),
  revealed_at        timestamptz
);

COMMENT ON TABLE actual_decisions IS
  'What the real captain did and what happened. Never part of AI evaluation input; revealed only after evaluation.';

-- ── Evaluation input (the AI coach's only window into the data) ──────────────
-- Joins exactly: locked decision + reason + frozen snapshot + static match
-- facts. Excludes matches.status, deliveries and actual_decisions by design.
CREATE VIEW evaluation_inputs AS
SELECT
  d.id                   AS captain_decision_id,
  d.decision_type,
  d.selected_option,
  d.locked_at,
  r.reasoning_text,
  s.id                   AS match_snapshot_id,
  s.innings,
  s.over_number,
  s.ball_number,
  s.batting_team,
  s.bowling_team,
  s.score,
  s.wickets,
  s.target,
  s.required_runs,
  s.remaining_balls,
  s.available_players,
  s.player_statistics,
  s.statistics_as_of,
  s.snapshot_timestamp,
  s.data_source,
  m.id                   AS match_id,
  m.format,
  m.competition,
  m.season,
  m.venue,
  m.match_date,
  m.team_a,
  m.team_b
FROM captain_decisions d
JOIN decision_reasons r ON r.captain_decision_id = d.id
JOIN match_snapshots s  ON s.id = d.match_snapshot_id
JOIN matches m          ON m.id = s.match_id
WHERE d.locked_at IS NOT NULL;

COMMENT ON VIEW evaluation_inputs IS
  'Sole source of AI evaluation input. Must never join deliveries, actual_decisions or match results.';
