-- Cricket IQ (Phase 8): per-participant lookups of locked decisions.
--
-- Index only: no table, column, constraint or trigger changes, and no data is
-- touched. The existing unique index (match_snapshot_id, participant_id) leads
-- with the snapshot, so it cannot serve "all decisions of one participant".
CREATE INDEX captain_decisions_participant_locked_idx
  ON captain_decisions (participant_id, locked_at)
  WHERE participant_id IS NOT NULL;
