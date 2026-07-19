import { GridOptimizer } from './optimization/GridOptimizer.js';
import { modelFactory } from './models/index.js';
import { pgPool, getTimeSeriesData, getDatasetMetadata } from './db.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import os from 'os';
import {
  applyCleaningSnapshot,
  canonicalizeTimeSeries
} from './optimization/TimeSeriesCanonicalizer.js';
import { createPersistedModelDiagnostics } from './optimization/ModelDiagnostics.js';
import {
  buildFeatureSchema,
  prepareFeatureContext
} from './features/ExternalFeatureContract.js';
import { createArtifactStorage } from './artifacts/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.join(__dirname, '../../uploads');
const DEFAULT_RESOURCE_LIMITS = Object.freeze({
  globalConcurrency: Math.max(1, Number(process.env.OPTIMIZATION_GLOBAL_CONCURRENCY || 4)),
  perCompanyConcurrency: Math.max(1, Number(process.env.OPTIMIZATION_COMPANY_CONCURRENCY || 2)),
  leaseTimeoutMs: Math.max(60000, Number(process.env.OPTIMIZATION_LEASE_TIMEOUT_MS || 900000))
});

// PostgreSQL query helpers for use with async/await
const dbGet = async (sql, params = []) => {
    const result = await pgPool.query(sql, params);
    return result.rows[0];
};

const dbRun = async (sql, params = []) => {
    const result = await pgPool.query(sql, params);
    return result;
};

const loadExternalFeatureRecords = async ({
  companyId,
  cycleZoneId,
  skuCode,
  queryable = pgPool
}) => {
  if (!cycleZoneId || !skuCode) return [];
  const result = await queryable.query(
    `SELECT value.sku_code AS "skuCode",
            value.feature_date AS "featureDate",
            value.value,
            value.available_at AS "availableAt",
            definition.name,
            definition.role,
            definition.data_type AS "dataType"
     FROM external_feature_values value
     JOIN external_feature_definitions definition
       ON definition.id = value.feature_definition_id
     JOIN forecast_cycle_zones zone
       ON zone.dataset_source_id = value.dataset_source_id
     WHERE value.company_id = $1
       AND zone.company_id = $1
       AND zone.id = $2
       AND value.sku_code = $3
     ORDER BY value.feature_date, definition.name, value.available_at`,
    [companyId, cycleZoneId, skuCode]
  );
  return result.rows;
};

// --- DEBUG LOGGING FOR $2 PARAMETER QUERIES ---
function debugQuery(query, params) {
  console.log('[DEBUG SQL]', query.replace(/\s+/g, ' ').trim());
  console.log('[DEBUG PARAMS]', params);
}

export class OptimizationWorker {
  constructor({
    gridOptimizer = new GridOptimizer(),
    forecastGenerator = generateForecastsFromOptimizationResults,
    artifactStorage = createArtifactStorage(),
    resourceLimits = DEFAULT_RESOURCE_LIMITS
  } = {}) {
    this.gridOptimizer = gridOptimizer;
    this.forecastGenerator = forecastGenerator;
    this.artifactStorage = artifactStorage;
    this.resourceLimits = { ...DEFAULT_RESOURCE_LIMITS, ...resourceLimits };
    this.isRunning = false;
    this.currentJobId = null;
    this.workerId = process.env.OPTIMIZATION_WORKER_ID
      || `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
    this.startedAt = new Date();
    this.heartbeatTimer = null;
  }

  async recordHeartbeat(queryable = pgPool) {
    const memory = process.memoryUsage();
    await queryable.query(
      `INSERT INTO optimization_worker_heartbeats (
         worker_id, hostname, process_id, concurrency_limit, active_jobs,
         memory_rss_bytes, started_at, last_seen_at, metadata
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP, $8)
       ON CONFLICT (worker_id)
       DO UPDATE SET
         process_id = EXCLUDED.process_id,
         concurrency_limit = EXCLUDED.concurrency_limit,
         active_jobs = EXCLUDED.active_jobs,
         memory_rss_bytes = EXCLUDED.memory_rss_bytes,
         last_seen_at = CURRENT_TIMESTAMP,
         metadata = EXCLUDED.metadata`,
      [
        this.workerId,
        os.hostname(),
        process.pid,
        this.resourceLimits.globalConcurrency,
        this.isRunning ? 1 : 0,
        memory.rss,
        this.startedAt.toISOString(),
        {
          currentJobId: this.currentJobId,
          heapUsedBytes: memory.heapUsed,
          nodeVersion: process.version,
        }
      ]
    );
  }

  startHeartbeat(intervalMs = Number(process.env.OPTIMIZATION_HEARTBEAT_MS || 10000)) {
    const heartbeat = () => this.recordHeartbeat()
      .catch(error => console.error('[Worker] Heartbeat failed:', error.message));
    heartbeat();
    this.heartbeatTimer = setInterval(heartbeat, Math.max(5000, intervalMs));
    this.heartbeatTimer.unref?.();
  }

  // Process optimization job
  async processJob(job) {
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;
    this.currentJobId = job.id;
    await this.recordHeartbeat().catch(() => {});

    try {
      debugQuery('UPDATE optimization_jobs SET status = $1, started_at = $2, updated_at = $3 WHERE id = $4', ['running', new Date().toISOString(), new Date().toISOString(), job.id]);
      const started = await dbRun(
        `UPDATE optimization_jobs
         SET status = 'running', started_at = COALESCE(started_at, $1), updated_at = $1
         WHERE id = $2 AND company_id = $3 AND status IN ('pending', 'running')
         RETURNING id`,
        [new Date().toISOString(), job.id, job.company_id]
      );
      if (started.rowCount === 0) {
        return;
      }

      // Parse job data from the payload column
      let jobData;
      try {
        if (job.payload) {
          // Handle case where payload is already an object
          if (typeof job.payload === 'object') {
            jobData = job.payload;
          } else if (typeof job.payload === 'string') {
            // Handle case where payload is a string that might not be valid JSON
            if (job.payload === '[object Object]' || job.payload === 'undefined') {
              console.warn(`[Worker] Job ${job.id} has invalid payload format: ${job.payload}`);
              jobData = {};
            } else {
              jobData = JSON.parse(job.payload);
            }
          } else {
            jobData = {};
          }
        } else {
          jobData = {};
        }
      } catch (parseError) {
        console.error(`[Worker] Failed to parse job payload for job ${job.id}:`, parseError);
        console.error(`[Worker] Job payload value:`, job.payload);
        jobData = {};
      }
      
      let {
        data,
        modelTypes,
        optimizationType = job.method,
        sku = job.sku_code,
        metricWeights = null
      } = jobData;
      
      // Get datasetId from job object or job data
      let datasetId = job.dataset_id;
      if (!datasetId && jobData.datasetId) {
        datasetId = jobData.datasetId;
        console.log(`[Worker] Got datasetId from jobData: ${datasetId}`);
      }
      const cycleId = job.sop_cycle_id || jobData.cycleId || null;
      const salesZoneId = job.sales_zone_id || jobData.salesZoneId || null;
      const cycleZoneId = job.cycle_zone_id || jobData.cycleZoneId || null;
      
      console.log(`[Worker] Job ${job.id} - dataset_id: ${datasetId}`);
      
      console.log({
        hasData: !!data,
        dataLength: data ? data.length : 0,
        modelTypes,
        optimizationType,
        sku,
        datasetId
      });

      // NEW: If data is missing but datasetId is present, load from database
      let frequency = jobData.frequency || null;
      let seasonalPeriod = jobData.seasonalPeriod || null;
      let columnMapping = null;
      
      if ((!data || data.length === 0) && datasetId) {
        try {
          // Load from database using dataset ID
            console.log(`[Worker] Loading data from database for dataset ${datasetId}, SKU: ${sku}`);
            
            // Get dataset metadata
            const metadata = await getDatasetMetadata(datasetId);
            if (!metadata) {
              throw new Error(`Dataset ${datasetId} not found in database`);
            }
            console.log(`[Worker] Found dataset metadata:`, metadata.name);
            
            // Get time series data
            const timeSeriesData = await getTimeSeriesData(datasetId, sku);
            console.log(`[Worker] Retrieved ${timeSeriesData ? timeSeriesData.length : 0} time series rows for SKU ${sku}`);
            
            if (!timeSeriesData || timeSeriesData.length === 0) {
              throw new Error(`No time series data found for dataset ${datasetId}${sku ? ` and SKU ${sku}` : ''}`);
            }
            
            // Convert to the format expected by the models
            data = timeSeriesData.map(row => ({
              'Material Code': row.sku_code,
              'Date': row.date,
              'Sales': row.value
            }));
            
            console.log(`[Worker] Converted data format, sample:`, data.slice(0, 2));
            
            // Extract metadata
            if (metadata.metadata) {
              const meta = metadata.metadata;
              if (meta.summary && meta.summary.frequency) {
                frequency = meta.summary.frequency;
                seasonalPeriod = getSeasonalPeriodsFromFrequency(frequency);
                console.log(`[Worker] Using frequency: ${frequency}, seasonal period: ${seasonalPeriod}`);
              }
              
              // Create column mapping
              if (meta.columnRoles && meta.columns) {
                columnMapping = {};
                meta.columnRoles.forEach((role, index) => {
                  columnMapping[role] = meta.columns[index];
                });
                console.log(`[Worker] Created column mapping:`, columnMapping);
              }
              
            }
            
            console.log(`[Worker] Loaded ${data.length} rows from database for dataset ${datasetId}`);
        } catch (fileErr) {
          throw new Error(`Failed to load data from dataset ${datasetId}: ${fileErr.message}`);
        }
      }

      if (!data || data.length === 0) {
        throw new Error('No data provided for optimization');
      }

      data = applyCleaningSnapshot(data, jobData.cleaningSnapshot || {});

      // Filter data by SKU if specified
      if (sku && data.length > 0) {
        const originalLength = data.length;
        
        // Use column mapping if available, otherwise fallback to legacy logic
        let skuColumnName = 'Material Code'; // Default fallback
        
        if (columnMapping && columnMapping['Material Code']) {
          skuColumnName = columnMapping['Material Code'];
                  console.log(`[Worker] Using column mapping: ${skuColumnName} for Material Code role`);
        }
        
        data = data.filter(row => {
          const rowSku = row[skuColumnName] || row['Material Code'] || row.sku || row.SKU;
          return String(rowSku) === sku;
        });
        
        if (data.length === 0) {
          throw new Error(`No data found for SKU: ${sku} in column: ${skuColumnName}`);
        }
        
        // Add column mapping to data for models to use
        if (columnMapping) {
          data = data.map(row => ({ ...row, _columnMapping: columnMapping }));
        }
        
        console.log(`[Worker] Filtered data for SKU ${sku}: ${originalLength} → ${data.length} rows`);
      }

      const canonicalSeries = canonicalizeTimeSeries(data, {
        frequency,
        duplicatePolicy: 'sum',
        missingPeriodPolicy: 'zero'
      });
      data = canonicalSeries.data;
      const externalFeatureRecords = await loadExternalFeatureRecords({
        companyId: job.company_id,
        cycleZoneId,
        skuCode: sku
      });
      const externalFeatureSchema = buildFeatureSchema(externalFeatureRecords);
      const evaluationSnapshot = {
        version: 1,
        datasetId: Number(datasetId),
        cycleId: Number(cycleId),
        cycleZoneId: Number(cycleZoneId),
        salesZoneId: Number(salesZoneId),
        sku,
        cleaningRevision: Number(jobData.cleaningRevision || 0),
        cleaningSnapshotHash: jobData.cleaningSnapshotHash || null,
        canonicalSeries: canonicalSeries.snapshot,
        cycleConfiguration: jobData.cycleConfiguration || {},
        evaluationConfig: jobData.evaluationConfig || {},
        reproducibility: {
          contractVersion: 1,
          codeVersion: process.env.GIT_COMMIT || process.env.APP_VERSION || '0.0.0',
          randomSeed: Number(jobData.evaluationConfig?.randomSeed || 42),
          featureSchema: {
            ...externalFeatureSchema
          },
          exogenousData: {
            available: externalFeatureRecords.length > 0,
            fields: externalFeatureSchema.exogenous,
            recordCount: externalFeatureRecords.length
          },
          artifactFormat: 'forecast-alchemy-model/v1',
          artifactReference: null
        }
      };

      // Data quality analysis
      const salesValues = data.map(d => {
        if (typeof d === 'object') {
          // Use column mapping if available, otherwise fallback to legacy logic
          if (d._columnMapping && d._columnMapping['Sales']) {
            return d[d._columnMapping['Sales']];
          }
          return d.sales || d.Sales || d.value || d.amount || d;
        }
        return d;
      });


      const dataQuality = {
        totalPoints: salesValues.length,
        hasNaN: salesValues.some(v => isNaN(v)),
        hasInfinity: salesValues.some(v => !isFinite(v)),
        allZero: salesValues.every(v => v === 0),
        allSame: salesValues.every(v => v === salesValues[0]),
        minVal: Math.min(...salesValues),
        maxVal: Math.max(...salesValues),
        range: Math.max(...salesValues) - Math.min(...salesValues),
        nonZeroCount: salesValues.filter(v => v !== 0).length,
        uniqueValues: new Set(salesValues).size
      };

      // Warn about potential issues
      if (dataQuality.hasNaN) {
        console.warn(`⚠️ Job ${job.id}: Data contains NaN values`);
      }
      if (dataQuality.hasInfinity) {
        console.warn(`⚠️ Job ${job.id}: Data contains Infinity values`);
      }
      if (dataQuality.allZero) {
        console.warn(`⚠️ Job ${job.id}: All sales values are zero - this will cause numerical issues`);
      }
      if (dataQuality.allSame) {
        console.warn(`⚠️ Job ${job.id}: All sales values are identical (${salesValues[0]}) - this will cause matrix singularities`);
      }
      if (dataQuality.uniqueValues < 3) {
        console.warn(`⚠️ Job ${job.id}: Only ${dataQuality.uniqueValues} unique values - insufficient variation for forecasting`);
      }

      let results;
      const progressCallback = async (progress) => {
        // Update progress in the database
        const update = await dbRun(
          `UPDATE optimization_jobs
           SET progress = $1, updated_at = $2
           WHERE id = $3 AND status = 'running'`,
          [progress.percentage, new Date().toISOString(), job.id]
        );
        if (update.rowCount === 0) {
          const error = new Error('Optimization was cancelled.');
          error.code = 'OPTIMIZATION_CANCELLED';
          throw error;
        }
      };
      const shouldCancel = async () => {
        const heartbeat = await dbGet(
          `UPDATE optimization_jobs
           SET updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND company_id = $2 AND status = 'running'
           RETURNING status`,
          [job.id, job.company_id]
        );
        if (heartbeat) return false;
        const current = await dbGet(
          'SELECT status FROM optimization_jobs WHERE id = $1 AND company_id = $2',
          [job.id, job.company_id]
        );
        return !current || current.status === 'cancelled';
      };
      
      if (optimizationType === 'grid') {
        results = await this.gridOptimizer.runGridSearch(
          data,
          modelTypes,
          progressCallback,
          frequency,
          seasonalPeriod,
          metricWeights,
          jobData.evaluationConfig || {},
          {
            shouldCancel,
            featureContext: {
              records: externalFeatureRecords,
              skuCode: sku
            }
          }
        );
        evaluationSnapshot.evaluationConfig = results.evaluationConfig;
        evaluationSnapshot.evaluationPlans = results.evaluationPlans;
        evaluationSnapshot.demandProfile = results.demandProfile;
      } else if (optimizationType === 'ai') {
        throw new Error('AI optimization jobs are disabled. Use grid optimization.');
      } else {
        throw new Error(`Unknown optimization type: ${optimizationType}`);
      }

      // Log optimization results summary
      const successfulResults = results.results.filter(r => r.success);
      const failedResults = results.results.filter(r => !r.success);

      console.log(`[Worker] ✅ Optimization completed for SKU ${sku}: ${successfulResults.length} successful, ${failedResults.length} failed`);
      if (successfulResults.length === 0) {
        throw new Error(`All ${failedResults.length} model configurations failed`);
      }
      if (await shouldCancel()) {
        const error = new Error('Optimization was cancelled.');
        error.code = 'OPTIMIZATION_CANCELLED';
        throw error;
      }
      evaluationSnapshot.metricWeights = successfulResults[0]?.metricWeights || {};
      evaluationSnapshot.objective = successfulResults[0]?.objective || {};
      evaluationSnapshot.diagnostics = createPersistedModelDiagnostics(successfulResults);
      evaluationSnapshot.comparisonContextHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({
          companyId: job.company_id,
          cycleId,
          cycleZoneId,
          datasetId,
          sku,
          batchId: job.batch_id,
          cleaningSnapshotHash: jobData.cleaningSnapshotHash,
          seriesHash: canonicalSeries.snapshot.seriesHash,
          evaluationConfig: results.evaluationConfig,
          metricWeights: evaluationSnapshot.metricWeights,
          objective: evaluationSnapshot.objective
        }))
        .digest('hex');

      // Store optimization results in the new table
      const resultData = {
        parameters: results.results.map(r => r.parameters).filter(Boolean),
        scores: results.results.map(r => ({
          modelType: r.modelType,
          accuracy: r.accuracy,
          rmse: r.rmse,
          mape: r.mape,
          mae: r.mae,
          wape: r.wape,
          mase: r.mase,
          rmsse: r.rmsse,
          bias: r.bias,
          biasPercent: r.biasPercent,
          compositeScore: r.compositeScore,
          objectiveLoss: r.objectiveLoss,
          metricWeights: r.metricWeights,
          objective: r.objective,
          evaluationStage: r.evaluationStage,
          isParameterWinner: Boolean(r.isParameterWinner),
          tuningMetrics: r.tuningMetrics || null,
          intervalCalibration: r.intervalCalibration || null,
          success: r.success,
          error: r.error
        })).filter(Boolean),
        forecasts: results.results.map(r => r.forecast).filter(Boolean)
      };
      
      const resultValues = [
        job.optimization_hash,
        jobData.requestedModelId || modelTypes?.[0],
        optimizationType,
        JSON.stringify(resultData.parameters),
        JSON.stringify(resultData.scores),
        JSON.stringify(resultData.forecasts),
        JSON.stringify(evaluationSnapshot),
        job.id,
        job.company_id
      ];
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const lockedJob = await client.query(
          `SELECT status
           FROM optimization_jobs
           WHERE id = $1 AND company_id = $2
           FOR UPDATE`,
          [job.id, job.company_id]
        );
        if (lockedJob.rows[0]?.status === 'cancelled') {
          const error = new Error('Optimization was cancelled.');
          error.code = 'OPTIMIZATION_CANCELLED';
          throw error;
        }

        const winningResult = successfulResults[0];
        console.log(`[Worker] 🚀 Generating forecast for winning ${winningResult.modelType} configuration`);
        const generatedArtifacts = await this.forecastGenerator(
          data,
          [winningResult],
          sku,
          datasetId,
          job.optimization_id,
          frequency,
          seasonalPeriod,
          {
            ...job,
            sales_zone_id: salesZoneId,
            cycle_zone_id: cycleZoneId,
            external_feature_context: {
              records: externalFeatureRecords,
              skuCode: sku
            }
          },
          client
        );
        const artifactReferences = [];
        for (const [artifactIndex, artifact] of generatedArtifacts.entries()) {
          artifactReferences.push(await this.artifactStorage.put({
            companyId: job.company_id,
            artifact,
            format: artifact.artifactFormat || 'forecast-alchemy-model/v1',
            lineage: {
              jobId: job.id,
              optimizationId: job.optimization_id,
              cycleId,
              cycleZoneId,
              datasetId,
              sku,
              modelId: artifact.modelId,
              artifactIndex,
              canonicalSeriesHash: canonicalSeries.snapshot.seriesHash,
              cleaningSnapshotHash: jobData.cleaningSnapshotHash || null
            }
          }));
        }
        evaluationSnapshot.reproducibility.artifactReference = {
          storage: this.artifactStorage.driver,
          inline: false,
          artifacts: artifactReferences
        };
        resultValues[6] = JSON.stringify(evaluationSnapshot);

        const updatedResult = await client.query(
          `UPDATE optimization_results
           SET hash = $1,
               model_id = $2,
               method = $3,
               parameters = $4,
               scores = $5,
               forecasts = $6,
               evaluation_snapshot = $7,
               evaluation_version = 1,
               evaluation_kind = 'canonical',
               updated_at = CURRENT_TIMESTAMP
           WHERE job_id = $8 AND company_id = $9`,
          resultValues
        );
        if (updatedResult.rowCount === 0) {
          await client.query(
            `INSERT INTO optimization_results (
             hash, model_id, method, parameters, scores, forecasts,
               evaluation_snapshot, evaluation_version, evaluation_kind,
               job_id, company_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 'canonical', $8, $9)`,
            resultValues
          );
        }

        const completedAt = new Date().toISOString();
        await client.query(
          `UPDATE optimization_jobs
           SET status = 'completed', progress = 100, completed_at = $1,
               updated_at = $1, error = NULL
           WHERE id = $2 AND company_id = $3`,
          [completedAt, job.id, job.company_id]
        );
        if (job.cycle_zone_id) {
          await client.query(
            `UPDATE forecast_cycle_zones fcz
             SET status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM optimization_jobs oj
                 WHERE oj.cycle_zone_id = fcz.id AND oj.status IN ('pending', 'running')
               ) THEN 'optimizing'
               ELSE 'review'
             END,
             updated_at = CURRENT_TIMESTAMP
             WHERE fcz.id = $1 AND fcz.company_id = $2`,
            [job.cycle_zone_id, job.company_id]
          );
        }
        await client.query('COMMIT');
        console.log('[Worker] ✅ Winner forecast, result, and job completion committed');
      } catch (transactionError) {
        await client.query('ROLLBACK');
        throw transactionError;
      } finally {
        client.release();
      }

    } catch (error) {
      if (error.code === 'OPTIMIZATION_CANCELLED') {
        console.log(`[Worker] Job ${job.id} cancelled cooperatively`);
        await dbRun(
          `UPDATE optimization_jobs
           SET status = 'cancelled', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
               updated_at = CURRENT_TIMESTAMP, error = NULL
           WHERE id = $1 AND company_id = $2 AND status <> 'completed'`,
          [job.id, job.company_id]
        );
        if (job.cycle_zone_id) {
          await dbRun(
            `UPDATE forecast_cycle_zones fcz
             SET status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM optimization_jobs oj
                 WHERE oj.cycle_zone_id = fcz.id AND oj.status IN ('pending', 'running')
               ) THEN 'optimizing'
               ELSE 'ready'
             END,
             updated_at = CURRENT_TIMESTAMP
             WHERE fcz.id = $1 AND fcz.company_id = $2 AND fcz.status <> 'finalized'`,
            [job.cycle_zone_id, job.company_id]
          );
        }
        return;
      }
      console.error(`[Worker] ❌ Job ${job.id} failed:`, error.message);
      const actionableError = error.code
        ? `[${error.code}] ${error.message}`
        : error.message;
      await dbRun(
        `UPDATE optimization_jobs
         SET status = 'failed', completed_at = $1, updated_at = $1, error = $2
         WHERE id = $3 AND company_id = $4 AND status <> 'cancelled'`,
        [new Date().toISOString(), actionableError, job.id, job.company_id]
      );
      if (job.cycle_zone_id) {
        await dbRun(
          `UPDATE forecast_cycle_zones
           SET status = 'stale', updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND company_id = $2 AND status <> 'finalized'`,
          [job.cycle_zone_id, job.company_id]
        );
      }
    } finally {
      this.isRunning = false;
      this.currentJobId = null;
      await this.recordHeartbeat().catch(() => {});
    }
  }

  async pollForJobs() {
    if (this.isRunning) {
      return;
    }

    try {
      const job = await this.claimNextJob();
      if (job) {
        await this.processJob(job);
      }
    } catch (error) {
      console.error('[Worker] Error polling for jobs:', error);
    }
  }

  async recoverAbandonedJobs(
    queryable = pgPool,
    {
      staleBefore = new Date(Date.now() - this.resourceLimits.leaseTimeoutMs),
      jobIds = null
    } = {}
  ) {
    const result = await queryable.query(
      `UPDATE optimization_jobs
       SET status = 'pending',
           started_at = NULL,
           progress = 0,
           error = 'Recovered after worker lease expired.',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'running'
         AND updated_at < $1
         AND EXISTS (
           SELECT 1 FROM companies company
           WHERE company.id = optimization_jobs.company_id
             AND company.is_active = TRUE
         )
         AND ($2::int[] IS NULL OR id = ANY($2::int[]))
       RETURNING id`,
      [staleBefore.toISOString(), jobIds]
    );
    return result.rows;
  }

  async claimNextJob() {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [76120419]);
      await this.recoverAbandonedJobs(client);
      const candidate = await client.query(
        `SELECT pending.id
         FROM optimization_jobs pending
         WHERE pending.status = 'pending'
           AND EXISTS (
             SELECT 1 FROM companies company
             WHERE company.id = pending.company_id
               AND company.is_active = TRUE
           )
           AND (
             SELECT COUNT(*)
             FROM optimization_jobs running
             WHERE running.status = 'running'
           ) < $1
           AND (
             SELECT COUNT(*)
             FROM optimization_jobs company_running
             WHERE company_running.status = 'running'
               AND company_running.company_id = pending.company_id
           ) < $2
         ORDER BY pending.priority ASC, pending.created_at ASC
         FOR UPDATE OF pending SKIP LOCKED
         LIMIT 1`,
        [
          this.resourceLimits.globalConcurrency,
          this.resourceLimits.perCompanyConcurrency
        ]
      );
      if (candidate.rows.length === 0) {
        await client.query('COMMIT');
        return null;
      }
      const claimed = await client.query(
        `UPDATE optimization_jobs
         SET status = 'running',
             started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'pending'
         RETURNING *`,
        [candidate.rows[0].id]
      );
      await client.query('COMMIT');
      return claimed.rows[0] || null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  startPolling(interval = 5000) { // Poll every 5 seconds

    // Poll immediately, then set interval
    this.startHeartbeat();
    this.pollForJobs();
    setInterval(() => this.pollForJobs(), interval);
  }

}

// Add this helper if not present
function getSeasonalPeriodsFromFrequency(frequency) {
  switch (frequency) {
    case 'daily': return 7;
    case 'weekly': return 52;
    case 'monthly': return 12;
    case 'quarterly': return 4;
    case 'yearly': return 1;
    default: return 12;
  }
}

// Generate forecast hash for forecast deduplication
function generateForecastHash(companyId, datasetId, cycleId, sku, modelId, methodType, periods, parameters, optimizationId = null) {
  // Create hash input object
  const hashInput = {
    companyId,
    datasetId,
    cycleId,
    sku,
    modelId,
    methodType,
    periods,
    parameters: parameters || {},
    optimizationId
  };
  
  // Generate SHA-256 hash using crypto module
  return crypto.createHash('sha256').update(JSON.stringify(hashInput)).digest('hex');
}

/**
 * Generate forecasts from optimization results and store them
 */
async function generateForecastsFromOptimizationResults(
  data,
  optimizationResults,
  sku,
  datasetId,
  optimizationId,
  frequency = 'monthly',
  datasetSeasonalPeriod = null,
  job = null,
  queryable = pgPool
) {
  try {
    const modelArtifacts = [];
    const queryGet = async (sql, params = []) => {
      const result = await queryable.query(sql, params);
      return result.rows[0];
    };
    const queryRun = (sql, params = []) => queryable.query(sql, params);
    const cycleId = job?.sop_cycle_id || job?.payload?.cycleId;
    const salesZoneId = job?.sales_zone_id || job?.payload?.salesZoneId;
    const cycleZoneId = job?.cycle_zone_id || job?.payload?.cycleZoneId;
    if (!cycleId) {
      throw new Error('Forecast generation requires a forecast cycle');
    }
    // Get forecast periods from settings (default to 12 months)
    let forecastPeriods = [12];
    try {
      const forecastPeriodsResult = await queryGet("SELECT value FROM user_settings WHERE company_id = $1 AND user_id = $2 AND key = 'global_forecastPeriods'", [job?.company_id, job?.user_id]);
      if (forecastPeriodsResult) {
        try {
          const parsed = JSON.parse(forecastPeriodsResult.value);
          forecastPeriods = Array.isArray(parsed) ? parsed : [parsed || 12];
        } catch (e) {
          console.warn('[Worker] Could not parse forecast periods from settings, using default:', e.message);
        }
      }
    } catch (e) {
      console.warn('[Worker] Could not get forecast periods from settings, using default:', e.message);
    }

    const companyId = job?.company_id;
    if (!companyId) {
      throw new Error('Forecast generation requires company context');
    }

    // Filter data for the specific SKU
    let skuData = data;
    if (sku && data.length > 0) {
      // Use column mapping if available
      let skuColumnName = 'Material Code';
      // Column mapping is now handled through the data loading process above
      
      skuData = data.filter(row => {
        const rowSku = row[skuColumnName] || row['Material Code'] || row.sku || row.SKU;
        return String(rowSku) === sku;
      });
    }

    if (skuData.length === 0) {
      throw new Error(`No data found for SKU: ${sku}`);
    }

    // Sort data by date
    const dateColumnName = 'Date';
    const sortedData = skuData.sort((a, b) => 
      new Date(a[dateColumnName] || a['Date']).getTime() - new Date(b[dateColumnName] || b['Date']).getTime()
    );

    // Get the last date to generate forecast dates from
    const lastDate = new Date(Math.max(...sortedData.map(d => new Date(d[dateColumnName] || d['Date']).getTime())));
    const externalFeatureContext = job?.external_feature_context || {
      records: await loadExternalFeatureRecords({
        companyId,
        cycleZoneId,
        skuCode: sku,
        queryable
      }),
      skuCode: sku
    };
    const inferenceCutoff = job?.payload?.featureAvailabilityCutoff
      || job?.created_at
      || new Date().toISOString();
    const trainingFeatures = prepareFeatureContext({
      targetRows: sortedData,
      records: externalFeatureContext.records,
      forecastOrigin: inferenceCutoff,
      skuCode: sku
    });
    
    // Detect data frequency
    // const frequency = inferDateFrequency(sortedData.map(d => d[dateColumnName] || d['Date'])); // This line is removed as frequency is now a parameter

    // Process each optimization result
    for (const result of optimizationResults) {
      try {
        const modelId = result.modelType;
        const method = result.method || 'grid';
        const bestParameters = result.parameters; // Each result already contains the parameters

        if (!bestParameters) {
          console.warn(`[Worker] No parameters found for model ${modelId}, skipping forecast generation`);
          continue;
        }

        // Get seasonal period for seasonal models
        const seasonalPeriod = bestParameters.seasonalPeriod
          || datasetSeasonalPeriod
          || getSeasonalPeriodsFromFrequency(frequency);

        // Create model instance with optimized parameters
        const instance = await modelFactory.createModel(modelId, bestParameters, seasonalPeriod);
        
        console.log(`[Worker] Created model instance:`, {
          modelType: modelId,
          instanceType: instance.constructor.name,
          hasTrainMethod: typeof instance.train === 'function',
          trainMethodSource: instance.train.toString().substring(0, 50)
        });

        // Train the model
        await instance.fit(sortedData, {
          seasonalPeriod,
          featureSchema: trainingFeatures.schema,
          externalFeatures: trainingFeatures
        });
        modelArtifacts.push(instance.serialize());

        // Generate forecasts for each period
        for (const period of forecastPeriods) {
          try {
            // Generate forecast dates for this period
            const forecastDates = [];
            for (let i = 1; i <= period; i++) {
              const nextDate = new Date(lastDate);
              switch (frequency) {
                case 'daily':
                  nextDate.setUTCDate(nextDate.getUTCDate() + i);
                  break;
                case 'weekly':
                  nextDate.setUTCDate(nextDate.getUTCDate() + (i * 7));
                  break;
                case 'monthly':
                  nextDate.setUTCMonth(nextDate.getUTCMonth() + i);
                  break;
                case 'quarterly':
                  nextDate.setUTCMonth(nextDate.getUTCMonth() + (i * 3));
                  break;
                case 'yearly':
                  nextDate.setUTCFullYear(nextDate.getUTCFullYear() + i);
                  break;
                default:
                  nextDate.setUTCMonth(nextDate.getUTCMonth() + i);
              }
              forecastDates.push(nextDate.toISOString().split('T')[0]);
            }

            // Predict for this period
            const forecastFeatureRows = forecastDates.map(date => ({ Date: date }));
            const forecastFeatures = prepareFeatureContext({
              targetRows: forecastFeatureRows,
              records: externalFeatureContext.records,
              forecastOrigin: inferenceCutoff,
              skuCode: sku
            });
            const predictions = instance.predict(period, {
              featureSchema: forecastFeatures.schema,
              externalFeatures: forecastFeatures
            });

            // Format predictions
            const formattedPredictions = predictions.map((value, i) => ({
              date: forecastDates[i],
              value: Math.round(Number(value) || 0),
              confidence: result.intervalCalibration
                ? {
                    lower: Math.max(
                      0,
                      Number(value)
                        + result.intervalCalibration.residualMean
                        - (1.96 * result.intervalCalibration.residualStdDev)
                    ),
                    upper: Math.max(
                      0,
                      Number(value)
                        + result.intervalCalibration.residualMean
                        + (1.96 * result.intervalCalibration.residualStdDev)
                    ),
                    level: result.intervalCalibration.confidenceLevel,
                    method: result.intervalCalibration.method
                  }
                : undefined
            }));

            // Create forecast result structure
            const methodId = `${method}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            const periodId = `period_${period}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            
            const forecastResult = {
              sku: sku,
              modelId: modelId,
              modelName: result.displayName || modelId,
              datasetId: datasetId,
              companyId: companyId,
              methods: [{
                methodId: methodId,
                methodType: method,
                periods: [{
                  periodId: periodId,
                  periods: period,
                  parameters: bestParameters,
                  generatedAt: new Date().toISOString(),
                  predictions: formattedPredictions
                }]
              }],
              generatedAt: new Date().toISOString()
            };

            // Generate forecast hash for deduplication
            const forecastHash = generateForecastHash(companyId, datasetId, cycleId, sku, modelId, method, period, bestParameters, optimizationId);
            
            // Check if forecast with same hash already exists
            const existingForecast = await queryGet(
              "SELECT id, is_final_forecast FROM forecasts WHERE forecast_hash = $1 ORDER BY generated_at DESC LIMIT 1",
              [forecastHash]
            );
            
            if (existingForecast) {
              console.log(`[Worker] Forecast with hash ${forecastHash.slice(0, 8)}... already exists, skipping storage`);
              continue;
            }

            // Store forecast in database
            try {
              await queryRun(`
                INSERT INTO forecasts (
                  company_id, dataset_id, sop_cycle_id, sales_zone_id, cycle_zone_id,
                  sku_id, model_id, method_id, period_id,
                  method_type, periods, parameters, predictions, 
                  optimization_id, job_id, forecast_hash, is_final_forecast, generated_at
                ) VALUES (
                  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                  $11, $12, $13, $14, $15, $16, $17, $18
                )
              `, [
                job.company_id,
                datasetId, // dataset_id - passed directly
                cycleId,
                salesZoneId,
                cycleZoneId,
                null, // sku_id - should be looked up from sku code
                null, // model_id - should be looked up from model name
                methodId,
                periodId,
                method,
                period,
                JSON.stringify(bestParameters),
                
                JSON.stringify(formattedPredictions),
                optimizationId,
                job?.id || null,
                forecastHash,
                false, // is_final_forecast - default to false, can be set via API
                new Date().toISOString()
              ]);
              console.log(`[Worker] ✅ Stored forecast for ${sku}/${modelId}/${method}/${period} months in database (hash: ${forecastHash.slice(0, 8)}...)`);
            } catch (err) {
              if (err.code === '23505') { // PostgreSQL unique constraint violation
                throw new Error(`Forecast already exists for ${companyId}/${datasetId}/${sku}`);
              }
              throw err;
            }

          } catch (periodError) {
            console.error(`[Worker] Error generating forecast for period ${period}:`, periodError.message);
            throw periodError;
          }
        }

      } catch (modelError) {
        console.error(`[Worker] Error generating forecast for model ${result.modelType}:`, modelError.message);
        throw modelError;
      }
    }
    return modelArtifacts;

  } catch (error) {
    console.error('[Worker] Error in generateForecastsFromOptimizationResults:', error);
    throw error;
  }
}

// --- Main Execution ---
async function main() {
    const worker = new OptimizationWorker();
    worker.startPolling();
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(console.error);
}
