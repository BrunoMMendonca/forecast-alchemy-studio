-- Eligibility rejections are terminal queue outcomes, not worker failures.
UPDATE optimization_jobs
SET status = 'skipped',
    progress = 100,
    completed_at = COALESCE(completed_at, updated_at, CURRENT_TIMESTAMP),
    updated_at = CURRENT_TIMESTAMP,
    payload = jsonb_set(
      COALESCE(payload, '{}'::jsonb),
      '{eligibility}',
      jsonb_build_object(
        'eligible', false,
        'reason', 'insufficient_observations',
        'explanation', error
      ),
      true
    )
WHERE status = 'failed'
  AND error LIKE 'No models are compatible with the available data%'
  AND NOT EXISTS (
    SELECT 1
    FROM optimization_results
    WHERE optimization_results.job_id = optimization_jobs.id
  );
