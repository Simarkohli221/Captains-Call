-- Historical cricket data (populated by the Cricsheet data pipeline).
-- These tables are the deterministic source for every statistic shown to users
-- or passed to the AI coach. Nothing here is written by the LLM.

-- ── Players ──────────────────────────────────────────────────────────────────
CREATE TABLE players (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Cricsheet registry identifier (or another provider's id). Nullable for
  -- manually created players; NULLs do not collide under UNIQUE.
  external_id    text UNIQUE,
  name           text NOT NULL CHECK (btrim(name) <> ''),
  country        text,
  playing_role   text CHECK (playing_role IN ('batter', 'bowler', 'all_rounder', 'wicket_keeper')),
  batting_style  text,
  bowling_style  text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX players_name_idx ON players (lower(name));

CREATE TRIGGER players_set_updated_at
  BEFORE UPDATE ON players
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Matches ──────────────────────────────────────────────────────────────────
-- Deliberately holds no result/winner column: outcomes live only in
-- actual_decisions so they can never leak into an evaluation input.
CREATE TABLE matches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id  text NOT NULL,
  data_source  text NOT NULL CHECK (data_source IN ('cricsheet', 'cricketdata', 'manual')),
  format       text NOT NULL CHECK (format IN ('t20', 'odi', 'test', 'other')),
  competition  text,
  season       text,                         -- Cricsheet seasons may be '2023/24'
  venue        text,
  match_date   date NOT NULL,
  team_a       text NOT NULL CHECK (btrim(team_a) <> ''),
  team_b       text NOT NULL CHECK (btrim(team_b) <> ''),
  status       text NOT NULL DEFAULT 'completed'
                 CHECK (status IN ('scheduled', 'live', 'completed', 'abandoned', 'no_result')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT matches_source_external_id_key UNIQUE (data_source, external_id),
  CONSTRAINT matches_distinct_teams_check CHECK (team_a <> team_b)
);

CREATE INDEX matches_match_date_idx ON matches (match_date DESC);
CREATE INDEX matches_format_competition_idx ON matches (format, competition);

CREATE TRIGGER matches_set_updated_at
  BEFORE UPDATE ON matches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Deliveries (ball-by-ball) ────────────────────────────────────────────────
-- High-volume table: bigint identity key instead of UUID.
--   over_number  0-based, as in Cricsheet (over 0 = the first over).
--   ball_number  1-based sequence of deliveries within the over, INCLUDING
--                wides/no-balls, so it is unique even for 7+ ball overs.
CREATE TABLE deliveries (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id             uuid NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  innings              smallint NOT NULL CHECK (innings >= 1),
  over_number          smallint NOT NULL CHECK (over_number >= 0),
  ball_number          smallint NOT NULL CHECK (ball_number >= 1),
  batting_team         text NOT NULL,
  bowling_team         text NOT NULL,
  batter_id            uuid NOT NULL REFERENCES players (id),
  bowler_id            uuid NOT NULL REFERENCES players (id),
  non_striker_id       uuid NOT NULL REFERENCES players (id),
  batter_runs          smallint NOT NULL DEFAULT 0 CHECK (batter_runs >= 0),
  extra_runs           smallint NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  total_runs           smallint GENERATED ALWAYS AS (batter_runs + extra_runs) STORED,
  extras_type          text CHECK (extras_type IN ('wides', 'noballs', 'byes', 'legbyes', 'penalty')),
  is_wicket            boolean NOT NULL DEFAULT false,
  wicket_kind          text,
  dismissed_player_id  uuid REFERENCES players (id),
  CONSTRAINT deliveries_position_key UNIQUE (match_id, innings, over_number, ball_number),
  CONSTRAINT deliveries_teams_check CHECK (batting_team <> bowling_team),
  CONSTRAINT deliveries_extras_check CHECK (extra_runs = 0 OR extras_type IS NOT NULL),
  CONSTRAINT deliveries_wicket_check CHECK (
    (is_wicket AND wicket_kind IS NOT NULL)
    OR (NOT is_wicket AND wicket_kind IS NULL AND dismissed_player_id IS NULL)
  )
);

-- Batter-vs-bowler matchups and per-player aggregates.
CREATE INDEX deliveries_batter_bowler_idx ON deliveries (batter_id, bowler_id);
CREATE INDEX deliveries_bowler_idx ON deliveries (bowler_id);

-- ── Player statistics (pre-computed aggregates) ──────────────────────────────
-- Raw counts are stored alongside derived ratios so every ratio is
-- reproducible and auditable. Ratios are NULL when undefined (division by 0).
--   innings              batting innings
--   dot_ball_percentage  bowling: share of legal deliveries conceding 0 runs
CREATE TABLE player_statistics (
  player_id            uuid NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  format               text NOT NULL CHECK (format IN ('t20', 'odi', 'test', 'other')),
  matches              integer NOT NULL DEFAULT 0 CHECK (matches >= 0),
  innings              integer NOT NULL DEFAULT 0 CHECK (innings >= 0),
  runs                 integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  balls_faced          integer NOT NULL DEFAULT 0 CHECK (balls_faced >= 0),
  dismissals           integer NOT NULL DEFAULT 0 CHECK (dismissals >= 0),
  fours                integer NOT NULL DEFAULT 0 CHECK (fours >= 0),
  sixes                integer NOT NULL DEFAULT 0 CHECK (sixes >= 0),
  wickets              integer NOT NULL DEFAULT 0 CHECK (wickets >= 0),
  balls_bowled         integer NOT NULL DEFAULT 0 CHECK (balls_bowled >= 0),
  runs_conceded        integer NOT NULL DEFAULT 0 CHECK (runs_conceded >= 0),
  batting_average      numeric(8, 2) CHECK (batting_average >= 0),
  strike_rate          numeric(8, 2) CHECK (strike_rate >= 0),
  bowling_average      numeric(8, 2) CHECK (bowling_average >= 0),
  economy              numeric(6, 2) CHECK (economy >= 0),
  dot_ball_percentage  numeric(5, 2) CHECK (dot_ball_percentage BETWEEN 0 AND 100),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, format)
);

CREATE TRIGGER player_statistics_set_updated_at
  BEFORE UPDATE ON player_statistics
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
