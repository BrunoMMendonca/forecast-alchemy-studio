import express from 'express';
import crypto from 'crypto';
import { appendTenantScopeFilter, authenticateToken } from '../auth.js';
import { pgPool } from '../db.js';
import {
  getCanonicalModelId,
  getEngineModelId,
  getMinimumTrainingObservations,
  getModelDefinition
} from '../models/registry.js';
import {
  selectComparableRows,
  selectOptimizationWinner
} from '../optimization/OptimizationComparison.js';
import {
  attachBaselineComparisons,
  getPersistedModelDiagnostics
} from '../optimization/ModelDiagnostics.js';

const router = express.Router();

/**
 * Get jobs status
 * @route GET /jobs/status
 */
router.get('/status', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const companyId = req.user.company_id;

    if (!userId || !companyId) {
      return res.status(400).json({ error: 'User ID and company ID are required' });
    }

    // Check if optimization_jobs table exists
    const tableCheck = await pgPool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'optimization_jobs'
      );
    `);

    if (!tableCheck.rows[0].exists) {
      console.log('Database tables not initialized yet, returning empty job status');
      return res.json({ 
        total: 0,
        pending: 0,
        running: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
        skipped: 0,
        isOptimizing: false,
        progress: 0
      });
    }

    // Get job counts by status
    const statusParams = [userId, companyId];
    const roleScopeFilter = appendTenantScopeFilter(req, statusParams, {
      division: 'COALESCE(dataset.division_id, cycle.division_id)',
      salesZone: 'COALESCE(job.sales_zone_id, dataset.sales_zone_id)',
    });
    const result = await pgPool.query(`
      SELECT 
        job.status,
        COUNT(*) as count
      FROM optimization_jobs job
      LEFT JOIN datasets dataset ON dataset.id = job.dataset_id
      LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
      WHERE job.user_id = $1 AND job.company_id = $2
        AND job.queue_dismissed_at IS NULL
        ${roleScopeFilter}
      GROUP BY job.status
    `, statusParams);

    const statusCounts = {
      total: 0,
      pending: 0,
      running: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      skipped: 0
    };

    result.rows.forEach(row => {
      statusCounts[row.status] = parseInt(row.count);
      statusCounts.total += parseInt(row.count);
    });

    const isOptimizing = statusCounts.pending > 0 || statusCounts.running > 0;
    const progress = statusCounts.total > 0 
      ? Math.round(((statusCounts.completed + statusCounts.failed + statusCounts.cancelled + statusCounts.skipped) / statusCounts.total) * 100)
      : 0;

    res.json({
      ...statusCounts,
      isOptimizing,
      progress
    });

  } catch (err) {
    console.error('Error fetching job status:', err);
    res.status(500).json({ error: 'Failed to fetch job status' });
  }
});

/**
 * Get best results per model
 * @route GET /jobs/best-results-per-model
 */
router.get('/best-results-per-model', authenticateToken, async (req, res) => {
  try {
    const { sku, datasetId, modelId, method, cycleId } = req.query;
    const companyId = req.user.company_id;

    if (!sku || !datasetId) {
      return res.status(400).json({ error: 'SKU and dataset ID are required' });
    }

    const params = [companyId, sku, Number(datasetId)];
    let filters = '';
    if (cycleId) {
      params.push(Number(cycleId));
      filters += ` AND job.sop_cycle_id = $${params.length}`;
    }
    if (modelId) {
      params.push(getCanonicalModelId(modelId) || modelId);
      filters += ` AND COALESCE(job.payload ->> 'requestedModelId', result.model_id) = $${params.length}`;
    }
    if (method && method !== 'all') {
      params.push(method);
      filters += ` AND job.method = $${params.length}`;
    }

    const result = await pgPool.query(
      `SELECT
         job.id AS job_id,
         job.optimization_id,
         job.batch_id,
         job.sku_code,
         job.dataset_id,
         job.sop_cycle_id,
         job.method,
         job.created_at,
         job.completed_at,
         job.payload,
         result.parameters,
         result.scores,
         result.evaluation_snapshot,
         result.evaluation_version,
         result.evaluation_kind
       FROM optimization_jobs job
       JOIN optimization_results result ON result.job_id = job.id
       WHERE job.company_id = $1
         AND job.sku_code = $2
         AND job.dataset_id = $3
         AND job.status = 'completed'
         ${filters}
       ORDER BY job.completed_at DESC NULLS LAST, job.id DESC`,
      params
    );

    const comparison = selectComparableRows(result.rows);
    const comparisonRows = comparison.rows;
    const grouped = new Map();
    for (const row of comparisonRows) {
      const publicModelId = getCanonicalModelId(
        row.payload?.requestedModelId || row.payload?.modelTypes?.[0]
      ) || row.payload?.requestedModelId || row.payload?.modelTypes?.[0] || 'unknown';
      const parameters = Array.isArray(row.parameters) ? row.parameters : [];
      const scores = Array.isArray(row.scores) ? row.scores : [];
      const allResults = scores.map((score, index) => {
        const scoreModelId = getCanonicalModelId(score.modelType) || score.modelType || publicModelId;
        return {
          ...score,
          parameters: parameters[index] || {},
          jobId: row.job_id,
          sku: row.sku_code,
          datasetId: row.dataset_id,
          cycleId: row.sop_cycle_id,
          optimizationId: row.optimization_id,
          createdAt: row.created_at,
          completedAt: row.completed_at,
          evaluationSnapshot: row.evaluation_snapshot || {},
          diagnostics: getPersistedModelDiagnostics(row.evaluation_snapshot, scoreModelId),
          evaluationVersion: Number(row.evaluation_version || 0),
          evaluationKind: row.evaluation_kind || 'legacy'
        };
      }).filter(item => item.success !== false);
      const finalWinners = allResults.filter(item => item.isParameterWinner);
      const bestResult = [...(finalWinners.length > 0 ? finalWinners : allResults)].sort(
        (a, b) => (b.compositeScore ?? b.accuracy ?? -Infinity)
          - (a.compositeScore ?? a.accuracy ?? -Infinity)
      )[0] || null;

      const key = publicModelId;
      if (!grouped.has(key)) {
        const definition = getModelDefinition(publicModelId);
        grouped.set(key, {
          modelType: publicModelId,
          displayName: definition?.ModelClass.metadata?.displayName || publicModelId,
          category: definition?.category || 'Other',
          description: definition?.description || '',
          isSeasonal: Boolean(definition?.ModelClass.metadata?.isSeasonal),
          sku: row.sku_code,
          batchId: row.batch_id,
          datasetId: row.dataset_id,
          cycleId: row.sop_cycle_id,
          optimizationId: row.optimization_id,
          methods: []
        });
      }
      const modelGroup = grouped.get(key);
      if (!modelGroup.methods.some(existingMethod => existingMethod.method === row.method)) {
        modelGroup.methods.push({
          method: row.method,
          bestResult,
          allResults
        });
      }
    }

    const candidates = [];
    for (const model of grouped.values()) {
      for (const methodResult of model.methods) {
        const candidate = methodResult.bestResult;
        if (candidate) {
          candidates.push({
            modelId: model.modelType,
            method: methodResult.method,
            isBaseline: model.category === 'Baseline',
            compositeScore: candidate.compositeScore,
            optimizationId: candidate.optimizationId,
            jobId: candidate.jobId
          });
        }
      }
    }
    const baselineImprovementThreshold = Number(
      comparisonRows[0]?.evaluation_snapshot?.cycleConfiguration
        ?.baselineImprovementThreshold ?? 0.01
    );
    const winner = selectOptimizationWinner(candidates, {
      baselineImprovementThreshold
    });
    for (const model of grouped.values()) {
      for (const methodResult of model.methods) {
        if (methodResult.bestResult) {
          methodResult.bestResult.isWinner = Boolean(
            winner
            && winner.jobId === methodResult.bestResult.jobId
            && winner.method === methodResult.method
          );
        }
      }
    }
    const groupedModels = attachBaselineComparisons([...grouped.values()]);

    res.json({
      totalJobs: comparisonRows.length,
      batchId: comparison.batchId,
      comparisonContextHash: comparison.comparisonContextHash,
      baselineImprovementThreshold,
      excludedContextMismatches: comparison.excludedContextMismatches,
      winner,
      bestResultsPerModelMethod: groupedModels,
      timestamp: new Date().toISOString()
    });

  } catch (err) {
    console.error('Error fetching best results per model:', err);
    res.status(500).json({ error: 'Failed to fetch best results per model' });
  }
});

/**
 * Get jobs for a specific SKU
 * @route GET /jobs
 */
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { sku, datasetId, cycleId, modelId, method, status } = req.query;
    const userId = req.user.id;
    const companyId = req.user.company_id;

    if (!userId || !companyId) {
      return res.status(400).json({ error: 'User ID and company ID are required' });
    }

    // Check if optimization_jobs table exists
    const tableCheck = await pgPool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'optimization_jobs'
      );
    `);

    if (!tableCheck.rows[0].exists) {
      console.log('Database tables not initialized yet, returning empty jobs');
      return res.json({ jobs: [] });
    }

    let query = `
      SELECT job.* FROM optimization_jobs job
      LEFT JOIN datasets dataset ON dataset.id = job.dataset_id
      LEFT JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
      WHERE job.user_id = $1 AND job.company_id = $2
    `;
    const params = [userId, companyId];
    query += appendTenantScopeFilter(req, params, {
      division: 'COALESCE(dataset.division_id, cycle.division_id)',
      salesZone: 'COALESCE(job.sales_zone_id, dataset.sales_zone_id)',
    });

    if (sku) {
      query += ` AND job.sku_code = $${params.length + 1}`;
      params.push(sku);
    }

    if (datasetId) {
      query += ` AND job.dataset_id = $${params.length + 1}`;
      params.push(datasetId);
    }
    if (cycleId) {
      query += ` AND job.sop_cycle_id = $${params.length + 1}`;
      params.push(cycleId);
    }

    if (modelId) {
      query += ` AND job.method = $${params.length + 1}`;
      params.push(modelId);
    }

    if (method) {
      query += ` AND job.method = $${params.length + 1}`;
      params.push(method);
    }

    if (status) {
      query += ` AND job.status = $${params.length + 1}`;
      params.push(status);
    }

    query += ` ORDER BY job.created_at DESC`;

    const result = await pgPool.query(query, params);

    res.json({ jobs: result.rows });

  } catch (err) {
    console.error('Error fetching jobs:', err);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
});

/**
 * Create a new job
 * @route POST /jobs
 */
router.post('/', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();

  try {
    const {
      sku,
      skus,
      modelId,
      models,
      method = 'grid',
      datasetId,
      cycleId,
      salesZoneId,
      cycleZoneId,
      reason,
      parameters,
      batchId,
      batchTimestamp,
      optimizationHash,
      metricWeights,
      searchStrategy = 'grid',
      randomSeed = 42,
      randomCandidates = 50
    } = req.body;
    const userId = req.user.id;
    const companyId = req.user.company_id;
    const skuList = [...new Set([...(Array.isArray(skus) ? skus : []), ...(sku ? [sku] : [])])];
    const modelList = [...new Set([...(Array.isArray(models) ? models : []), ...(modelId ? [modelId] : [])])];

    if (skuList.length === 0 || modelList.length === 0 || !datasetId || !cycleId) {
      return res.status(400).json({ error: 'At least one SKU, model, dataset ID, and cycle ID are required' });
    }

    const datasetResult = await client.query(
      `SELECT id, metadata
       FROM datasets
       WHERE id = $1 AND company_id = $2 AND status = $3`,
      [datasetId, companyId, 'active']
    );
    if (datasetResult.rows.length === 0) {
      return res.status(404).json({ error: 'Dataset not found' });
    }
    const cycleResult = await client.query(
      `SELECT sc.id, fcz.id AS cycle_zone_id, fcz.sales_zone_id,
              fcz.cleaning_snapshot, fcz.cleaning_revision, fcz.configuration
       FROM sop_cycles sc
       JOIN forecast_cycle_zones fcz ON fcz.sop_cycle_id = sc.id
       WHERE sc.id = $1
         AND sc.company_id = $2
         AND sc.status IN ('draft', 'active')
         AND fcz.dataset_version_id = $3
         AND fcz.status NOT IN ('excluded', 'finalized')
         AND ($4::integer IS NULL OR fcz.sales_zone_id = $4)
         AND ($5::integer IS NULL OR fcz.id = $5)`,
      [
        cycleId,
        companyId,
        datasetId,
        Number.isInteger(Number(salesZoneId)) ? Number(salesZoneId) : null,
        Number.isInteger(Number(cycleZoneId)) ? Number(cycleZoneId) : null
      ]
    );
    if (cycleResult.rows.length === 0) {
      return res.status(404).json({ error: 'Cycle not found or dataset is not attached to it' });
    }

    const resolvedCycleZoneId = cycleResult.rows[0].cycle_zone_id;
    const resolvedSalesZoneId = cycleResult.rows[0].sales_zone_id;
    await client.query('BEGIN');
    const existingCleaningSnapshot = cycleResult.rows[0].cleaning_snapshot || {};
    const snapshotNeedsUpgrade = !existingCleaningSnapshot.datasetVersionId;
    const cleaningSnapshot = snapshotNeedsUpgrade
      ? {
          version: 1,
          ...(datasetResult.rows[0].metadata?.cleaningMetadata || {}),
          ...existingCleaningSnapshot,
          frozenAt: new Date().toISOString(),
          frozenBy: userId,
          datasetVersionId: Number(datasetId)
        }
      : existingCleaningSnapshot;
    let cleaningRevision = Number(cycleResult.rows[0].cleaning_revision || 0);
    if (snapshotNeedsUpgrade) {
      const frozen = await client.query(
        `UPDATE forecast_cycle_zones
         SET cleaning_snapshot = $1,
             cleaning_revision = cleaning_revision + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND company_id = $3
         RETURNING cleaning_revision`,
        [cleaningSnapshot, resolvedCycleZoneId, companyId]
      );
      cleaningRevision = Number(frozen.rows[0].cleaning_revision);
    }
    const cleaningSnapshotHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(cleaningSnapshot))
      .digest('hex');
    const jobs = [];
    let jobsMerged = 0;
    let jobsCreated = 0;
    let jobsSkipped = 0;

    const frequency = datasetResult.rows[0].metadata?.summary?.frequency || 'monthly';
    const seasonalPeriodByFrequency = {
      daily: 7,
      weekly: 52,
      monthly: 12,
      quarterly: 4,
      yearly: 1
    };
    const seasonalPeriod = seasonalPeriodByFrequency[frequency] || 12;
    const cycleConfiguration = cycleResult.rows[0].configuration || {};
    const evaluationConfig = {
      horizon: Math.max(1, Number(cycleConfiguration.validationPeriods || 6)),
      tuningFolds: Math.max(1, Number(cycleConfiguration.tuningFolds || 3)),
      finalFolds: 1
      ,
      searchStrategy,
      randomSeed: Number(randomSeed) || 42,
      randomCandidates: Math.max(1, Number(randomCandidates) || 50)
    };
    const observationCounts = await client.query(
      `SELECT sku_code, COUNT(*)::integer AS observations
       FROM time_series_data
       WHERE dataset_id = $1 AND sku_code = ANY($2::text[])
       GROUP BY sku_code`,
      [datasetId, skuList]
    );
    const observationsBySku = new Map(
      observationCounts.rows.map(row => [row.sku_code, Number(row.observations)])
    );
    for (const skuCode of skuList) {
      for (const submittedModelId of modelList) {
        const definition = getModelDefinition(submittedModelId);
        const requestedModelId = getCanonicalModelId(submittedModelId);
        const engineModelId = getEngineModelId(submittedModelId);
        if (!definition || !requestedModelId || !engineModelId) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: `Unknown model ID: ${submittedModelId}` });
        }
        const optimizationParameters = definition.ModelClass.metadata?.optimizationParameters;
        const hasTunableParameters = Array.isArray(optimizationParameters)
          ? optimizationParameters.length > 1
          : Object.keys(optimizationParameters || {}).length > 0;
        const minTraining = getMinimumTrainingObservations(
          submittedModelId,
          seasonalPeriod
        );
        const requiredObservations = minTraining
          + (evaluationConfig.horizon * (hasTunableParameters ? 2 : 1));
        const observations = observationsBySku.get(skuCode) || 0;
        const eligible = observations >= requiredObservations;
        const eligibilityExplanation = eligible
          ? null
          : `${definition.id} needs at least ${requiredObservations} observations `
            + `(${minTraining} training + ${evaluationConfig.horizon} final`
            + `${hasTunableParameters ? ` + ${evaluationConfig.horizon} tuning` : ''}), `
            + `but ${skuCode} has ${observations}.`;
        const eligibility = {
          eligible,
          reason: eligible ? null : 'insufficient_observations',
          explanation: eligibilityExplanation,
          observations,
          requiredObservations,
          minTrainingObservations: minTraining,
          horizon: evaluationConfig.horizon,
          requiresTuningHoldout: hasTunableParameters,
          frequency,
          seasonalPeriod
        };
        const jobHash = optimizationHash && skuList.length === 1 && modelList.length === 1
          ? optimizationHash
          : crypto.createHash('sha256').update(JSON.stringify({
              companyId,
              datasetId,
              cycleId,
              salesZoneId: resolvedSalesZoneId,
              cycleZoneId: resolvedCycleZoneId,
              skuCode,
              requestedModelId,
              method,
              parameters: parameters || {},
              metricWeights: metricWeights || null,
              cleaningRevision,
              cleaningSnapshotHash
            })).digest('hex');

        if (eligible) {
          const existing = await client.query(
            `SELECT id, optimization_id, status
             FROM optimization_jobs
             WHERE company_id = $1
               AND optimization_hash = $2
               AND status IN ('pending', 'running', 'completed')
             ORDER BY created_at DESC
             LIMIT 1`,
            [companyId, jobHash]
          );

          if (existing.rows.length > 0) {
            jobsMerged++;
            jobs.push({ ...existing.rows[0], merged: true });
            continue;
          }
        }

        const optimizationId = crypto.randomUUID();
        const payload = {
          sku: skuCode,
          modelTypes: [engineModelId],
          requestedModelId,
          optimizationType: method,
          datasetId: Number(datasetId),
          cycleId: Number(cycleId),
          salesZoneId: resolvedSalesZoneId,
          cycleZoneId: resolvedCycleZoneId,
          parameters: parameters || {},
          metricWeights: metricWeights || null,
          frequency,
          seasonalPeriod,
          cleaningRevision,
          cleaningSnapshotHash,
          cleaningSnapshot,
          cycleConfiguration,
          evaluationConfig,
          eligibility,
          batchTimestamp: batchTimestamp || Date.now()
        };
        const result = await client.query(
          `INSERT INTO optimization_jobs (
             sku_code, method, dataset_id, sop_cycle_id, sales_zone_id, cycle_zone_id,
             reason, payload, batch_id, user_id, company_id, status, progress,
             error, completed_at, optimization_id, optimization_hash
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
             $12, $13, $14, $15, $16, $17
           )
           RETURNING id, optimization_id, sku_code, method, status`,
          [
            skuCode,
            method,
            datasetId,
            cycleId,
            resolvedSalesZoneId,
            resolvedCycleZoneId,
            reason || null,
            payload,
            batchId || optimizationId,
            userId,
            companyId,
            eligible ? 'pending' : 'skipped',
            eligible ? 0 : 100,
            eligibilityExplanation,
            eligible ? null : new Date(),
            optimizationId,
            jobHash
          ]
        );
        jobs.push(result.rows[0]);
        if (eligible) {
          jobsCreated++;
        } else {
          jobsSkipped++;
        }
      }
    }

    await client.query(
      `UPDATE forecast_cycle_zones
       SET status = CASE
             WHEN status = 'finalized' THEN status
             WHEN EXISTS (
               SELECT 1
               FROM optimization_jobs
               WHERE cycle_zone_id = $1
                 AND company_id = $2
                 AND status IN ('pending', 'running')
             ) THEN 'optimizing'
             WHEN EXISTS (
               SELECT 1
               FROM optimization_jobs
               WHERE cycle_zone_id = $1
                 AND company_id = $2
                 AND status = 'completed'
             ) THEN 'review'
             ELSE 'ready'
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND company_id = $2`,
      [resolvedCycleZoneId, companyId]
    );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      jobs,
      jobsCreated,
      jobsSkipped,
      jobsMerged,
      optimizationId: jobs.find(job => !job.merged)?.optimization_id || jobs[0]?.optimization_id,
      message: jobsCreated > 0
        ? 'Eligible optimization jobs queued; ineligible jobs were recorded as skipped.'
        : 'No eligible optimization jobs were queued; ineligible jobs were recorded as skipped.'
    });

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creating job:', err);
    res.status(500).json({ error: 'Failed to create job' });
  } finally {
    client.release();
  }
});

router.post('/clear-completed', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const targets = await client.query(
      `SELECT job.id,
              (
                cycle.is_completed = TRUE
                AND EXISTS (
                  SELECT 1
                  FROM forecast_zone_finalizations finalization
                  WHERE finalization.company_id = job.company_id
                    AND finalization.sop_cycle_id = job.sop_cycle_id
                    AND finalization.cycle_zone_id = job.cycle_zone_id
                )
              ) AS is_protected
       FROM optimization_jobs job
       JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       WHERE job.company_id = $1
         AND job.user_id = $2
         AND job.status IN ('completed', 'cancelled', 'skipped')
         AND job.queue_dismissed_at IS NULL
       FOR UPDATE OF job`,
      [req.user.company_id, req.user.id]
    );
    const removableIds = targets.rows.filter(row => !row.is_protected).map(row => row.id);
    const protectedIds = targets.rows.filter(row => row.is_protected).map(row => row.id);
    let removed = 0;
    let dismissed = 0;
    if (removableIds.length > 0) {
      await client.query(
        `DELETE FROM forecasts
         WHERE company_id = $1 AND job_id = ANY($2::int[])`,
        [req.user.company_id, removableIds]
      );
      const result = await client.query(
        `DELETE FROM optimization_jobs
         WHERE company_id = $1 AND user_id = $2 AND id = ANY($3::int[])`,
        [req.user.company_id, req.user.id, removableIds]
      );
      removed = result.rowCount;
    }
    if (protectedIds.length > 0) {
      const result = await client.query(
      `UPDATE optimization_jobs
       SET queue_dismissed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE company_id = $1 AND user_id = $2 AND id = ANY($3::int[])`,
        [req.user.company_id, req.user.id, protectedIds]
      );
      dismissed = result.rowCount;
    }
    await client.query('COMMIT');
    res.json({ success: true, removed, dismissed });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[jobs:clear-completed] Error:', error);
    res.status(500).json({
      error: 'Failed to clear completed jobs',
      details: error.message,
    });
  } finally {
    client.release();
  }
});

router.post('/reset', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const activeJobs = await client.query(
      `SELECT id
       FROM optimization_jobs
       WHERE company_id = $1
         AND user_id = $2
         AND status IN ('pending', 'running')
         AND queue_dismissed_at IS NULL
       FOR UPDATE`,
      [req.user.company_id, req.user.id]
    );
    const activeJobIds = new Set(activeJobs.rows.map(row => row.id));
    const cancelled = await client.query(
      `UPDATE optimization_jobs
       SET status = 'cancelled',
           progress = 100,
           completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE company_id = $1
         AND user_id = $2
         AND status IN ('pending', 'running')
         AND queue_dismissed_at IS NULL`,
      [req.user.company_id, req.user.id]
    );
    const targets = await client.query(
      `SELECT job.id,
              (
                cycle.is_completed = TRUE
                AND EXISTS (
                  SELECT 1
                  FROM forecast_zone_finalizations finalization
                  WHERE finalization.company_id = job.company_id
                    AND finalization.sop_cycle_id = job.sop_cycle_id
                    AND finalization.cycle_zone_id = job.cycle_zone_id
                )
              ) AS is_protected
       FROM optimization_jobs job
       JOIN sop_cycles cycle ON cycle.id = job.sop_cycle_id
       WHERE job.company_id = $1
         AND job.user_id = $2
         AND job.queue_dismissed_at IS NULL
       FOR UPDATE OF job`,
      [req.user.company_id, req.user.id]
    );
    const removableIds = targets.rows
      .filter(row => !row.is_protected && !activeJobIds.has(row.id))
      .map(row => row.id);
    const protectedIds = targets.rows
      .filter(row => row.is_protected || activeJobIds.has(row.id))
      .map(row => row.id);
    let removed = 0;
    let dismissed = 0;
    if (removableIds.length > 0) {
      await client.query(
        `DELETE FROM forecasts
         WHERE company_id = $1 AND job_id = ANY($2::int[])`,
        [req.user.company_id, removableIds]
      );
      const result = await client.query(
        `DELETE FROM optimization_jobs
         WHERE company_id = $1 AND user_id = $2 AND id = ANY($3::int[])`,
        [req.user.company_id, req.user.id, removableIds]
      );
      removed = result.rowCount;
    }
    if (protectedIds.length > 0) {
      const result = await client.query(
      `UPDATE optimization_jobs
       SET queue_dismissed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE company_id = $1 AND user_id = $2 AND id = ANY($3::int[])`,
        [req.user.company_id, req.user.id, protectedIds]
      );
      dismissed = result.rowCount;
    }
    await client.query('COMMIT');
    res.json({
      success: true,
      cancelled: cancelled.rowCount,
      removed,
      dismissed,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[jobs:reset] Error:', error);
    res.status(500).json({
      error: 'Failed to reset jobs',
      details: error.message,
    });
  } finally {
    client.release();
  }
});

export default router;
