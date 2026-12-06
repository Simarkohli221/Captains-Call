ALTER TABLE ai_evaluations
  DROP COLUMN context_sha256,
  DROP COLUMN reasoning_quality,
  DROP COLUMN evidence,
  DROP COLUMN missed_factors;
