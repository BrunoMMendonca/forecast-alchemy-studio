import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pgPool } from '../src/backend/db.js';
import {
  collectOperationalMetrics,
  renderPrometheusMetrics,
} from '../src/backend/monitoring.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
const client = await pgPool.connect();

try {
  await client.query('BEGIN');
  await client.query(`SET LOCAL session_replication_role = 'replica'`);
  const jobs = await client.query(
    `SELECT id FROM optimization_jobs ORDER BY id DESC LIMIT 2`
  );
  assert.equal(jobs.rows.length, 2, 'Monitoring test requires two optimization jobs.');
  await client.query(
    `UPDATE optimization_jobs
     SET status = 'running',
         started_at = CURRENT_TIMESTAMP - INTERVAL '40 minutes',
         updated_at = CURRENT_TIMESTAMP - INTERVAL '20 minutes'
     WHERE id = $1`,
    [jobs.rows[0].id]
  );
  await client.query(
    `UPDATE optimization_jobs
     SET status = 'pending',
         created_at = CURRENT_TIMESTAMP - INTERVAL '20 minutes',
         updated_at = CURRENT_TIMESTAMP - INTERVAL '20 minutes'
     WHERE id = $1`,
    [jobs.rows[1].id]
  );
  await client.query(
    `INSERT INTO optimization_worker_heartbeats (
       worker_id, hostname, process_id, concurrency_limit, active_jobs,
       memory_rss_bytes, last_seen_at
     ) VALUES ('monitoring-test', 'test-host', 1, 3, 1, 1048576, CURRENT_TIMESTAMP)
     ON CONFLICT (worker_id)
     DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP,
                   concurrency_limit = 3,
                   active_jobs = 1,
                   memory_rss_bytes = 1048576`
  );

  const metrics = await collectOperationalMetrics(client);
  assert(metrics.queueDepth.pending >= 1);
  assert(metrics.queueDepth.running >= 1);
  assert(metrics.oldestPendingSeconds >= 1100);
  assert(metrics.staleLeases >= 1);
  assert(metrics.maxRunningSeconds >= 2300);
  assert(metrics.workers.fresh >= 1);
  assert(metrics.workers.concurrencyLimit >= 3);
  assert(metrics.workers.activeJobs >= 1);
  assert(metrics.apiMemoryRssBytes > 0);
  const prometheus = renderPrometheusMetrics(metrics);
  for (const metric of [
    'forecast_queue_depth',
    'forecast_queue_oldest_pending_seconds',
    'forecast_stale_leases',
    'forecast_job_runtime_seconds',
    'forecast_jobs_failed_ratio_1h',
    'forecast_worker_count',
    'forecast_worker_concurrency_limit',
    'forecast_worker_active_jobs',
    'forecast_worker_memory_rss_bytes',
    'forecast_api_memory_rss_bytes',
    'forecast_readiness',
  ]) {
    assert.match(prometheus, new RegExp(`\\b${metric}\\b`));
  }
  await client.query('ROLLBACK');

  const liveResponse = await fetch(`${baseUrl}/health/live`);
  assert.equal(liveResponse.status, 200);
  assert.equal((await liveResponse.json()).status, 'alive');

  const readyResponse = await fetch(`${baseUrl}/health/ready`);
  assert.equal(readyResponse.status, 200);
  assert.equal((await readyResponse.json()).status, 'ready');

  const monitoringToken = process.env.MONITORING_BEARER_TOKEN;
  assert(monitoringToken, 'MONITORING_BEARER_TOKEN is required for the metrics test.');
  const deniedMetricsResponse = await fetch(`${baseUrl}/metrics`);
  assert.equal(deniedMetricsResponse.status, 401);
  const metricsResponse = await fetch(`${baseUrl}/metrics`, {
    headers: { Authorization: `Bearer ${monitoringToken}` },
  });
  assert.equal(metricsResponse.status, 200);
  assert.match(metricsResponse.headers.get('content-type') || '', /text\/plain/);
  assert.match(await metricsResponse.text(), /forecast_queue_depth/);

  const alerts = fs.readFileSync(
    path.join(root, 'ops', 'prometheus', 'forecast-alchemy-alerts.yml'),
    'utf8'
  );
  for (const alert of [
    'ForecastOptimizationFailureRateHigh',
    'ForecastQueueOldestJobTooOld',
    'ForecastWorkerLeaseStale',
    'ForecastWorkerMemoryPressure',
    'ForecastWorkersUnavailable',
  ]) {
    assert.match(alerts, new RegExp(`alert:\\s*${alert}`));
  }

  console.log('Operational monitoring, readiness, metrics, and alert checks passed.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  client.release();
  await pgPool.end();
}
