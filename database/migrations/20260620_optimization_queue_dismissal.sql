ALTER TABLE optimization_jobs
ADD COLUMN IF NOT EXISTS queue_dismissed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_optimization_jobs_visible_queue
ON optimization_jobs(company_id, user_id, status, created_at DESC)
WHERE queue_dismissed_at IS NULL;
