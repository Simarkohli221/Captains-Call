DROP TABLE IF EXISTS player_matchups;

ALTER TABLE player_statistics
  DROP COLUMN IF EXISTS last_match_date,
  DROP COLUMN IF EXISTS first_match_date,
  DROP COLUMN IF EXISTS recent_form,
  DROP COLUMN IF EXISTS death_dot_ball_percentage,
  DROP COLUMN IF EXISTS death_economy,
  DROP COLUMN IF EXISTS death_dot_balls,
  DROP COLUMN IF EXISTS death_wickets,
  DROP COLUMN IF EXISTS death_runs_conceded,
  DROP COLUMN IF EXISTS death_balls_bowled,
  DROP COLUMN IF EXISTS boundary_percentage,
  DROP COLUMN IF EXISTS bowling_strike_rate,
  DROP COLUMN IF EXISTS dot_balls,
  DROP COLUMN IF EXISTS bowling_innings;

DROP TABLE IF EXISTS match_players;
DROP TABLE IF EXISTS delivery_wickets;

ALTER TABLE deliveries
  DROP CONSTRAINT IF EXISTS deliveries_extras_breakdown_check,
  DROP COLUMN IF EXISTS is_super_over,
  DROP COLUMN IF EXISTS non_boundary,
  DROP COLUMN IF EXISTS penalty,
  DROP COLUMN IF EXISTS legbyes,
  DROP COLUMN IF EXISTS byes,
  DROP COLUMN IF EXISTS noballs,
  DROP COLUMN IF EXISTS wides;

DROP INDEX IF EXISTS matches_source_dataset_idx;

ALTER TABLE matches
  DROP COLUMN IF EXISTS imported_at,
  DROP COLUMN IF EXISTS source_created,
  DROP COLUMN IF EXISTS source_revision,
  DROP COLUMN IF EXISTS source_data_version,
  DROP COLUMN IF EXISTS source_file_sha256,
  DROP COLUMN IF EXISTS source_dataset,
  DROP COLUMN IF EXISTS source_match_type,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS team_type,
  DROP COLUMN IF EXISTS gender;
