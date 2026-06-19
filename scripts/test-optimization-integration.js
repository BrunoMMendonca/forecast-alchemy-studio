import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pgPool, getTimeSeriesData } from '../src/backend/db.js';
import { OptimizationWorker } from '../src/backend/worker.js';
import {
  applyCleaningSnapshot,
  canonicalizeTimeSeries
} from '../src/backend/optimization/TimeSeriesCanonicalizer.js';

const scopeResult = await pgPool.query(`
  SELECT
    fcz.id AS cycle_zone_id,
    fcz.company_id,
    fcz.sop_cycle_id,
    fcz.sales_zone_id,
    fcz.dataset_version_id AS dataset_id,
    fcz.status AS original_zone_status,
    d.metadata,
    tsd.sku_code
  FROM forecast_cycle_zones fcz
  JOIN sop_cycles cycle ON cycle.id = fcz.sop_cycle_id
  JOIN datasets d ON d.id = fcz.dataset_version_id
  JOIN time_series_data tsd ON tsd.dataset_id = d.id
  WHERE cycle.status IN ('draft', 'active')
    AND fcz.status NOT IN ('excluded', 'finalized')
  GROUP BY fcz.id, d.id, tsd.sku_code
  HAVING COUNT(*) >= 5
  ORDER BY fcz.id, tsd.sku_code
  LIMIT 1
`);
assert.equal(scopeResult.rows.length, 1, 'Integration fixture requires an active cycle-zone dataset.');

const scope = scopeResult.rows[0];
const frequency = scope.metadata?.summary?.frequency || 'monthly';
const seasonalPeriods = { daily: 7, weekly: 52, monthly: 12, quarterly: 4, yearly: 1 };
const sourceRows = await getTimeSeriesData(scope.dataset_id, scope.sku_code);
const firstDate = String(sourceRows[0].date);
const originalValue = Number(sourceRows[0].value);
const frozenValue = originalValue + 137;
const mutableValue = originalValue + 9137;
const cleaningSnapshot = {
  version: 1,
  datasetVersionId: Number(scope.dataset_id),
  activeCorrections: {
    [scope.sku_code]: {
      [firstDate]: {
        correctedValue: frozenValue,
        note: 'optimization integration frozen-input fixture'
      }
    }
  }
};
const cleaningSnapshotHash = crypto
  .createHash('sha256')
  .update(JSON.stringify(cleaningSnapshot))
  .digest('hex');
const payload = {
  sku: scope.sku_code,
  modelTypes: ['linear-trend'],
  requestedModelId: 'linear_trend',
  optimizationType: 'grid',
  datasetId: Number(scope.dataset_id),
  cycleId: Number(scope.sop_cycle_id),
  salesZoneId: Number(scope.sales_zone_id),
  cycleZoneId: Number(scope.cycle_zone_id),
  metricWeights: { mape: 0.4, rmse: 0.3, mae: 0.2, accuracy: 0.1 },
  frequency,
  seasonalPeriod: seasonalPeriods[frequency] || 12,
  cleaningRevision: 77,
  cleaningSnapshotHash,
  cleaningSnapshot,
  cycleConfiguration: { integrationFixture: true }
};

const originalDatasetMetadata = scope.metadata || {};
const jobIds = [];
const createJob = async (reason) => {
  const jobOptimizationId = crypto.randomUUID();
  const jobOptimizationHash = crypto.randomUUID().replaceAll('-', '');
  const inserted = await pgPool.query(
    `INSERT INTO optimization_jobs (
       company_id, user_id, sku_code, dataset_id, sop_cycle_id, sales_zone_id,
       cycle_zone_id, method, payload, reason, batch_id, status, progress,
       optimization_id, optimization_hash
     )
     SELECT $1, user_id, $2, $3, $4, $5, $6, 'grid', $7,
            $8, $9, 'running', 0, $9, $10
     FROM optimization_jobs
     WHERE company_id = $1
     ORDER BY id DESC
     LIMIT 1
     RETURNING *`,
    [
      scope.company_id,
      scope.sku_code,
      scope.dataset_id,
      scope.sop_cycle_id,
      scope.sales_zone_id,
      scope.cycle_zone_id,
      payload,
      reason,
      jobOptimizationId,
      jobOptimizationHash
    ]
  );
  assert.equal(inserted.rows.length, 1, 'Integration fixture requires an existing company user.');
  jobIds.push(inserted.rows[0].id);
  return inserted.rows[0];
};
try {
  const mutableMetadata = structuredClone(originalDatasetMetadata);
  mutableMetadata.cleaningMetadata = structuredClone(cleaningSnapshot);
  mutableMetadata.cleaningMetadata.activeCorrections[scope.sku_code][firstDate].correctedValue = mutableValue;
  await pgPool.query('UPDATE datasets SET metadata = $1 WHERE id = $2', [
    mutableMetadata,
    scope.dataset_id
  ]);

  const job = await createJob('optimization_integration_fixture');
  const jobId = job.id;

  const worker = new OptimizationWorker();
  await worker.processJob(job);

  const completed = await pgPool.query(
    `SELECT job.status, job.error, result.evaluation_snapshot, result.scores
     FROM optimization_jobs job
     JOIN optimization_results result ON result.job_id = job.id
     WHERE job.id = $1`,
    [jobId]
  );
  assert.equal(completed.rows[0].status, 'completed');
  assert.equal(completed.rows[0].error, null);
  assert.equal(completed.rows[0].evaluation_snapshot.cleaningRevision, 77);
  assert.equal(
    completed.rows[0].evaluation_snapshot.cleaningSnapshotHash,
    cleaningSnapshotHash
  );
  assert.equal(completed.rows[0].evaluation_snapshot.evaluationConfig.horizon, 3);
  assert.equal(
    completed.rows[0].evaluation_snapshot.evaluationPlans['linear-trend'].final.length,
    1
  );
  const persistedDiagnostics =
    completed.rows[0].evaluation_snapshot.diagnostics.models['linear-trend'];
  assert.equal(persistedDiagnostics.available, true);
  assert.equal(persistedDiagnostics.source, 'canonical_final_backtest');
  assert.equal(persistedDiagnostics.folds.length, 1);
  assert.equal(persistedDiagnostics.residuals.length, 3);
  assert(Number.isFinite(persistedDiagnostics.metrics.bias));
  assert(Number.isFinite(persistedDiagnostics.intervalCalibration.coverage));
  assert.equal(completed.rows[0].evaluation_snapshot.reproducibility.contractVersion, 1);
  assert.equal(
    completed.rows[0].evaluation_snapshot.reproducibility.artifactFormat,
    'forecast-alchemy-model/v1'
  );
  assert.equal(
    completed.rows[0].evaluation_snapshot.reproducibility.artifactReference.artifacts.length,
    1
  );
  assert.equal(
    completed.rows[0].evaluation_snapshot.reproducibility.artifactReference.inline,
    false
  );
  const artifactReference =
    completed.rows[0].evaluation_snapshot.reproducibility.artifactReference.artifacts[0];
  assert.equal(artifactReference.companyId, scope.company_id);
  assert.equal(artifactReference.checksumAlgorithm, 'sha256');
  assert(artifactReference.sizeBytes > 0);
  assert.equal(artifactReference.lineage.jobId, jobId);
  assert.equal(artifactReference.state, undefined);
  assert.equal(completed.rows[0].scores.filter(score => score.isParameterWinner).length, 1);
  assert.equal(
    completed.rows[0].scores.find(score => score.isParameterWinner).evaluationStage,
    'final'
  );

  const modelRows = sourceRows.map(row => ({
    'Material Code': row.sku_code,
    Date: row.date,
    Sales: row.value
  }));
  const expectedFrozenHash = canonicalizeTimeSeries(
    applyCleaningSnapshot(modelRows, cleaningSnapshot),
    { frequency }
  ).snapshot.seriesHash;
  const mutableSnapshot = structuredClone(cleaningSnapshot);
  mutableSnapshot.activeCorrections[scope.sku_code][firstDate].correctedValue = mutableValue;
  const mutableHash = canonicalizeTimeSeries(
    applyCleaningSnapshot(modelRows, mutableSnapshot),
    { frequency }
  ).snapshot.seriesHash;
  const persistedHash = completed.rows[0].evaluation_snapshot.canonicalSeries.seriesHash;
  assert.equal(persistedHash, expectedFrozenHash);
  assert.notEqual(persistedHash, mutableHash);

  const forecasts = await pgPool.query(
    'SELECT predictions FROM forecasts WHERE job_id = $1',
    [jobId]
  );
  assert.equal(forecasts.rows.length, 1);
  assert(forecasts.rows[0].predictions.every(prediction =>
    Number.isFinite(prediction.confidence?.lower)
    && Number.isFinite(prediction.confidence?.upper)
    && prediction.confidence.lower <= prediction.confidence.upper
  ));

  const cancelledJob = await createJob('optimization_cancellation_fixture');
  const cancellingOptimizer = {
    async runGridSearch() {
      await pgPool.query(
        `UPDATE optimization_jobs
         SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [cancelledJob.id]
      );
      const error = new Error('Optimization was cancelled.');
      error.code = 'OPTIMIZATION_CANCELLED';
      throw error;
    }
  };
  await new OptimizationWorker({ gridOptimizer: cancellingOptimizer }).processJob(cancelledJob);
  const cancelledState = await pgPool.query(
    `SELECT status,
            EXISTS (SELECT 1 FROM optimization_results WHERE job_id = $1) AS has_result,
            EXISTS (SELECT 1 FROM forecasts WHERE job_id = $1) AS has_forecast
     FROM optimization_jobs
     WHERE id = $1`,
    [cancelledJob.id]
  );
  assert.equal(cancelledState.rows[0].status, 'cancelled');
  assert.equal(cancelledState.rows[0].has_result, false);
  assert.equal(cancelledState.rows[0].has_forecast, false);

  const atomicJob = await createJob('optimization_atomicity_fixture');
  const failedWorker = new OptimizationWorker({
    forecastGenerator: async () => {
      throw new Error('Injected forecast write failure');
    }
  });
  await failedWorker.processJob(atomicJob);
  const failedState = await pgPool.query(
    `SELECT status, error,
            EXISTS (SELECT 1 FROM optimization_results WHERE job_id = $1) AS has_result,
            EXISTS (SELECT 1 FROM forecasts WHERE job_id = $1) AS has_forecast
     FROM optimization_jobs
     WHERE id = $1`,
    [atomicJob.id]
  );
  assert.equal(failedState.rows[0].status, 'failed');
  assert.match(failedState.rows[0].error, /Injected forecast write failure/);
  assert.equal(failedState.rows[0].has_result, false);
  assert.equal(failedState.rows[0].has_forecast, false);

  await pgPool.query(
    `UPDATE optimization_jobs
     SET status = 'pending', progress = 0, error = NULL,
         started_at = NULL, completed_at = NULL
     WHERE id = $1`,
    [atomicJob.id]
  );
  atomicJob.status = 'pending';
  await new OptimizationWorker().processJob(atomicJob);
  const retriedState = await pgPool.query(
    `SELECT job.status,
            (SELECT COUNT(*)::int FROM optimization_results WHERE job_id = $1) AS result_count,
            (SELECT COUNT(*)::int FROM forecasts WHERE job_id = $1) AS forecast_count,
            result.scores,
            result.evaluation_snapshot
     FROM optimization_jobs job
     JOIN optimization_results result ON result.job_id = job.id
     WHERE job.id = $1`,
    [atomicJob.id]
  );
  assert.equal(retriedState.rows[0].status, 'completed');
  assert.equal(retriedState.rows[0].result_count, 1);
  assert.equal(retriedState.rows[0].forecast_count, 1);
  const firstWinner = completed.rows[0].scores.find(score => score.isParameterWinner);
  const retryWinner = retriedState.rows[0].scores.find(score => score.isParameterWinner);
  assert.equal(retryWinner.modelType, firstWinner.modelType);
  assert.equal(retryWinner.compositeScore, firstWinner.compositeScore);
  assert.equal(retryWinner.wape, firstWinner.wape);
  assert.equal(
    retriedState.rows[0].evaluation_snapshot.canonicalSeries.seriesHash,
    completed.rows[0].evaluation_snapshot.canonicalSeries.seriesHash
  );

  const staleJob = await createJob('optimization_stale_lease_fixture');
  const governanceWorker = new OptimizationWorker({
    resourceLimits: {
      globalConcurrency: 1,
      perCompanyConcurrency: 1,
      leaseTimeoutMs: 1000
    }
  });
  const recovered = await governanceWorker.recoverAbandonedJobs(pgPool, {
    staleBefore: new Date(Date.now() + 1000),
    jobIds: [staleJob.id]
  });
  assert(recovered.some(row => row.id === staleJob.id));
  const recoveredState = await pgPool.query(
    'SELECT status, error FROM optimization_jobs WHERE id = $1',
    [staleJob.id]
  );
  assert.equal(recoveredState.rows[0].status, 'pending');
  assert.match(recoveredState.rows[0].error, /lease expired/);

  const blockerJob = await createJob('optimization_concurrency_blocker');
  const queuedJob = await createJob('optimization_concurrency_queued');
  await pgPool.query(
    `UPDATE optimization_jobs SET status = 'pending' WHERE id = ANY($1::int[])`,
    [[staleJob.id, queuedJob.id]]
  );
  const claimedAtLimit = await governanceWorker.claimNextJob();
  assert.equal(claimedAtLimit, null);
  const queuedState = await pgPool.query(
    'SELECT status FROM optimization_jobs WHERE id = $1',
    [queuedJob.id]
  );
  assert.equal(queuedState.rows[0].status, 'pending');
  assert.equal(blockerJob.status, 'running');

  console.log('Optimization lifecycle integration checks passed.');
} finally {
  for (const jobId of jobIds) {
    await pgPool.query('DELETE FROM forecasts WHERE job_id = $1', [jobId]);
    await pgPool.query('DELETE FROM optimization_results WHERE job_id = $1', [jobId]);
    await pgPool.query('DELETE FROM optimization_jobs WHERE id = $1', [jobId]);
  }
  await pgPool.query('UPDATE datasets SET metadata = $1 WHERE id = $2', [
    originalDatasetMetadata,
    scope.dataset_id
  ]);
  await pgPool.query(
    'UPDATE forecast_cycle_zones SET status = $1 WHERE id = $2',
    [scope.original_zone_status, scope.cycle_zone_id]
  );
  await pgPool.end();
}
