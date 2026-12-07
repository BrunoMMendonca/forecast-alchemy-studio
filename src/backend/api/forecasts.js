import express from 'express';
import { authenticateToken } from '../auth.js';
import { pgPool } from '../db.js';
import { getCanonicalModelId, getModelDefinition } from '../models/registry.js';

const router = express.Router();
const SELECTION_METHODS = new Set(['grid', 'ai', 'manual', 'random', 'bayesian']);

router.get('/lifecycle-context', authenticateToken, async (req, res) => {
  try {
    const cycleZoneId = Number(req.query.cycleZoneId);
    const skuCode = String(req.query.sku || '').trim();
    if (!Number.isInteger(cycleZoneId) || cycleZoneId <= 0 || !skuCode) {
      return res.status(400).json({ error: 'A cycleZoneId and SKU are required.' });
    }
    const result = await pgPool.query(
      `SELECT
         current_value.value AS current_phase,
         history.previous_value,
         history.value AS changed_to,
         history.changed_at,
         history.source_dataset_id,
         source_dataset.version_number AS source_version,
         zone.dataset_version_id AS selected_dataset_version_id,
         CASE
           WHEN history.id IS NULL THEN FALSE
           WHEN history.source_dataset_id = zone.dataset_version_id THEN TRUE
           WHEN source_dataset.source_id = zone.dataset_source_id
             AND history.changed_at >= zone.updated_at THEN TRUE
           ELSE FALSE
         END AS changed_for_cycle,
         COALESCE(zone.stale_skus ? sku.sku_code, FALSE) AS is_stale
       FROM forecast_cycle_zones zone
       JOIN skus sku
         ON sku.company_id = zone.company_id AND sku.sku_code = $3
       JOIN aggregatable_field_defs definition
         ON definition.company_id = zone.company_id
        AND definition.field_type = 'lifecycle'
       LEFT JOIN sku_aggregatable_values current_value
         ON current_value.sku_id = sku.id
        AND current_value.field_def_id = definition.id
       LEFT JOIN LATERAL (
         SELECT history_row.*
         FROM sku_aggregatable_value_history history_row
         WHERE history_row.company_id = zone.company_id
           AND history_row.sku_id = sku.id
           AND history_row.field_def_id = definition.id
         ORDER BY history_row.changed_at DESC, history_row.id DESC
         LIMIT 1
       ) history ON TRUE
       LEFT JOIN datasets source_dataset ON source_dataset.id = history.source_dataset_id
       WHERE zone.id = $1 AND zone.company_id = $2
       LIMIT 1`,
      [cycleZoneId, req.user.company_id, skuCode]
    );
    const row = result.rows[0];
    res.json({
      lifecycle: row ? {
        currentPhase: row.current_phase,
        previousPhase: row.previous_value,
        changedTo: row.changed_to,
        changedAt: row.changed_at,
        sourceDatasetId: row.source_dataset_id,
        sourceVersion: row.source_version,
        selectedDatasetVersionId: row.selected_dataset_version_id,
        changedForCycle: row.changed_for_cycle,
        isStale: row.is_stale
      } : null
    });
  } catch (error) {
    console.error('[forecast-lifecycle-context] Failed to load lifecycle context:', error);
    res.status(500).json({ error: 'Failed to load lifecycle context.' });
  }
});

router.get('/selections', authenticateToken, async (req, res) => {
  try {
    const cycleZoneId = Number(req.query.cycleZoneId);
    const sku = typeof req.query.sku === 'string' ? req.query.sku.trim() : '';
    if (!Number.isInteger(cycleZoneId) || cycleZoneId <= 0) {
      return res.status(400).json({ error: 'A valid cycleZoneId is required.' });
    }
    const params = [req.user.company_id, cycleZoneId];
    let skuFilter = '';
    if (sku) {
      params.push(sku);
      skuFilter = ` AND selection.sku_code = $${params.length}`;
    }
    const result = await pgPool.query(
      `SELECT selection.*
       FROM forecast_model_selections selection
       JOIN forecast_cycle_zones zone ON zone.id = selection.cycle_zone_id
       WHERE selection.company_id = $1
         AND selection.cycle_zone_id = $2
         AND zone.company_id = $1
         ${skuFilter}
       ORDER BY selection.sku_code`,
      params
    );
    res.json({ selections: result.rows });
  } catch (error) {
    console.error('[forecast-selections] Failed to load selections:', error);
    res.status(500).json({ error: 'Failed to load model selections.' });
  }
});

router.get('/results', authenticateToken, async (req, res) => {
  try {
    const cycleZoneId = Number(req.query.cycleZoneId);
    if (!Number.isInteger(cycleZoneId) || cycleZoneId <= 0) {
      return res.status(400).json({ error: 'A valid cycleZoneId is required.' });
    }
    const result = await pgPool.query(
      `SELECT DISTINCT ON (job.sku_code, canonical_model.model_id)
         forecast.id,
         job.sku_code,
         canonical_model.model_id,
         forecast.method_type,
         forecast.parameters,
         forecast.predictions,
         forecast.optimization_id,
         forecast.generated_at,
         score.composite_score
       FROM forecasts forecast
       JOIN optimization_jobs job ON job.id = forecast.job_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(
           job.payload ->> 'requestedModelId',
           job.payload -> 'modelTypes' ->> 0
         ) AS model_id
       ) canonical_model
       LEFT JOIN optimization_results result ON result.job_id = job.id
       LEFT JOIN LATERAL (
         SELECT MAX(
           CASE
             WHEN score_item ->> 'compositeScore' ~ '^-?[0-9]+([.][0-9]+)?$'
             THEN (score_item ->> 'compositeScore')::numeric
             ELSE NULL
           END
         ) AS composite_score
         FROM jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(result.scores) = 'array' THEN result.scores
             ELSE '[]'::jsonb
           END
         ) score_item
         WHERE COALESCE((score_item ->> 'success')::boolean, TRUE)
       ) score ON TRUE
       JOIN forecast_cycle_zones zone ON zone.id = forecast.cycle_zone_id
       WHERE forecast.company_id = $1
         AND forecast.cycle_zone_id = $2
         AND zone.company_id = $1
       ORDER BY
         job.sku_code,
         canonical_model.model_id,
        score.composite_score DESC NULLS LAST,
         forecast.generated_at DESC,
         forecast.id DESC`,
      [req.user.company_id, cycleZoneId]
    );
    const forecasts = result.rows.map(row => {
      const canonicalModelId = getCanonicalModelId(row.model_id) || row.model_id;
      const definition = getModelDefinition(canonicalModelId);
      return {
        id: row.id,
        sku: row.sku_code,
        model: canonicalModelId,
        modelId: canonicalModelId,
        displayName: definition?.ModelClass?.metadata?.displayName || canonicalModelId,
        method: row.method_type,
        parameters: row.parameters || {},
        predictions: row.predictions || [],
        compositeScore: row.composite_score === null
          ? undefined
          : Number(row.composite_score),
        optimizationId: row.optimization_id,
        generatedAt: row.generated_at
      };
    });
    res.json({ forecasts });
  } catch (error) {
    console.error('[forecast-results] Failed to load cycle-zone forecasts:', error);
    res.status(500).json({ error: 'Failed to load forecast results.' });
  }
});

router.put('/selections/:cycleZoneId/:sku', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleZoneId = Number(req.params.cycleZoneId);
    const skuCode = decodeURIComponent(req.params.sku || '').trim();
    const {
      selectedModelId,
      selectedMethod,
      parameterSets = {},
      selectedParameters = {},
      sourceOptimizationJobId = null,
      selectionSource = 'user',
      overrideReason = null
    } = req.body || {};
    const canonicalModelId = getCanonicalModelId(selectedModelId);
    if (!Number.isInteger(cycleZoneId) || cycleZoneId <= 0 || !skuCode) {
      return res.status(400).json({ error: 'A cycle zone and SKU are required.' });
    }
    if (!canonicalModelId || !getModelDefinition(canonicalModelId)) {
      return res.status(400).json({ error: 'Unknown model ID.' });
    }
    if (!SELECTION_METHODS.has(selectedMethod)) {
      return res.status(400).json({ error: 'Unsupported selection method.' });
    }
    if (!['user', 'automatic'].includes(selectionSource)) {
      return res.status(400).json({ error: 'Invalid selection source.' });
    }
    if (selectedMethod === 'manual' && !String(overrideReason || '').trim()) {
      return res.status(400).json({ error: 'A reason is required for manual overrides.' });
    }
    if (
      !parameterSets || Array.isArray(parameterSets) || typeof parameterSets !== 'object'
      || !selectedParameters || Array.isArray(selectedParameters)
      || typeof selectedParameters !== 'object'
    ) {
      return res.status(400).json({ error: 'Parameter sets must be JSON objects.' });
    }

    await client.query('BEGIN');
    const zoneResult = await client.query(
      `SELECT id, sop_cycle_id, sales_zone_id
       FROM forecast_cycle_zones
       WHERE id = $1 AND company_id = $2 AND status <> 'excluded'
       FOR UPDATE`,
      [cycleZoneId, req.user.company_id]
    );
    if (zoneResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle zone not found.' });
    }
    const zone = zoneResult.rows[0];
    let sourceJobId = null;
    if (sourceOptimizationJobId) {
      const jobResult = await client.query(
        `SELECT id
         FROM optimization_jobs
         WHERE id = $1 AND company_id = $2 AND cycle_zone_id = $3
           AND sku_code = $4 AND status = 'completed'`,
        [sourceOptimizationJobId, req.user.company_id, cycleZoneId, skuCode]
      );
      if (jobResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Source optimization job is not valid for this SKU.' });
      }
      sourceJobId = jobResult.rows[0].id;
    }
    const previousResult = await client.query(
      `SELECT *
       FROM forecast_model_selections
       WHERE cycle_zone_id = $1 AND sku_code = $2
       FOR UPDATE`,
      [cycleZoneId, skuCode]
    );
    const previous = previousResult.rows[0] || null;
    const mergedParameterSets = {
      ...(previous?.parameter_sets || {}),
      ...parameterSets,
      [selectedMethod]: selectedParameters
    };
    const selectionResult = await client.query(
      `INSERT INTO forecast_model_selections (
         company_id, sop_cycle_id, cycle_zone_id, sales_zone_id, sku_code,
         selected_model_id, selected_method, parameter_sets, selected_parameters,
         source_optimization_job_id, selection_source, override_reason,
         selected_by, selected_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP
       )
       ON CONFLICT (cycle_zone_id, sku_code)
       DO UPDATE SET
         selected_model_id = EXCLUDED.selected_model_id,
         selected_method = EXCLUDED.selected_method,
         parameter_sets = EXCLUDED.parameter_sets,
         selected_parameters = EXCLUDED.selected_parameters,
         source_optimization_job_id = EXCLUDED.source_optimization_job_id,
         selection_source = EXCLUDED.selection_source,
         override_reason = EXCLUDED.override_reason,
         inherited_from_selection_id = NULL,
         selected_by = EXCLUDED.selected_by,
         selected_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        req.user.company_id,
        zone.sop_cycle_id,
        cycleZoneId,
        zone.sales_zone_id,
        skuCode,
        canonicalModelId,
        selectedMethod,
        mergedParameterSets,
        selectedParameters,
        sourceJobId,
        selectionSource,
        overrideReason ? String(overrideReason).trim() : null,
        req.user.id
      ]
    );
    const selection = selectionResult.rows[0];
    await client.query(
      `INSERT INTO forecast_model_selection_events (
         selection_id, company_id, sop_cycle_id, cycle_zone_id, sku_code,
         event_type, previous_value, new_value, reason, changed_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        selection.id,
        req.user.company_id,
        zone.sop_cycle_id,
        cycleZoneId,
        skuCode,
        previous ? 'changed' : 'selected',
        previous,
        selection,
        overrideReason ? String(overrideReason).trim() : null,
        req.user.id
      ]
    );
    await client.query('COMMIT');
    res.json({ selection });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[forecast-selections] Failed to save selection:', error);
    res.status(500).json({ error: 'Failed to save model selection.', details: error.message });
  } finally {
    client.release();
  }
});

router.get('/optimization/:optimizationId', authenticateToken, async (req, res) => {
  try {
    const { optimizationId } = req.params;
    const datasetId = Number(req.query.datasetId);
    const sku = req.query.sku;
    const params = [req.user.company_id, optimizationId];
    let filters = '';

    if (Number.isInteger(datasetId) && datasetId > 0) {
      params.push(datasetId);
      filters += ` AND forecast.dataset_id = $${params.length}`;
    }
    if (sku) {
      params.push(sku);
      filters += ` AND job.sku_code = $${params.length}`;
    }

    const result = await pgPool.query(
      `SELECT
         forecast.id,
         forecast.company_id,
         forecast.dataset_id,
         forecast.sop_cycle_id,
         forecast.sales_zone_id,
         forecast.cycle_zone_id,
         forecast.method_type,
         forecast.periods,
         forecast.parameters,
         forecast.predictions,
         forecast.optimization_id,
         forecast.generated_at,
         job.sku_code,
         job.payload
       FROM forecasts forecast
       JOIN optimization_jobs job ON job.id = forecast.job_id
       WHERE forecast.company_id = $1
         AND forecast.optimization_id = $2
         ${filters}
       ORDER BY forecast.generated_at DESC, forecast.id DESC`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No forecasts found for this optimization.' });
    }

    const forecasts = result.rows.map(row => ({
      id: row.id,
      companyId: row.company_id,
      datasetId: row.dataset_id,
      cycleId: row.sop_cycle_id,
      salesZoneId: row.sales_zone_id,
      cycleZoneId: row.cycle_zone_id,
      sku: row.sku_code,
      modelId: getCanonicalModelId(
        row.payload?.requestedModelId || row.payload?.modelTypes?.[0]
      ) || row.payload?.requestedModelId || row.payload?.modelTypes?.[0],
      method: row.method_type,
      periods: row.periods,
      parameters: row.parameters,
      predictions: row.predictions,
      optimizationId: row.optimization_id,
      generatedAt: row.generated_at
    }));

    res.json({ success: true, forecasts });
  } catch (error) {
    console.error('[forecasts] Failed to load optimization forecasts:', error);
    res.status(500).json({ error: 'Failed to load optimization forecasts.' });
  }
});

export default router;
