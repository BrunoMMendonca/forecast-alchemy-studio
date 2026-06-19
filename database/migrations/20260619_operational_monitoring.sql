CREATE TABLE IF NOT EXISTS optimization_worker_heartbeats (
  worker_id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  process_id INTEGER NOT NULL,
  concurrency_limit INTEGER NOT NULL CHECK (concurrency_limit > 0),
  active_jobs INTEGER NOT NULL DEFAULT 0 CHECK (active_jobs >= 0),
  memory_rss_bytes BIGINT NOT NULL DEFAULT 0 CHECK (memory_rss_bytes >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_worker_heartbeats_last_seen
  ON optimization_worker_heartbeats(last_seen_at);
