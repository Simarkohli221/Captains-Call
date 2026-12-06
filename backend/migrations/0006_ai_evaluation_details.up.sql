-- AI Reasoning Coach (Phase 6): the structured parts of an evaluation that the
-- original ai_evaluations table has no columns for.
--
-- Existing columns keep their meaning:
--   feedback    the overall summary
--   strengths   what the reasoning got right
--   weaknesses  how the reasoning could improve ("improvements" in the API)
--
-- New columns (nullable or defaulted, so the migration is valid on any data):
--   missed_factors     important factors the user did not consider
--   evidence           [{claim, source, interpretation}], each citing a field of
--                      the evaluation context
--   reasoning_quality  strong | good | developing | weak, derived from the total
--   context_sha256     SHA-256 of the exact context sent to the model, so an
--                      evaluation can be audited against its input
--
-- ALTER TABLE does not fire the ai_evaluations_immutable trigger; stored
-- evaluations stay immutable.

ALTER TABLE ai_evaluations
  ADD COLUMN missed_factors jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT ai_evaluations_missed_factors_check CHECK (jsonb_typeof(missed_factors) = 'array'),
  ADD COLUMN evidence jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT ai_evaluations_evidence_check CHECK (jsonb_typeof(evidence) = 'array'),
  ADD COLUMN reasoning_quality text
    CONSTRAINT ai_evaluations_reasoning_quality_check
      CHECK (reasoning_quality IN ('strong', 'good', 'developing', 'weak')),
  ADD COLUMN context_sha256 text
    CONSTRAINT ai_evaluations_context_sha256_check CHECK (context_sha256 ~ '^[0-9a-f]{64}$');
