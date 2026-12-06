-- Cricsheet ingestion and statistics engine.
--
-- Every addition below is driven by the actual Cricsheet JSON (data_version
-- 1.3.0) as inspected across 7,154 real T20 files; see docs/data-pipeline.md.

-- ── Match provenance and metadata ────────────────────────────────────────────
ALTER TABLE matches
  ADD COLUMN gender               text CHECK (gender IN ('male', 'female')),
  ADD COLUMN team_type            text CHECK (team_type IN ('international', 'club')),
  ADD COLUMN city                 text,
  ADD COLUMN source_match_type    text,          -- raw info.match_type, e.g. 'T20'
  ADD COLUMN source_dataset       text,          -- Cricsheet archive, e.g. 't20s', 'ipl'
  ADD COLUMN source_file_sha256   text CHECK (source_file_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN source_data_version  text,          -- meta.data_version, e.g. '1.3.0'
  ADD COLUMN source_revision      integer CHECK (source_revision >= 0),  -- meta.revision
  ADD COLUMN source_created       date,          -- meta.created
  ADD COLUMN imported_at          timestamptz;   -- last (re)import of this match

CREATE INDEX matches_source_dataset_idx ON matches (source_dataset);

-- ── Delivery extras breakdown, boundaries and super overs ────────────────────
-- A single delivery can carry several extras types (e.g. a no-ball plus byes),
-- and only wides and no-balls are charged to the bowler, so each type needs its
-- own column. extras_type remains the primary type for compatibility.
ALTER TABLE deliveries
  ADD COLUMN wides          smallint NOT NULL DEFAULT 0 CHECK (wides >= 0),
  ADD COLUMN noballs        smallint NOT NULL DEFAULT 0 CHECK (noballs >= 0),
  ADD COLUMN byes           smallint NOT NULL DEFAULT 0 CHECK (byes >= 0),
  ADD COLUMN legbyes        smallint NOT NULL DEFAULT 0 CHECK (legbyes >= 0),
  ADD COLUMN penalty        smallint NOT NULL DEFAULT 0 CHECK (penalty >= 0),
  -- runs.non_boundary: 4s/6s that were run, not hit to the boundary.
  ADD COLUMN non_boundary   boolean NOT NULL DEFAULT false,
  -- innings[].super_over: excluded from all player statistics.
  ADD COLUMN is_super_over  boolean NOT NULL DEFAULT false;

-- Backfill any pre-existing rows (single extras type) before enforcing the breakdown.
UPDATE deliveries
   SET wides   = CASE WHEN extras_type = 'wides'   THEN extra_runs ELSE 0 END,
       noballs = CASE WHEN extras_type = 'noballs' THEN extra_runs ELSE 0 END,
       byes    = CASE WHEN extras_type = 'byes'    THEN extra_runs ELSE 0 END,
       legbyes = CASE WHEN extras_type = 'legbyes' THEN extra_runs ELSE 0 END,
       penalty = CASE WHEN extras_type = 'penalty' THEN extra_runs ELSE 0 END
 WHERE extra_runs > 0;

ALTER TABLE deliveries
  ADD CONSTRAINT deliveries_extras_breakdown_check
    CHECK (extra_runs = wides + noballs + byes + legbyes + penalty);

-- ── Wickets (a delivery can record more than one) ────────────────────────────
-- Real data contains deliveries with up to 10 wicket entries (e.g. a whole
-- side 'retired out', or 'bowled' plus a 'run out'). deliveries.wicket_kind /
-- dismissed_player_id keep the FIRST entry; this table keeps every entry and
-- is the source for dismissal statistics.
CREATE TABLE delivery_wickets (
  match_id       uuid NOT NULL,
  innings        smallint NOT NULL,
  over_number    smallint NOT NULL,
  ball_number    smallint NOT NULL,
  wicket_number  smallint NOT NULL CHECK (wicket_number >= 1),
  player_out_id  uuid NOT NULL REFERENCES players (id),
  kind           text NOT NULL CHECK (btrim(kind) <> ''),
  PRIMARY KEY (match_id, innings, over_number, ball_number, wicket_number),
  FOREIGN KEY (match_id, innings, over_number, ball_number)
    REFERENCES deliveries (match_id, innings, over_number, ball_number) ON DELETE CASCADE
);

CREATE INDEX delivery_wickets_player_out_idx ON delivery_wickets (player_out_id);

-- ── Match participation (playing squads) ─────────────────────────────────────
-- info.players lists each team's squad (11, or 12–13 with impact/concussion
-- substitutes). Needed to count matches for players who neither batted nor
-- bowled, for recent form, and to trace each player's name as recorded in
-- that match (names change, e.g. 'KH Brunt' → 'KH Sciver-Brunt').
CREATE TABLE match_players (
  match_id     uuid NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  player_id    uuid NOT NULL REFERENCES players (id),
  team         text NOT NULL CHECK (btrim(team) <> ''),
  source_name  text NOT NULL CHECK (btrim(source_name) <> ''),
  PRIMARY KEY (match_id, player_id)
);

CREATE INDEX match_players_player_idx ON match_players (player_id);

-- ── Derived statistics ───────────────────────────────────────────────────────
ALTER TABLE player_statistics
  ADD COLUMN bowling_innings            integer NOT NULL DEFAULT 0 CHECK (bowling_innings >= 0),
  ADD COLUMN dot_balls                  integer NOT NULL DEFAULT 0 CHECK (dot_balls >= 0),
  ADD COLUMN bowling_strike_rate        numeric(8, 2) CHECK (bowling_strike_rate >= 0),
  ADD COLUMN boundary_percentage        numeric(5, 2) CHECK (boundary_percentage BETWEEN 0 AND 100),
  ADD COLUMN death_balls_bowled         integer NOT NULL DEFAULT 0 CHECK (death_balls_bowled >= 0),
  ADD COLUMN death_runs_conceded        integer NOT NULL DEFAULT 0 CHECK (death_runs_conceded >= 0),
  ADD COLUMN death_wickets              integer NOT NULL DEFAULT 0 CHECK (death_wickets >= 0),
  ADD COLUMN death_dot_balls            integer NOT NULL DEFAULT 0 CHECK (death_dot_balls >= 0),
  ADD COLUMN death_economy              numeric(6, 2) CHECK (death_economy >= 0),
  ADD COLUMN death_dot_ball_percentage  numeric(5, 2) CHECK (death_dot_ball_percentage BETWEEN 0 AND 100),
  ADD COLUMN recent_form                jsonb CHECK (recent_form IS NULL OR jsonb_typeof(recent_form) = 'object'),
  ADD COLUMN first_match_date           date,
  ADD COLUMN last_match_date            date;

-- Batter-versus-bowler aggregates. Ratios are NULL when undefined.
--   balls_faced    deliveries faced by the batter (wides excluded)
--   legal_balls    deliveries counted against the bowler's over (no wides/no-balls)
--   runs_conceded  runs charged to the bowler (batter runs + wides + no-balls)
--   dismissals     bowler-credited dismissals of this batter by this bowler
CREATE TABLE player_matchups (
  batter_id      uuid NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  bowler_id      uuid NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  format         text NOT NULL CHECK (format IN ('t20', 'odi', 'test', 'other')),
  deliveries     integer NOT NULL CHECK (deliveries >= 0),
  balls_faced    integer NOT NULL CHECK (balls_faced >= 0),
  legal_balls    integer NOT NULL CHECK (legal_balls >= 0),
  runs           integer NOT NULL CHECK (runs >= 0),
  runs_conceded  integer NOT NULL CHECK (runs_conceded >= 0),
  dismissals     integer NOT NULL CHECK (dismissals >= 0),
  dot_balls      integer NOT NULL CHECK (dot_balls >= 0),
  fours          integer NOT NULL CHECK (fours >= 0),
  sixes          integer NOT NULL CHECK (sixes >= 0),
  strike_rate    numeric(8, 2) CHECK (strike_rate >= 0),
  economy        numeric(6, 2) CHECK (economy >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batter_id, bowler_id, format),
  CONSTRAINT player_matchups_distinct_players_check CHECK (batter_id <> bowler_id)
);

CREATE INDEX player_matchups_bowler_idx ON player_matchups (bowler_id, format);
