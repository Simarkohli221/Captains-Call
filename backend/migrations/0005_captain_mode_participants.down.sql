DROP INDEX IF EXISTS captain_decisions_snapshot_participant_key;
ALTER TABLE captain_decisions DROP COLUMN IF EXISTS participant_id;
