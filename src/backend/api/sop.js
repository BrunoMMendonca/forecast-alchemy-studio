import express from 'express';
import { appendTenantScopeFilter, authenticateToken } from '../auth.js';
import { pgPool } from '../db.js';
import {
  approveCleaningRevision,
  CleaningConflictError,
  cleaningApiResponse,
  CleaningValidationError,
  createCleaningAnalysisRevision,
  inheritApprovedCleaningRevision,
  loadCycleZoneForCleaning,
  loadCleaningState,
  updateCleaningDecisions,
} from '../cleaning/CycleZoneCleaningService.js';
import { analyzeDatasetSeries } from '../cleaning/CleaningIntelligenceEngine.js';

const router = express.Router();

const parseCycleId = value => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const sendCleaningError = (res, error) => {
  if (error instanceof CleaningConflictError) {
    return res.status(409).json({ error: error.message, code: error.code });
  }
  if (error instanceof CleaningValidationError) {
    return res.status(400).json({ error: error.message, code: error.code });
  }
  console.error('[sop-cycles:cleaning] Error:', error);
  return res.status(500).json({
    error: 'The cleaning operation could not be completed.',
    details: error.message,
  });
};

router.get('/', authenticateToken, async (req, res) => {
  try {
    const datasetId = parseCycleId(req.query.datasetId);
    const divisionId = parseCycleId(req.query.divisionId);
    const params = [req.user.company_id];
    let filters = '';
    const visibleZonesFilter = appendTenantScopeFilter(req, params, {
      division: 'sc.division_id',
      salesZone: 'fcz.sales_zone_id',
    });
    const visibleJobsFilter = appendTenantScopeFilter(req, params, {
      division: 'sc.division_id',
      salesZone: 'oj.sales_zone_id',
    });
    const visibleCyclesFilter = appendTenantScopeFilter(req, params, {
      division: 'sc.division_id',
      salesZone: placeholder => `EXISTS (
        SELECT 1 FROM forecast_cycle_zones role_zone
        WHERE role_zone.sop_cycle_id = sc.id
          AND role_zone.sales_zone_id = ${placeholder}
      )`,
    });
    if (datasetId) {
      params.push(datasetId);
      filters += `
        AND EXISTS (
          SELECT 1 FROM forecast_cycle_zones zone_filter
          WHERE zone_filter.sop_cycle_id = sc.id
            AND zone_filter.dataset_version_id = $${params.length}
        )`;
    }
    if (divisionId) {
      params.push(divisionId);
      filters += ` AND sc.division_id = $${params.length}`;
    }

    const result = await pgPool.query(
      `SELECT
         sc.id,
         sc.division_id,
         sc.name,
         sc.description,
         sc.start_date,
         sc.end_date,
         sc.cut_off_date,
         sc.status,
         sc.is_current,
         sc.is_completed,
         sc.frequency,
         sc.settings,
         sc.inherited_from_cycle_id,
         sc.final_version,
         sc.finalized_at,
         sc.finalized_by,
         sc.created_at,
         sc.updated_at,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'cycleZoneId', fcz.id,
                 'salesZoneId', sz.id,
                 'salesZoneName', sz.name,
                 'status', fcz.status,
                 'datasetSourceId', fcz.dataset_source_id,
                 'datasetVersionId', fcz.dataset_version_id,
                 'datasetVersion', d.version_number,
                 'datasetName', d.name,
                 'staleSkus', fcz.stale_skus,
                 'exclusionReason', fcz.exclusion_reason,
                 'finalizedVersion', fcz.finalized_version,
                 'finalizedAt', fcz.finalized_at
               ) ORDER BY sz.name
             )
             FROM forecast_cycle_zones fcz
             JOIN sales_zones sz ON sz.id = fcz.sales_zone_id
             LEFT JOIN datasets d ON d.id = fcz.dataset_version_id
             WHERE fcz.sop_cycle_id = sc.id
               ${visibleZonesFilter}
           ),
           '[]'::json
         ) AS zones,
         COALESCE((
           SELECT COUNT(*) FROM optimization_jobs oj
           WHERE oj.sop_cycle_id = sc.id AND oj.status IN ('pending', 'running')
             ${visibleJobsFilter}
         ), 0)::integer AS active_jobs,
         COALESCE((
           SELECT COUNT(*) FROM optimization_jobs oj
           WHERE oj.sop_cycle_id = sc.id AND oj.status = 'failed'
             ${visibleJobsFilter}
         ), 0)::integer AS failed_jobs,
         COALESCE((
           SELECT COUNT(*) FROM optimization_jobs oj
           WHERE oj.sop_cycle_id = sc.id AND oj.status = 'completed'
             ${visibleJobsFilter}
         ), 0)::integer AS completed_jobs
       FROM sop_cycles sc
       WHERE sc.company_id = $1
         AND sc.status <> 'archived'
         ${visibleCyclesFilter}
         ${filters}
       ORDER BY sc.start_date DESC, sc.created_at DESC`,
      params
    );

    res.json({ cycles: result.rows });
  } catch (error) {
    console.error('[sop-cycles:list] Error:', error);
    res.status(500).json({ error: 'Failed to load forecast cycles.', details: error.message });
  }
});

router.post('/', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const {
      name,
      description,
      startDate,
      endDate,
      cutOffDate,
      frequency = 'monthly',
      divisionId,
      excludedSalesZoneIds = [],
      datasetId,
      datasetIds,
      inheritFromCycleId,
      settings,
    } = req.body;
    const sourceCycleId = parseCycleId(inheritFromCycleId);
    const requestedDivisionId = parseCycleId(divisionId);
    const requestedDatasetIds = [...new Set([
      ...(Array.isArray(datasetIds) ? datasetIds : []),
      ...(datasetId ? [datasetId] : []),
    ].map(Number).filter(id => Number.isInteger(id) && id > 0))];

    if (!name?.trim() || !startDate) {
      return res.status(400).json({ error: 'Cycle name and start date are required.' });
    }
    if (!['weekly', 'monthly', 'quarterly', 'yearly'].includes(frequency)) {
      return res.status(400).json({ error: 'Invalid cycle frequency.' });
    }

    await client.query('BEGIN');
    let inheritedSettings = {};
    let inheritedDatasetIds = [];
    let inheritedDivisionId = null;
    if (sourceCycleId) {
      const source = await client.query(
        `SELECT settings, division_id
         FROM sop_cycles
         WHERE id = $1 AND company_id = $2`,
        [sourceCycleId, req.user.company_id]
      );
      if (source.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Source cycle not found.' });
      }
      inheritedSettings = source.rows[0].settings || {};
      inheritedDivisionId = source.rows[0].division_id;
      const sourceDatasets = await client.query(
        `SELECT dataset_version_id AS dataset_id
         FROM forecast_cycle_zones
         WHERE sop_cycle_id = $1 AND dataset_version_id IS NOT NULL`,
        [sourceCycleId]
      );
      inheritedDatasetIds = sourceDatasets.rows.map(row => row.dataset_id);
    }

    const effectiveDivisionId = requestedDivisionId || inheritedDivisionId;
    if (!effectiveDivisionId && requestedDatasetIds.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'A division is required for a forecast cycle.' });
    }

    const ownedDatasets = requestedDatasetIds.length > 0 ? await client.query(
      `SELECT id, division_id, sales_zone_id, source_id, metadata, updated_at
       FROM datasets
       WHERE company_id = $1 AND status = 'active' AND id = ANY($2::int[])`,
      [req.user.company_id, requestedDatasetIds]
    ) : { rows: [] };
    if (requestedDatasetIds.length > 0 && ownedDatasets.rows.length !== requestedDatasetIds.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'One or more datasets are unavailable.' });
    }
    const scopedDivisionIds = [...new Set(ownedDatasets.rows.map(dataset => dataset.division_id ?? null))];
    if (scopedDivisionIds.length > 1) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'All datasets in a cycle must belong to the same division.' });
    }

    const cycleResult = await client.query(
      `INSERT INTO sop_cycles (
         company_id, division_id, name, description, start_date, end_date, cut_off_date,
         status, is_current, is_completed, frequency, inherited_from_cycle_id,
         settings, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', false, false, $8, $9, $10, $11)
       RETURNING *`,
      [
        req.user.company_id,
        effectiveDivisionId || scopedDivisionIds[0],
        name.trim(),
        description || null,
        startDate,
        endDate || null,
        cutOffDate || null,
        frequency,
        sourceCycleId,
        { ...inheritedSettings, ...(settings || {}) },
        req.user.id,
      ]
    );
    const cycle = cycleResult.rows[0];

    const excludedZoneIds = new Set(
      (Array.isArray(excludedSalesZoneIds) ? excludedSalesZoneIds : [])
        .map(Number).filter(Number.isInteger)
    );
    let cycleZones;
    if (effectiveDivisionId) {
      const zoneResult = await client.query(
        `SELECT
           sz.id AS sales_zone_id,
           sz.name AS sales_zone_name,
           ds.id AS dataset_source_id,
           latest.id AS dataset_version_id,
           latest.version_number
         FROM division_sales_zones dsz
         JOIN sales_zones sz
           ON sz.id = dsz.sales_zone_id AND sz.is_active = TRUE
         LEFT JOIN dataset_sources ds
           ON ds.company_id = dsz.company_id
          AND ds.division_id = dsz.division_id
          AND ds.sales_zone_id = dsz.sales_zone_id
          AND ds.status = 'active'
         LEFT JOIN LATERAL (
           SELECT d.id, d.version_number
           FROM datasets d
           WHERE d.source_id = ds.id AND d.status = 'active'
           ORDER BY d.version_number DESC NULLS LAST, d.uploaded_at DESC, d.id DESC
           LIMIT 1
         ) latest ON TRUE
         WHERE dsz.company_id = $1
           AND dsz.division_id = $2
           AND dsz.is_active = TRUE
         ORDER BY sz.name`,
        [req.user.company_id, effectiveDivisionId]
      );
      cycleZones = zoneResult.rows;
    } else {
      cycleZones = ownedDatasets.rows.map(dataset => ({
        sales_zone_id: dataset.sales_zone_id,
        dataset_source_id: dataset.source_id,
        dataset_version_id: dataset.id
      })).filter(zone => zone.sales_zone_id);
    }
    if (cycleZones.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This division has no assigned sales zones.' });
    }

    for (const zone of cycleZones) {
      const isExcluded = excludedZoneIds.has(zone.sales_zone_id);
      let inheritedModels = {};
      if (sourceCycleId) {
        const inherited = await client.query(
          `SELECT fzf.selected_models
           FROM forecast_zone_finalizations fzf
           WHERE fzf.sop_cycle_id = $1 AND fzf.sales_zone_id = $2
           ORDER BY fzf.version DESC LIMIT 1`,
          [sourceCycleId, zone.sales_zone_id]
        );
        inheritedModels = inherited.rows[0]?.selected_models || {};
      }
      const cycleZoneResult = await client.query(
        `INSERT INTO forecast_cycle_zones (
           company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
           dataset_version_id, status, configuration, inherited_model_choices,
           exclusion_reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          req.user.company_id, cycle.id, zone.sales_zone_id,
          zone.dataset_source_id || null, zone.dataset_version_id || null,
          isExcluded ? 'excluded' : (zone.dataset_version_id ? 'draft' : 'stale'),
          { ...inheritedSettings, ...(settings || {}) },
          inheritedModels,
          isExcluded ? 'Excluded when cycle was created' : null
        ]
      );
      if (sourceCycleId) {
        await inheritApprovedCleaningRevision(client, {
          companyId: req.user.company_id,
          sourceCycleId,
          salesZoneId: zone.sales_zone_id,
          targetCycleZoneId: cycleZoneResult.rows[0].id,
          datasetVersionId: zone.dataset_version_id || null,
          actorId: req.user.id,
        });
        await client.query(
          `WITH inherited AS (
             SELECT selection.*
             FROM forecast_model_selections selection
             JOIN forecast_cycle_zones source_zone
               ON source_zone.id = selection.cycle_zone_id
             WHERE selection.company_id = $1
               AND selection.sop_cycle_id = $2
               AND source_zone.sales_zone_id = $3
           ),
           inserted AS (
             INSERT INTO forecast_model_selections (
               company_id, sop_cycle_id, cycle_zone_id, sales_zone_id, sku_code,
               selected_model_id, selected_method, parameter_sets, selected_parameters,
               selection_source, override_reason, inherited_from_selection_id,
               selected_by, selected_at
             )
             SELECT
               $1, $4, $5, $3, inherited.sku_code,
               inherited.selected_model_id, inherited.selected_method,
               inherited.parameter_sets, inherited.selected_parameters,
               'inherited', inherited.override_reason, inherited.id,
               $6, CURRENT_TIMESTAMP
             FROM inherited
             ON CONFLICT (cycle_zone_id, sku_code) DO NOTHING
             RETURNING *
           )
           INSERT INTO forecast_model_selection_events (
             selection_id, company_id, sop_cycle_id, cycle_zone_id, sku_code,
             event_type, previous_value, new_value, reason, changed_by
           )
           SELECT
             inserted.id, $1, $4, $5, inserted.sku_code,
             'inherited', NULL, to_jsonb(inserted),
             'Inherited from previous forecast cycle', $6
           FROM inserted`,
          [
            req.user.company_id,
            sourceCycleId,
            zone.sales_zone_id,
            cycle.id,
            cycleZoneResult.rows[0].id,
            req.user.id
          ]
        );
      }
    }

    if (sourceCycleId) {
      await client.query(
        `INSERT INTO sop_cycle_extensions (
           company_id, source_cycle_id, target_cycle_id, extension_type,
           status, metadata, created_by, completed_at
         ) VALUES ($1, $2, $3, 'copy', 'completed', $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT (source_cycle_id, target_cycle_id) DO NOTHING`,
        [
          req.user.company_id,
          sourceCycleId,
          cycle.id,
          { inheritedSettings: true, inheritedDatasets: requestedDatasetIds.length === 0 },
          req.user.id,
        ]
      );
    }

    await client.query('COMMIT');
    const createdZones = await client.query(
      `SELECT fcz.*, sz.name AS sales_zone_name, d.version_number
       FROM forecast_cycle_zones fcz
       JOIN sales_zones sz ON sz.id = fcz.sales_zone_id
       LEFT JOIN datasets d ON d.id = fcz.dataset_version_id
       WHERE fcz.sop_cycle_id = $1
       ORDER BY sz.name`,
      [cycle.id]
    );
    res.status(201).json({ success: true, cycle: { ...cycle, zones: createdZones.rows } });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[sop-cycles:create] Error:', error);
    res.status(500).json({ error: 'Failed to create forecast cycle.', details: error.message });
  } finally {
    client.release();
  }
});

router.patch('/:cycleId', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const { name, description, status, settings, isCurrent } = req.body;
    if (!cycleId) return res.status(400).json({ error: 'Invalid cycle ID.' });
    if (status && !['draft', 'active', 'locked', 'completed', 'archived'].includes(status)) {
      return res.status(400).json({ error: 'Invalid cycle status.' });
    }

    const result = await pgPool.query(
      `UPDATE sop_cycles
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           status = COALESCE($3, status),
           settings = CASE WHEN $4::jsonb IS NULL THEN settings ELSE settings || $4::jsonb END,
           is_current = COALESCE($5, is_current),
           is_completed = CASE WHEN $3 = 'completed' THEN true ELSE is_completed END,
           completed_at = CASE WHEN $3 = 'completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,
           updated_by = $6,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7 AND company_id = $8
       RETURNING *`,
      [
        typeof name === 'string' && name.trim() ? name.trim() : null,
        typeof description === 'string' ? description : null,
        status || null,
        settings ? JSON.stringify(settings) : null,
        typeof isCurrent === 'boolean' ? isCurrent : null,
        req.user.id,
        cycleId,
        req.user.company_id,
      ]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Cycle not found.' });
    res.json({ success: true, cycle: result.rows[0] });
  } catch (error) {
    console.error('[sop-cycles:update] Error:', error);
    res.status(500).json({ error: 'Failed to update forecast cycle.', details: error.message });
  }
});

router.post('/:cycleId/datasets', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const datasetId = parseCycleId(req.body.datasetId);
    if (!cycleId || !datasetId) return res.status(400).json({ error: 'Cycle and dataset IDs are required.' });

    const result = await pgPool.query(
      `UPDATE forecast_cycle_zones zone
       SET dataset_version_id = dataset.id,
           dataset_source_id = dataset.source_id,
           status = 'draft',
           cleaning_snapshot = '{}'::jsonb,
           stale_skus = '[]'::jsonb,
           updated_at = CURRENT_TIMESTAMP
       FROM sop_cycles cycle, datasets dataset
       WHERE cycle.id = zone.sop_cycle_id
         AND cycle.id = $2
         AND cycle.company_id = $1
         AND cycle.status = 'draft'
         AND dataset.id = $3
         AND dataset.company_id = $1
         AND dataset.division_id = cycle.division_id
         AND dataset.sales_zone_id = zone.sales_zone_id
         AND dataset.status = 'active'
       RETURNING zone.*`,
      [
        req.user.company_id,
        cycleId,
        datasetId,
      ]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Cycle or dataset not found.' });
    res.status(201).json({ success: true, zone: result.rows[0] });
  } catch (error) {
    console.error('[sop-cycles:attach-dataset] Error:', error);
    res.status(500).json({ error: 'Failed to attach dataset.', details: error.message });
  }
});

router.delete('/:cycleId/datasets/:datasetId', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const datasetId = parseCycleId(req.params.datasetId);
    if (!cycleId || !datasetId) {
      return res.status(400).json({ error: 'Cycle and dataset IDs are required.' });
    }

    const result = await pgPool.query(
      `UPDATE forecast_cycle_zones zone
       SET dataset_version_id = NULL,
           dataset_source_id = NULL,
           status = 'draft',
           cleaning_snapshot = '{}'::jsonb,
           stale_skus = '[]'::jsonb,
           updated_at = CURRENT_TIMESTAMP
       FROM sop_cycles cycle
       WHERE cycle.id = zone.sop_cycle_id
         AND cycle.id = $1
         AND cycle.company_id = $3
         AND cycle.status = 'draft'
         AND zone.dataset_version_id = $2
       RETURNING zone.id`,
      [cycleId, datasetId, req.user.company_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Draft cycle dataset selection not found.' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('[sop-cycles:detach-dataset] Error:', error);
    res.status(500).json({ error: 'Failed to detach dataset.', details: error.message });
  }
});

router.get('/:cycleId/zones', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const params = [cycleId, req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'sc.division_id',
      salesZone: 'fcz.sales_zone_id',
    });
    const result = await pgPool.query(
      `SELECT
         fcz.*,
         sz.name AS sales_zone_name,
         sz.country_code,
         ds.name AS dataset_source_name,
         d.name AS dataset_version_name,
         d.version_number,
         d.dataset_hash,
         d.uploaded_at,
         COALESCE((
           SELECT COUNT(*) FROM optimization_jobs oj
           WHERE oj.cycle_zone_id = fcz.id AND oj.status IN ('pending', 'running')
         ), 0)::integer AS active_jobs,
         COALESCE((
           SELECT COUNT(*) FROM optimization_jobs oj
           WHERE oj.cycle_zone_id = fcz.id AND oj.status = 'failed'
         ), 0)::integer AS failed_jobs
       FROM forecast_cycle_zones fcz
       JOIN sop_cycles sc ON sc.id = fcz.sop_cycle_id
       JOIN sales_zones sz ON sz.id = fcz.sales_zone_id
       LEFT JOIN dataset_sources ds ON ds.id = fcz.dataset_source_id
       LEFT JOIN datasets d ON d.id = fcz.dataset_version_id
       WHERE fcz.sop_cycle_id = $1 AND sc.company_id = $2
         ${roleScopeFilter}
       ORDER BY sz.name`,
      params
    );
    res.json({ zones: result.rows });
  } catch (error) {
    console.error('[sop-cycles:zones] Error:', error);
    res.status(500).json({ error: 'Failed to load cycle sales zones.' });
  }
});

router.patch('/:cycleId/zones/:salesZoneId', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    const {
      status,
      exclusionReason,
      datasetVersionId,
      cleaningSnapshot,
      staleSkus,
      configuration,
    } = req.body;
    if (!cycleId || !salesZoneId) return res.status(400).json({ error: 'Invalid cycle or sales zone.' });
    if (status && !['draft', 'ready', 'stale', 'optimizing', 'review', 'finalized', 'excluded'].includes(status)) {
      return res.status(400).json({ error: 'Invalid cycle-zone status.' });
    }
    await client.query('BEGIN');
    let versionScope = null;
    if (datasetVersionId) {
      versionScope = await client.query(
        `SELECT d.id, d.source_id
         FROM datasets d
         JOIN dataset_sources ds ON ds.id = d.source_id
         JOIN sop_cycles sc ON sc.id = $1
         WHERE d.id = $2
           AND d.company_id = $3
           AND ds.division_id = sc.division_id
           AND ds.sales_zone_id = $4`,
        [cycleId, Number(datasetVersionId), req.user.company_id, salesZoneId]
      );
      if (versionScope.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Dataset version does not match this division and sales zone.' });
      }
    }
    const result = await client.query(
      `UPDATE forecast_cycle_zones fcz
       SET status = COALESCE($1, fcz.status),
           exclusion_reason = CASE
             WHEN $1 = 'excluded' THEN COALESCE($2, 'Excluded by user')
             WHEN $1 IS NOT NULL AND $1 <> 'excluded' THEN NULL
             ELSE fcz.exclusion_reason
           END,
           dataset_version_id = COALESCE($3, fcz.dataset_version_id),
           dataset_source_id = COALESCE($4, fcz.dataset_source_id),
           cleaning_snapshot = CASE WHEN $5::jsonb IS NULL THEN fcz.cleaning_snapshot ELSE $5::jsonb END,
           cleaning_revision = CASE WHEN $5::jsonb IS NULL THEN fcz.cleaning_revision ELSE fcz.cleaning_revision + 1 END,
           stale_skus = CASE WHEN $6::jsonb IS NULL THEN fcz.stale_skus ELSE $6::jsonb END,
           configuration = CASE WHEN $7::jsonb IS NULL THEN fcz.configuration ELSE fcz.configuration || $7::jsonb END,
           updated_at = CURRENT_TIMESTAMP
       FROM sop_cycles sc
       WHERE fcz.sop_cycle_id = sc.id
         AND fcz.sop_cycle_id = $8
         AND fcz.sales_zone_id = $9
         AND sc.company_id = $10
       RETURNING fcz.*`,
      [
        status || null,
        exclusionReason || null,
        datasetVersionId ? Number(datasetVersionId) : null,
        versionScope?.rows[0]?.source_id || null,
        cleaningSnapshot ? JSON.stringify(cleaningSnapshot) : null,
        Array.isArray(staleSkus) ? JSON.stringify(staleSkus) : null,
        configuration ? JSON.stringify(configuration) : null,
        cycleId,
        salesZoneId,
        req.user.company_id
      ]
    );
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle sales zone not found.' });
    }
    await client.query('COMMIT');
    res.json({ success: true, zone: result.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[sop-cycles:update-zone] Error:', error);
    res.status(500).json({ error: 'Failed to update cycle sales zone.', details: error.message });
  } finally {
    client.release();
  }
});

router.post('/:cycleId/zones/:salesZoneId/cleaning/analyze', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    if (!cycleId || !salesZoneId) {
      return res.status(400).json({ error: 'Invalid cycle or sales zone.' });
    }
    await client.query('BEGIN');
    const zone = await loadCycleZoneForCleaning(client, req, cycleId, salesZoneId);
    if (!zone) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle sales zone not found.' });
    }
    if (!zone.dataset_version_id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This cycle zone has no dataset version.' });
    }
    const rows = await client.query(
      `SELECT sku_code, date::text AS date, value
       FROM time_series_data
       WHERE company_id = $1 AND dataset_id = $2
       ORDER BY sku_code, date`,
      [zone.company_id, zone.dataset_version_id]
    );
    if (rows.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'The selected dataset version has no time-series rows.' });
    }
    const threshold = Number(req.body?.threshold);
    const analysis = analyzeDatasetSeries(rows.rows, {
      frequency: zone.cycle_frequency || 'monthly',
      ...(Number.isFinite(threshold) ? { threshold } : {}),
    });
    analysis.datasetVersionId = Number(zone.dataset_version_id);
    await createCleaningAnalysisRevision(
      client,
      req,
      cycleId,
      salesZoneId,
      analysis
    );
    const state = await loadCleaningState(client, req, cycleId, salesZoneId);
    await client.query('COMMIT');
    return res.status(201).json({
      success: true,
      cleaning: cleaningApiResponse(state),
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendCleaningError(res, error);
  } finally {
    client.release();
  }
});

router.get('/:cycleId/zones/:salesZoneId/cleaning', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    if (!cycleId || !salesZoneId) {
      return res.status(400).json({ error: 'Invalid cycle or sales zone.' });
    }
    const state = await loadCleaningState(
      pgPool,
      req,
      cycleId,
      salesZoneId,
      { skuCode: typeof req.query.skuCode === 'string' ? req.query.skuCode : undefined }
    );
    if (!state) return res.status(404).json({ error: 'Cycle sales zone not found.' });
    return res.json({ success: true, cleaning: cleaningApiResponse(state) });
  } catch (error) {
    return sendCleaningError(res, error);
  }
});

router.patch('/:cycleId/zones/:salesZoneId/cleaning/decisions', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    if (!cycleId || !salesZoneId) {
      return res.status(400).json({ error: 'Invalid cycle or sales zone.' });
    }
    await client.query('BEGIN');
    const result = await updateCleaningDecisions(
      client,
      req,
      cycleId,
      salesZoneId,
      req.body || {}
    );
    if (!result) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle sales zone not found.' });
    }
    await client.query('COMMIT');
    return res.json({ success: true, ...result });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendCleaningError(res, error);
  } finally {
    client.release();
  }
});

router.post('/:cycleId/zones/:salesZoneId/approve-cleaning', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    if (!cycleId || !salesZoneId) {
      return res.status(400).json({ error: 'Invalid cycle or sales zone.' });
    }
    await client.query('BEGIN');
    const result = await approveCleaningRevision(
      client,
      req,
      cycleId,
      salesZoneId
    );
    if (!result) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle zone or dataset version not found.' });
    }
    await client.query('COMMIT');
    return res.json({ success: true, ...result });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return sendCleaningError(res, error);
  } finally {
    client.release();
  }
});

router.get('/:cycleId/zones/:salesZoneId/finalizations', authenticateToken, async (req, res) => {
  try {
    const result = await pgPool.query(
      `SELECT fzf.*
       FROM forecast_zone_finalizations fzf
       JOIN sop_cycles sc ON sc.id = fzf.sop_cycle_id
       WHERE fzf.sop_cycle_id = $1
         AND fzf.sales_zone_id = $2
         AND sc.company_id = $3
       ORDER BY fzf.version DESC`,
      [Number(req.params.cycleId), Number(req.params.salesZoneId), req.user.company_id]
    );
    res.json({ finalizations: result.rows });
  } catch (error) {
    console.error('[sop-cycles:zone-finalizations] Error:', error);
    res.status(500).json({ error: 'Failed to load sales-zone finalizations.' });
  }
});

router.post('/:cycleId/zones/:salesZoneId/finalize', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const salesZoneId = parseCycleId(req.params.salesZoneId);
    const {
      forecasts,
      selectedModels = {},
      manualOverrides = {},
      overrideReasons = {},
      originalModelOutputs = [],
      exportHistory = [],
    } = req.body;
    if (!cycleId || !salesZoneId || !Array.isArray(forecasts) || forecasts.length === 0) {
      return res.status(400).json({ error: 'Cycle, sales zone, and final forecasts are required.' });
    }
    await client.query('BEGIN');
    const zoneResult = await client.query(
      `SELECT fcz.*, sc.settings
       FROM forecast_cycle_zones fcz
       JOIN sop_cycles sc ON sc.id = fcz.sop_cycle_id
       WHERE fcz.sop_cycle_id = $1
         AND fcz.sales_zone_id = $2
         AND sc.company_id = $3
         AND fcz.status <> 'excluded'
         AND fcz.dataset_version_id IS NOT NULL
       FOR UPDATE`,
      [cycleId, salesZoneId, req.user.company_id]
    );
    if (zoneResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle sales zone is unavailable for finalization.' });
    }
    const zone = zoneResult.rows[0];
    const version = Number(zone.finalized_version || 0) + 1;
    await client.query(
      `UPDATE forecasts
       SET is_final_forecast = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $1
       WHERE cycle_zone_id = $2 AND company_id = $3`,
      [req.user.id, zone.id, req.user.company_id]
    );
    const finalization = await client.query(
      `INSERT INTO forecast_zone_finalizations (
         company_id, sop_cycle_id, cycle_zone_id, sales_zone_id,
         dataset_version_id, version, cleaning_snapshot,
         configuration_snapshot, original_model_outputs, selected_models,
         manual_overrides, override_reasons, final_forecasts,
         export_history, finalized_by
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
       ) RETURNING *`,
      [
        req.user.company_id, cycleId, zone.id, salesZoneId,
        zone.dataset_version_id,
        version,
        JSON.stringify(zone.cleaning_snapshot || {}),
        JSON.stringify({ ...zone.settings, ...zone.configuration }),
        JSON.stringify(originalModelOutputs),
        JSON.stringify(selectedModels),
        JSON.stringify(manualOverrides),
        JSON.stringify(overrideReasons),
        JSON.stringify(forecasts),
        JSON.stringify(exportHistory),
        req.user.id
      ]
    );
    await client.query(
      `UPDATE forecast_cycle_zones
       SET status = 'finalized',
           finalized_version = $1,
           finalized_at = CURRENT_TIMESTAMP,
           finalized_by = $2,
           stale_skus = '[]'::jsonb,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [version, req.user.id, zone.id]
    );
    const unfinished = await client.query(
      `SELECT COUNT(*)::integer AS count
       FROM forecast_cycle_zones
       WHERE sop_cycle_id = $1 AND status NOT IN ('finalized', 'excluded')`,
      [cycleId]
    );
    if (unfinished.rows[0].count === 0) {
      await client.query(
        `UPDATE sop_cycles
         SET status = 'completed', is_completed = TRUE,
             completed_at = CURRENT_TIMESTAMP, finalized_at = CURRENT_TIMESTAMP,
             finalized_by = $1, updated_by = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND company_id = $3`,
        [req.user.id, cycleId, req.user.company_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      success: true,
      finalization: finalization.rows[0],
      cycleCompleted: unfinished.rows[0].count === 0
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[sop-cycles:finalize-zone] Error:', error);
    res.status(500).json({ error: 'Failed to finalize sales-zone forecast.', details: error.message });
  } finally {
    client.release();
  }
});

router.get('/:cycleId/finalizations', authenticateToken, async (req, res) => {
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    if (!cycleId) return res.status(400).json({ error: 'Invalid cycle ID.' });

    const result = await pgPool.query(
      `SELECT fcf.*
       FROM forecast_cycle_finalizations fcf
       JOIN sop_cycles sc ON sc.id = fcf.sop_cycle_id
       WHERE fcf.sop_cycle_id = $1 AND sc.company_id = $2
       ORDER BY fcf.version DESC`,
      [cycleId, req.user.company_id]
    );
    res.json({ finalizations: result.rows });
  } catch (error) {
    console.error('[sop-cycles:finalizations] Error:', error);
    res.status(500).json({ error: 'Failed to load finalization history.', details: error.message });
  }
});

router.post('/:cycleId/finalize', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const cycleId = parseCycleId(req.params.cycleId);
    const { forecasts, selectedModels, manualOverrides } = req.body;
    if (!cycleId || !Array.isArray(forecasts) || forecasts.length === 0) {
      return res.status(400).json({ error: 'A cycle and selected forecasts are required.' });
    }

    await client.query('BEGIN');
    const cycleResult = await client.query(
      `SELECT sc.id, sc.final_version
       FROM sop_cycles sc
       WHERE sc.id = $1
         AND sc.company_id = $2
         AND sc.status IN ('draft', 'active', 'locked', 'completed')
         AND EXISTS (
           SELECT 1 FROM forecast_cycle_zones zone
           WHERE zone.sop_cycle_id = sc.id
             AND zone.dataset_version_id IS NOT NULL
             AND zone.status <> 'excluded'
         )
       FOR UPDATE`,
      [cycleId, req.user.company_id]
    );
    if (cycleResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cycle not found.' });
    }

    const version = Number(cycleResult.rows[0].final_version || 0) + 1;
    const finalizedAt = new Date().toISOString();
    await client.query(
      `UPDATE forecasts
       SET is_final_forecast = FALSE,
           updated_at = CURRENT_TIMESTAMP,
           updated_by = $1
       WHERE sop_cycle_id = $2 AND company_id = $3`,
      [req.user.id, cycleId, req.user.company_id]
    );

    const finalizationResult = await client.query(
      `INSERT INTO forecast_cycle_finalizations (
         company_id, sop_cycle_id, version, forecasts, selected_models,
         manual_overrides, finalized_at, finalized_by
       ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, $7)
       RETURNING id`,
      [
        req.user.company_id,
        cycleId,
        version,
        forecasts,
        selectedModels || {},
        manualOverrides || {},
        req.user.id,
      ]
    );

    await client.query(
      `UPDATE sop_cycles
       SET status = 'completed',
           is_completed = TRUE,
           completed_at = CURRENT_TIMESTAMP,
           final_version = $1,
           finalized_at = CURRENT_TIMESTAMP,
           finalized_by = $2,
           settings = settings || $3::jsonb,
           updated_at = CURRENT_TIMESTAMP,
           updated_by = $2
       WHERE id = $4 AND company_id = $5`,
      [
        version,
        req.user.id,
        JSON.stringify({
          resultsStale: false,
          latestFinalizationId: finalizationResult.rows[0].id,
          latestFinalizationVersion: version,
        }),
        cycleId,
        req.user.company_id,
      ]
    );

    await client.query('COMMIT');
    res.json({ success: true, version, finalizedAt });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[sop-cycles:finalize] Error:', error);
    res.status(500).json({ error: 'Failed to finalize forecast cycle.', details: error.message });
  } finally {
    client.release();
  }
});

export default router;
