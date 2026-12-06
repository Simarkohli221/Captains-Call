-- Captain Mode: one locked decision per participant per challenge.
--
-- There is still no authentication. The browser generates a random,
-- anonymous participant id (a UUID kept in local storage) and sends it with
-- each request. It is NOT an identity or a security boundary: it only stops the
-- same browser from submitting twice for the same challenge.
--
-- user_id is left untouched: it is reserved for real accounts and will get a
-- foreign key to a users table when authentication is added.

ALTER TABLE captain_decisions ADD COLUMN participant_id uuid;

COMMENT ON COLUMN captain_decisions.participant_id IS
  'Anonymous browser-generated id. Not authentication; used only to prevent duplicate submissions.';

-- At most one decision per (snapshot, participant). Concurrent duplicate
-- submissions fail with unique_violation (23505), which the API reports as 409.
CREATE UNIQUE INDEX captain_decisions_snapshot_participant_key
  ON captain_decisions (match_snapshot_id, participant_id)
  WHERE participant_id IS NOT NULL;
