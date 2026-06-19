-- Additive optimization-result compatibility migration.
-- Version 0 rows are historical/legacy and remain untouched.
-- Version 1 rows use the canonical evaluator and reproducibility snapshot.
ALTER TABLE optimization_results
    ADD COLUMN IF NOT EXISTS evaluation_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE optimization_results
    ADD COLUMN IF NOT EXISTS evaluation_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE optimization_results
    ADD COLUMN IF NOT EXISTS evaluation_kind TEXT NOT NULL DEFAULT 'legacy';

UPDATE optimization_results
SET evaluation_version = 1,
    evaluation_kind = 'canonical'
WHERE evaluation_snapshot -> 'canonicalSeries' IS NOT NULL
  AND COALESCE(evaluation_version, 0) < 1;

UPDATE optimization_results
SET evaluation_version = 0,
    evaluation_kind = 'legacy'
WHERE evaluation_snapshot -> 'canonicalSeries' IS NULL
  AND (
    evaluation_version IS DISTINCT FROM 0
    OR evaluation_kind IS DISTINCT FROM 'legacy'
  );
