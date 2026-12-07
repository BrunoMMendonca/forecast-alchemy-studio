import express from 'express';
import { authenticateToken } from '../auth.js';
import { pgPool } from '../db.js';

const router = express.Router();
const allowedRoles = new Set(['promotion', 'price', 'holiday', 'stockout', 'generic']);
const allowedTypes = new Set(['number', 'boolean', 'text']);

router.post('/import', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const datasetSourceId = Number(req.body.datasetSourceId);
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (!Number.isInteger(datasetSourceId) || datasetSourceId <= 0 || rows.length === 0) {
      return res.status(400).json({ error: 'datasetSourceId and non-empty rows are required.' });
    }
    const source = await client.query(
      'SELECT id FROM dataset_sources WHERE id = $1 AND company_id = $2',
      [datasetSourceId, req.user.company_id]
    );
    if (source.rowCount === 0) return res.status(404).json({ error: 'Dataset source not found.' });

    const normalized = rows.map((row, index) => {
      const role = allowedRoles.has(row.role) ? row.role : 'generic';
      const dataType = allowedTypes.has(row.dataType) ? row.dataType : 'number';
      const featureDate = new Date(row.date);
      const availableAt = new Date(row.availableAt);
      if (!row.skuCode || !row.feature || Number.isNaN(featureDate.getTime())
        || Number.isNaN(availableAt.getTime())) {
        throw new Error(`Invalid external feature row at index ${index}.`);
      }
      return {
        skuCode: String(row.skuCode),
        feature: String(row.feature).trim(),
        role,
        dataType,
        date: featureDate.toISOString().slice(0, 10),
        value: row.value,
        availableAt: availableAt.toISOString(),
        sourceReference: row.sourceReference || req.body.sourceReference || null
      };
    });
    await client.query('BEGIN');
    for (const definition of new Map(normalized.map(row => [row.feature, row])).values()) {
      await client.query(
        `INSERT INTO external_feature_definitions (company_id, name, role, data_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (company_id, name)
         DO UPDATE SET role = EXCLUDED.role, data_type = EXCLUDED.data_type,
                       updated_at = CURRENT_TIMESTAMP`,
        [req.user.company_id, definition.feature, definition.role, definition.dataType]
      );
    }
    const inserted = await client.query(
      `WITH submitted AS (
         SELECT *
         FROM jsonb_to_recordset($1::jsonb) AS row(
           "skuCode" TEXT, feature TEXT, date DATE, value JSONB,
           "availableAt" TIMESTAMPTZ, "sourceReference" TEXT
         )
       )
       INSERT INTO external_feature_values (
         company_id, dataset_source_id, feature_definition_id, sku_code,
         feature_date, value, available_at, source_reference, imported_by
       )
       SELECT $2, $3, definition.id, submitted."skuCode", submitted.date,
              submitted.value, submitted."availableAt",
              submitted."sourceReference", $4
       FROM submitted
       JOIN external_feature_definitions definition
         ON definition.company_id = $2 AND definition.name = submitted.feature
       ON CONFLICT (
         company_id, dataset_source_id, feature_definition_id,
         sku_code, feature_date, available_at
       ) DO UPDATE SET value = EXCLUDED.value,
                       source_reference = EXCLUDED.source_reference,
                       imported_by = EXCLUDED.imported_by
       RETURNING id`,
      [JSON.stringify(normalized), req.user.company_id, datasetSourceId, req.user.id]
    );
    await client.query('COMMIT');
    res.status(201).json({ imported: inserted.rowCount, datasetSourceId });
  } catch (error) {
    await client.query('ROLLBACK');
    const status = /Invalid external feature row/.test(error.message) ? 400 : 500;
    res.status(status).json({ error: error.message || 'Failed to import external features.' });
  } finally {
    client.release();
  }
});

router.get('/', authenticateToken, async (req, res) => {
  try {
    const datasetSourceId = Number(req.query.datasetSourceId);
    const skuCode = String(req.query.skuCode || '');
    const asOf = new Date(String(req.query.asOf || new Date().toISOString()));
    if (!Number.isInteger(datasetSourceId) || !skuCode || Number.isNaN(asOf.getTime())) {
      return res.status(400).json({ error: 'datasetSourceId, skuCode, and a valid asOf are required.' });
    }
    const result = await pgPool.query(
      `SELECT DISTINCT ON (value.feature_date, definition.name)
         value.feature_date AS date, definition.name AS feature,
         definition.role, definition.data_type AS "dataType",
         value.value, value.available_at AS "availableAt",
         value.source_reference AS "sourceReference"
       FROM external_feature_values value
       JOIN external_feature_definitions definition
         ON definition.id = value.feature_definition_id
       JOIN dataset_sources source ON source.id = value.dataset_source_id
       WHERE value.company_id = $1
         AND source.company_id = $1
         AND value.dataset_source_id = $2
         AND value.sku_code = $3
         AND value.available_at <= $4
       ORDER BY value.feature_date, definition.name, value.available_at DESC`,
      [req.user.company_id, datasetSourceId, skuCode, asOf.toISOString()]
    );
    res.json({ asOf: asOf.toISOString(), rows: result.rows });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load external features.' });
  }
});

export default router;
