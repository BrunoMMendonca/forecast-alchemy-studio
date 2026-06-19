import { pgPool } from './db.js';

const number = value => Number(value || 0);

export async function collectOperationalMetrics(queryable = pgPool) {
  const leaseTimeoutMs = Math.max(
    60000,
    Number(process.env.OPTIMIZATION_LEASE_TIMEOUT_MS || 900000)
  );
  const workerStaleMs = Math.max(
    15000,
    Number(process.env.MONITORING_WORKER_STALE_MS || 45000)
  );
  const [jobs, workers] = await Promise.all([
    queryable.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::integer AS pending,
         COUNT(*) FILTER (WHERE status = 'running')::integer AS running,
         COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed,
         COUNT(*) FILTER (WHERE status = 'failed')::integer AS failed,
         COUNT(*) FILTER (WHERE status = 'cancelled')::integer AS cancelled,
         COUNT(*) FILTER (WHERE status = 'skipped')::integer AS skipped,
         COALESCE(
           EXTRACT(EPOCH FROM (
             CURRENT_TIMESTAMP - MIN(created_at) FILTER (WHERE status = 'pending')
           )),
           0
         )::double precision AS oldest_pending_seconds,
         COUNT(*) FILTER (
           WHERE status = 'running'
             AND updated_at < CURRENT_TIMESTAMP - ($1::double precision * INTERVAL '1 millisecond')
         )::integer AS stale_leases,
         COALESCE(MAX(
           EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - COALESCE(started_at, created_at)))
         ) FILTER (WHERE status = 'running'), 0)::double precision
           AS max_running_seconds,
         COALESCE(AVG(
           EXTRACT(EPOCH FROM (completed_at - COALESCE(started_at, created_at)))
         ) FILTER (
           WHERE status = 'completed'
             AND completed_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
         ), 0)::double precision AS average_runtime_seconds,
         COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (
           ORDER BY EXTRACT(EPOCH FROM (completed_at - COALESCE(started_at, created_at)))
         ) FILTER (
           WHERE status = 'completed'
             AND completed_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
         ), 0)::double precision AS p95_runtime_seconds,
         COUNT(*) FILTER (
           WHERE status = 'failed'
             AND updated_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'
         )::integer AS failed_last_hour,
         COUNT(*) FILTER (
           WHERE status IN ('completed', 'failed')
             AND updated_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'
         )::integer AS terminal_last_hour
       FROM optimization_jobs`,
      [leaseTimeoutMs]
    ),
    queryable.query(
      `SELECT
         COUNT(*) FILTER (
           WHERE last_seen_at >= CURRENT_TIMESTAMP
             - ($1::double precision * INTERVAL '1 millisecond')
         )::integer AS fresh_workers,
         COUNT(*) FILTER (
           WHERE last_seen_at < CURRENT_TIMESTAMP
             - ($1::double precision * INTERVAL '1 millisecond')
         )::integer AS stale_workers,
         COALESCE(SUM(concurrency_limit) FILTER (
           WHERE last_seen_at >= CURRENT_TIMESTAMP
             - ($1::double precision * INTERVAL '1 millisecond')
         ), 0)::integer AS concurrency_limit,
         COALESCE(SUM(active_jobs) FILTER (
           WHERE last_seen_at >= CURRENT_TIMESTAMP
             - ($1::double precision * INTERVAL '1 millisecond')
         ), 0)::integer AS active_jobs,
         COALESCE(SUM(memory_rss_bytes) FILTER (
           WHERE last_seen_at >= CURRENT_TIMESTAMP
             - ($1::double precision * INTERVAL '1 millisecond')
         ), 0)::bigint AS memory_rss_bytes
       FROM optimization_worker_heartbeats`,
      [workerStaleMs]
    )
  ]);
  const job = jobs.rows[0];
  const worker = workers.rows[0];
  const failedRatio = number(job.terminal_last_hour) > 0
    ? number(job.failed_last_hour) / number(job.terminal_last_hour)
    : 0;
  const queueDepth = {
    pending: number(job.pending),
    running: number(job.running),
    completed: number(job.completed),
    failed: number(job.failed),
    cancelled: number(job.cancelled),
    skipped: number(job.skipped),
  };
  const ready = number(worker.fresh_workers) > 0
    || (queueDepth.pending === 0 && queueDepth.running === 0);
  return {
    queueDepth,
    oldestPendingSeconds: number(job.oldest_pending_seconds),
    staleLeases: number(job.stale_leases),
    maxRunningSeconds: number(job.max_running_seconds),
    averageRuntimeSeconds: number(job.average_runtime_seconds),
    p95RuntimeSeconds: number(job.p95_runtime_seconds),
    failedRatioLastHour: failedRatio,
    workers: {
      fresh: number(worker.fresh_workers),
      stale: number(worker.stale_workers),
      concurrencyLimit: number(worker.concurrency_limit),
      activeJobs: number(worker.active_jobs),
      memoryRssBytes: number(worker.memory_rss_bytes),
    },
    apiMemoryRssBytes: process.memoryUsage().rss,
    ready,
    collectedAt: new Date().toISOString(),
  };
}

export function renderPrometheusMetrics(metrics) {
  const lines = [
    '# HELP forecast_queue_depth Optimization jobs by current status.',
    '# TYPE forecast_queue_depth gauge',
  ];
  for (const [status, value] of Object.entries(metrics.queueDepth)) {
    lines.push(`forecast_queue_depth{status="${status}"} ${value}`);
  }
  lines.push(
    '# HELP forecast_queue_oldest_pending_seconds Age of the oldest pending job.',
    '# TYPE forecast_queue_oldest_pending_seconds gauge',
    `forecast_queue_oldest_pending_seconds ${metrics.oldestPendingSeconds}`,
    '# HELP forecast_stale_leases Running jobs whose heartbeat exceeded the lease timeout.',
    '# TYPE forecast_stale_leases gauge',
    `forecast_stale_leases ${metrics.staleLeases}`,
    '# HELP forecast_job_runtime_seconds Runtime summaries for completed and running jobs.',
    '# TYPE forecast_job_runtime_seconds gauge',
    `forecast_job_runtime_seconds{stat="average_24h"} ${metrics.averageRuntimeSeconds}`,
    `forecast_job_runtime_seconds{stat="p95_24h"} ${metrics.p95RuntimeSeconds}`,
    `forecast_job_runtime_seconds{stat="max_running"} ${metrics.maxRunningSeconds}`,
    '# HELP forecast_jobs_failed_ratio_1h Failed share of terminal jobs during the last hour.',
    '# TYPE forecast_jobs_failed_ratio_1h gauge',
    `forecast_jobs_failed_ratio_1h ${metrics.failedRatioLastHour}`,
    '# HELP forecast_worker_count Worker heartbeat count by freshness.',
    '# TYPE forecast_worker_count gauge',
    `forecast_worker_count{state="fresh"} ${metrics.workers.fresh}`,
    `forecast_worker_count{state="stale"} ${metrics.workers.stale}`,
    '# HELP forecast_worker_concurrency_limit Total advertised concurrency from fresh workers.',
    '# TYPE forecast_worker_concurrency_limit gauge',
    `forecast_worker_concurrency_limit ${metrics.workers.concurrencyLimit}`,
    '# HELP forecast_worker_active_jobs Active jobs reported by fresh workers.',
    '# TYPE forecast_worker_active_jobs gauge',
    `forecast_worker_active_jobs ${metrics.workers.activeJobs}`,
    '# HELP forecast_worker_memory_rss_bytes Resident memory reported by fresh workers.',
    '# TYPE forecast_worker_memory_rss_bytes gauge',
    `forecast_worker_memory_rss_bytes ${metrics.workers.memoryRssBytes}`,
    '# HELP forecast_api_memory_rss_bytes API process resident memory.',
    '# TYPE forecast_api_memory_rss_bytes gauge',
    `forecast_api_memory_rss_bytes ${metrics.apiMemoryRssBytes}`,
    '# HELP forecast_readiness Whether the optimization service can accept work.',
    '# TYPE forecast_readiness gauge',
    `forecast_readiness ${metrics.ready ? 1 : 0}`,
    ''
  );
  return lines.join('\n');
}
