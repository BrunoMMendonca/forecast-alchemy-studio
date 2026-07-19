import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { appendTenantScopeFilter, authenticateToken } from '../auth.js';
import {
  detectColumnRoles,
  inferDateFrequency,
  normalizeAndPivotData,
  parseCsvWithHeaders,
  parseDateWithFormat,
  parseNumberWithFormat,
  transposeData
} from '../utils.js';
import Papa from 'papaparse';
import { pgPool } from '../db.js';
import { buildLifecycleCanonicalizer } from '../lifecycle.js';

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.resolve(__dirname, '../../../uploads');

fs.mkdirSync(uploadsDir, { recursive: true });

// Generate preview of CSV data with column role detection
router.post('/generate-preview', authenticateToken, async (req, res) => {
  try {
    const { csvData, separator: requestedSeparator, dateFormat: requestedDateFormat, numberFormat: requestedNumberFormat, transposed } = req.body;

    if (!csvData) {
      return res.status(400).json({ error: 'CSV data is required' });
    }

    console.log('[generate-preview] Received:', {
      separator: requestedSeparator,
      dateFormat: requestedDateFormat,
      numberFormat: requestedNumberFormat,
      transposed: transposed
    });

    // Use the robust parser with the requested separator
    let { data, headers, separator } = parseCsvWithHeaders(csvData, requestedSeparator);

    console.log('[generate-preview] Detected headers:', headers);

    if (transposed) {
      const transposedResult = transposeData(data, headers);
      data = transposedResult.data;
      headers = transposedResult.headers;
    }

    // Get column roles as objects first, passing the date format
    const columnRolesObjects = detectColumnRoles(headers, requestedDateFormat);
    // Extract just the role strings for the frontend
    const columnRoles = columnRolesObjects.map(obj => obj.role);

    console.log('[generate-preview] Detected column roles:', columnRoles);
    console.log('[generate-preview] Headers:', headers);

    // Process preview data to show how dates would be interpreted with the selected format
    const processedPreviewRows = data.slice(0, 100).map((row, rowIdx) => {
      const processedRow = {};
      headers.forEach((header, index) => {
        const value = row[header];
        const role = columnRoles[index];

        if (role === 'Date') {
          // For date columns, validate the cell value (sales numbers) against number format
          const parsedNumber = parseNumberWithFormat(value, requestedNumberFormat);
          if (!isNaN(parsedNumber)) {
            processedRow[header] = parsedNumber;
          } else {
            processedRow[header] = `❌ Invalid (${requestedNumberFormat})`;
          }
        } else {
          // For all non-date columns (Material Code, Description, aggregatable fields, etc.), 
          // keep the original value as text to preserve formatting like "03" instead of "3"
          processedRow[header] = value;
        }
      });
      return processedRow;
    });

    // Create processed headers array to show invalid date formats in headers
    // This is only for display - the data structure keeps original header names
    const processedHeaders = headers.map((header, index) => {
      const role = columnRoles[index];
      if (role === 'Date') {
        const isHeaderValid = parseDateWithFormat(header, requestedDateFormat) !== null;
        if (!isHeaderValid) {
          return `❌ Invalid (${requestedDateFormat})`;
        }
      }
      return header;
    });

    res.json({
      headers: processedHeaders.slice(0, 50),
      originalHeaders: headers.slice(0, 50), // Add original headers for data access
      previewRows: processedPreviewRows,
      columnRoles,
      separator,
      transposed: !!transposed,
      dateFormat: requestedDateFormat,
      numberFormat: requestedNumberFormat
    });

    console.log('[generate-preview] Sending response with processed data');
    console.log('[generate-preview] First row preview data:', processedPreviewRows[0]);

  } catch (error) {
    console.error('[generate-preview] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/process-manual-import', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  let auditFilePath;

  try {
    const {
      headers,
      data,
      mappings,
      dateRange,
      dateFormat,
      transpose,
      finalColumnRoles,
      originalCsvString,
      divisionId: requestedDivisionId,
      salesZoneId: requestedSalesZoneId,
      selectedDivision,
      selectedSalesZone,
      divisionField,
      salesZoneField
    } = req.body;

    if (!Array.isArray(headers) || !Array.isArray(data) || !Array.isArray(mappings)) {
      return res.status(400).json({
        error: 'Invalid import payload',
        details: 'Headers, data, and mappings must be arrays.'
      });
    }

    if (!mappings.some(mapping => mapping.role === 'Material Code')) {
      return res.status(400).json({ error: 'A Material Code column mapping is required.' });
    }

    const dataRows = data.map(row => headers.map(header => row[header]));
    const normalized = normalizeAndPivotData(
      dataRows,
      mappings,
      dateRange,
      dateFormat,
      headers
    );

    if (normalized.data.length === 0) {
      return res.status(400).json({
        error: 'No sales rows could be imported.',
        details: 'Check the material, date, and sales column mappings.'
      });
    }

    const companyId = req.user.company_id;
    const userId = req.user.id;
    const organizationConfigResult = await client.query(
      `SELECT value
       FROM company_settings
       WHERE company_id = $1
         AND key IN ('organization_structure', 'organization_structure_config')
       ORDER BY CASE WHEN key = 'organization_structure' THEN 0 ELSE 1 END
       LIMIT 1`,
      [companyId]
    );
    const organizationConfig = organizationConfigResult.rows[0]?.value || {};
    const legacySeparateUploads = organizationConfig.importLevel === 'division'
      && organizationConfig.divisionCsvType === 'withoutDivisionColumn';
    const divisionUploadStyle = organizationConfig.divisionUploadStyle
      || (legacySeparateUploads ? 'separate' : 'combined');
    const salesZoneUploadStyle = organizationConfig.salesZoneUploadStyle
      || (legacySeparateUploads ? 'separate' : 'combined');
    const divisionColumn = divisionField
      || (mappings.some(mapping => mapping.role === 'Division') ? 'Division' : null);
    const zoneColumn = salesZoneField
      || ['Sales Zone', 'Cluster', 'Region', 'Market'].find(field =>
        normalized.data.some(row => row[field] !== undefined && String(row[field]).trim())
      );
    const divisionsResult = await client.query(
      `SELECT id, name
       FROM divisions
       WHERE company_id = $1 AND is_active = TRUE
       ORDER BY name`,
      [companyId]
    );
    const divisionsByName = new Map(
      divisionsResult.rows.map(division => [division.name.trim().toLowerCase(), division])
    );
    let explicitDivision = null;
    if (divisionUploadStyle === 'separate') {
      const requestedId = Number(requestedDivisionId);
      explicitDivision = Number.isInteger(requestedId) && requestedId > 0
        ? divisionsResult.rows.find(division => division.id === requestedId)
        : selectedDivision
          ? divisionsByName.get(String(selectedDivision).trim().toLowerCase())
          : divisionsResult.rows.length === 1
            ? divisionsResult.rows[0]
            : null;
      if (!explicitDivision) {
        return res.status(400).json({
          error: 'Choose the Division represented by this file.',
          details: 'Organization Setup is configured for separate division uploads.'
        });
      }
    } else if (!divisionColumn && divisionsResult.rows.length !== 1) {
      return res.status(400).json({
        error: 'A Division column mapping is required.',
        details: 'Organization Setup is configured for combined division uploads.'
      });
    }
    const lifecycleEnabled = Boolean(organizationConfig.enableLifecycleTracking);
    const canonicalizeLifecycle = buildLifecycleCanonicalizer(organizationConfig);
    const lifecycleFieldNames = new Set(['lifecycle phase', 'product lifecycle']);
    const separateZoneUploads = salesZoneUploadStyle === 'separate';
    if (separateZoneUploads && (!Number.isInteger(Number(requestedSalesZoneId)) || Number(requestedSalesZoneId) <= 0)) {
      return res.status(400).json({
        error: 'Choose the Sales Zone represented by this file.',
        details: 'Organization Setup is configured for separate sales-zone uploads.'
      });
    }
    if (!separateZoneUploads && requestedSalesZoneId) {
      return res.status(400).json({
        error: 'This company uses combined sales-zone uploads.',
        details: 'Map the Sales Zone column so the file can be split automatically.'
      });
    }
    if (!separateZoneUploads && !zoneColumn) {
      return res.status(400).json({
        error: 'A Sales Zone column mapping is required.',
        details: 'Organization Setup is configured for combined sales-zone uploads.'
      });
    }
    const groupedRows = new Map();
    for (const row of normalized.data) {
      const skuCode = String(row['Material Code'] ?? '').trim();
      const parsedDate = new Date(row.Date);
      const value = Number(row.Sales);

      if (!skuCode || Number.isNaN(parsedDate.getTime()) || !Number.isFinite(value)) {
        continue;
      }

      const division = explicitDivision
        || (divisionColumn
          ? divisionsByName.get(String(row[divisionColumn] ?? '').trim().toLowerCase())
          : divisionsResult.rows[0]);
      if (!division) {
        throw new Error(
          `Division "${String(row[divisionColumn] ?? '').trim()}" does not exist or is inactive.`
        );
      }
      const zoneName = selectedSalesZone
        || (zoneColumn ? String(row[zoneColumn] ?? '').trim() : '');
      const zoneKey = zoneName || '__explicit_zone__';
      const groupKey = `${division.id}\u0000${zoneKey}`;
      if (!groupedRows.has(groupKey)) {
        groupedRows.set(groupKey, {
          division,
          zoneKey,
          rowsBySkuAndDate: new Map()
        });
      }
      const rowsBySkuAndDate = groupedRows.get(groupKey).rowsBySkuAndDate;
      const date = parsedDate.toISOString().slice(0, 10);
      const key = `${skuCode}\u0000${date}`;
      const existing = rowsBySkuAndDate.get(key);
      rowsBySkuAndDate.set(key, {
        skuCode,
        description: row.Description ? String(row.Description).trim() : null,
        date,
        value: (existing?.value || 0) + value,
        attributes: Object.fromEntries(
          Object.entries(row)
            .filter(([field]) =>
              !['Material Code', 'Description', 'Date', 'Sales', 'Division'].includes(field)
            )
            .map(([field, attributeValue]) => {
              if (lifecycleEnabled && lifecycleFieldNames.has(field.toLowerCase())) {
                return ['Lifecycle Phase', canonicalizeLifecycle(attributeValue) || attributeValue];
              }
              return [field, attributeValue];
            })
        )
      });
    }
    if (groupedRows.size === 0) {
      return res.status(400).json({
        error: 'No valid time-series rows were found.',
        details: 'Dates must be valid and sales values must be numeric.'
      });
    }

    const csvContent = originalCsvString || Papa.unparse(data, { columns: headers });
    const csvHash = crypto.createHash('sha256').update(csvContent).digest('hex');
    const auditFileName = `manual-import-${Date.now()}-${csvHash.slice(0, 8)}.csv`;
    auditFilePath = path.join(uploadsDir, auditFileName);
    fs.writeFileSync(auditFilePath, csvContent, 'utf8');

    await client.query('BEGIN');
    const importBatchId = crypto.randomUUID();
    await client.query(
      `INSERT INTO dataset_import_batches (
         id, company_id, original_file_name, file_hash, import_mode, metadata, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        importBatchId,
        companyId,
        req.body.fileName || auditFileName,
        csvHash,
        groupedRows.size > 1 ? 'multi_zone' : 'single_zone',
        {
          divisionColumn: divisionColumn || null,
          zoneColumn: zoneColumn || null,
          divisionUploadStyle,
          salesZoneUploadStyle,
        },
        userId
      ]
    );
    const importedDatasets = [];
    for (const scopeGroup of groupedRows.values()) {
      const { division, zoneKey, rowsBySkuAndDate } = scopeGroup;
      const divisionId = division.id;
      const timeSeriesRows = [...rowsBySkuAndDate.values()];
      let salesZoneId = Number(requestedSalesZoneId);
      let zone;
      if (Number.isInteger(salesZoneId) && salesZoneId > 0) {
        const zoneResult = await client.query(
          `SELECT sz.id, sz.name
           FROM sales_zones sz
           JOIN division_sales_zones dsz ON dsz.sales_zone_id = sz.id
           WHERE sz.id = $1 AND sz.company_id = $2
             AND dsz.division_id = $3 AND dsz.is_active = TRUE
             AND sz.is_active = TRUE`,
          [salesZoneId, companyId, divisionId]
        );
        zone = zoneResult.rows[0];
      } else if (zoneKey !== '__explicit_zone__') {
        const zoneResult = await client.query(
          `SELECT sz.id, sz.name
           FROM sales_zones sz
           JOIN division_sales_zones dsz ON dsz.sales_zone_id = sz.id
           WHERE sz.company_id = $1 AND lower(sz.name) = lower($2)
             AND dsz.division_id = $3 AND dsz.is_active = TRUE
             AND sz.is_active = TRUE`,
          [companyId, zoneKey, divisionId]
        );
        zone = zoneResult.rows[0];
      } else {
        const zoneResult = await client.query(
          `SELECT sz.id, sz.name
           FROM sales_zones sz
           JOIN division_sales_zones dsz ON dsz.sales_zone_id = sz.id
           WHERE sz.company_id = $1 AND dsz.division_id = $2
             AND dsz.is_active = TRUE AND sz.is_active = TRUE
           ORDER BY sz.id LIMIT 2`,
          [companyId, divisionId]
        );
        if (zoneResult.rows.length === 1) zone = zoneResult.rows[0];
      }
      if (!zone) throw new Error(`Sales zone "${zoneKey}" is not assigned to this division.`);
      salesZoneId = zone.id;

      const sourceResult = await client.query(
        `INSERT INTO dataset_sources (
           company_id, division_id, sales_zone_id, name, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $5)
         ON CONFLICT (company_id, division_id, sales_zone_id)
         DO UPDATE SET status = 'active', updated_at = CURRENT_TIMESTAMP,
                       updated_by = EXCLUDED.updated_by
         RETURNING id`,
        [
          companyId, divisionId, salesZoneId,
          `${division.name} · ${zone.name}`, userId
        ]
      );
      const sourceId = sourceResult.rows[0].id;
      await client.query('SELECT id FROM dataset_sources WHERE id = $1 FOR UPDATE', [sourceId]);
      const existingDataset = await client.query(
        `SELECT id, name, metadata, version_number
         FROM datasets
         WHERE source_id = $1 AND dataset_hash = $2 AND status = 'active'
         ORDER BY version_number DESC LIMIT 1`,
        [sourceId, csvHash]
      );
      if (existingDataset.rows.length > 0) {
        importedDatasets.push({
          datasetId: existingDataset.rows[0].id,
          datasetName: existingDataset.rows[0].name,
          sourceId,
          datasetSourceId: sourceId,
          divisionId,
          divisionName: division.name,
          salesZoneId,
          salesZoneName: zone.name,
          versionNumber: existingDataset.rows[0].version_number,
          reused: true,
          summary: existingDataset.rows[0].metadata?.summary || {}
        });
        continue;
      }

      const versionResult = await client.query(
        `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version
         FROM datasets WHERE source_id = $1`,
        [sourceId]
      );
      const versionNumber = Number(versionResult.rows[0].next_version);
      const skuCodes = [...new Set(timeSeriesRows.map(row => row.skuCode))];
      const dates = [...new Set(timeSeriesRows.map(row => row.date))].sort();
      const summary = {
        skuCount: skuCodes.length,
        dateRange: [dates[0], dates[dates.length - 1]],
        totalPeriods: dates.length,
        frequency: inferDateFrequency(dates)
      };
      const metadata = {
        columns: normalized.columns,
        columnRoles: Array.isArray(finalColumnRoles) ? finalColumnRoles : [],
        mappings,
        source: 'manual-import',
        summary,
        skuList: skuCodes,
        csvHash,
        divisionId,
        salesZoneId,
        salesZoneName: zone.name
      };
      const datasetName = `${division.name} · ${zone.name} · v${versionNumber}`;
      const datasetResult = await client.query(
        `INSERT INTO datasets (
           company_id, division_id, sales_zone_id, source_id,
           version_number, import_batch_id, name, file_path, dataset_hash,
           source_type, metadata, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'manual', $10, $11)
         RETURNING id`,
        [
          companyId, divisionId, salesZoneId, sourceId, versionNumber,
          importBatchId, datasetName, `uploads/${auditFileName}`, csvHash,
          metadata, userId
        ]
      );
      const datasetId = datasetResult.rows[0].id;
      const skuIds = new Map();
      const lifecycleChangedSkus = new Set();
      for (const skuCode of skuCodes) {
        const example = timeSeriesRows.find(row => row.skuCode === skuCode);
        const skuResult = await client.query(
          `INSERT INTO skus (company_id, division_id, sku_code, description, created_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (company_id, sku_code)
           DO UPDATE SET division_id = COALESCE(skus.division_id, EXCLUDED.division_id),
                         description = COALESCE(EXCLUDED.description, skus.description),
                         updated_at = CURRENT_TIMESTAMP,
                         updated_by = EXCLUDED.created_by
           RETURNING id, division_id`,
          [companyId, divisionId, skuCode, example?.description || null, userId]
        );
        if (skuResult.rows[0].division_id !== divisionId) {
          throw new Error(
            `SKU "${skuCode}" already belongs to another division. SKU codes must be unique across divisions.`
          );
        }
        skuIds.set(skuCode, skuResult.rows[0].id);

        const productAttributes = Object.entries(example?.attributes || {})
          .filter(([, value]) => value !== null && value !== undefined && String(value).trim());
        for (const [fieldName, rawValue] of productAttributes) {
          const definition = await client.query(
            `SELECT id, field_name, field_type
             FROM aggregatable_field_defs
             WHERE company_id = $1
               AND (
                 lower(field_name) = lower($2)
                 OR (
                   $3::boolean
                   AND field_type = 'lifecycle'
                   AND lower($2) IN ('lifecycle phase', 'product lifecycle')
                 )
               )
             LIMIT 1`,
            [companyId, fieldName, lifecycleEnabled]
          );
          if (definition.rows.length === 0) continue;
          const fieldDefinition = definition.rows[0];
          const isLifecycle = fieldDefinition.field_type === 'lifecycle'
            || lifecycleFieldNames.has(fieldDefinition.field_name.toLowerCase());
          const rawText = String(rawValue).trim();
          const value = isLifecycle
            ? canonicalizeLifecycle(rawText)
            : rawText;
          if (isLifecycle && !value) {
            throw new Error(
              `Lifecycle value "${rawText}" for ${skuCode} is not mapped to launch, stable, or end-of-life.`
            );
          }
          const previous = await client.query(
            `SELECT value
             FROM sku_aggregatable_values
             WHERE sku_id = $1 AND field_def_id = $2
             FOR UPDATE`,
            [skuResult.rows[0].id, fieldDefinition.id]
          );
          const previousValue = previous.rows[0]?.value || null;
          const changed = previous.rows.length === 0 || previousValue !== value;
          if (changed) {
            await client.query(
              `INSERT INTO sku_aggregatable_value_history (
                 company_id, sku_id, field_def_id, value, previous_value,
                 canonical_phase, source_dataset_id, change_type,
                 changed_by, created_by
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
              [
                companyId,
                skuResult.rows[0].id,
                fieldDefinition.id,
                value,
                previousValue,
                isLifecycle ? value : null,
                datasetId,
                previous.rows.length === 0 ? 'created' : 'changed',
                userId
              ]
            );
            if (isLifecycle && previous.rows.length > 0) {
              lifecycleChangedSkus.add(skuCode);
            }
          }
          await client.query(
            `INSERT INTO sku_aggregatable_values (
               company_id, sku_id, field_def_id, value, updated_by
             ) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (sku_id, field_def_id)
             DO UPDATE SET value = EXCLUDED.value,
                           updated_at = CURRENT_TIMESTAMP,
                           updated_by = EXCLUDED.updated_by`,
            [companyId, skuResult.rows[0].id, fieldDefinition.id, value, userId]
          );
        }
      }
      for (const row of timeSeriesRows) {
        await client.query(
          `INSERT INTO time_series_data (
             company_id, dataset_id, sku_id, sku_code, date, value
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [companyId, datasetId, skuIds.get(row.skuCode), row.skuCode, row.date, row.value]
        );
      }
      const waitingCycleZones = await client.query(
        `UPDATE forecast_cycle_zones cycle_zone
         SET dataset_source_id = $1,
             dataset_version_id = $2,
             status = 'draft',
             stale_skus = '[]'::jsonb,
             updated_at = CURRENT_TIMESTAMP
         FROM sop_cycles cycle
         WHERE cycle.id = cycle_zone.sop_cycle_id
           AND cycle_zone.company_id = $3
           AND cycle.company_id = $3
           AND cycle.division_id = $4
           AND cycle_zone.sales_zone_id = $5
           AND cycle_zone.dataset_version_id IS NULL
           AND cycle_zone.status IN ('draft', 'stale', 'optimizing')
           AND cycle.status IN ('draft', 'active')
           AND NOT EXISTS (
             SELECT 1
             FROM optimization_jobs job
             WHERE job.cycle_zone_id = cycle_zone.id
               AND job.status IN ('pending', 'running', 'completed')
           )
         RETURNING cycle_zone.sop_cycle_id, cycle_zone.id`,
        [sourceId, datasetId, companyId, divisionId, salesZoneId]
      );
      if (lifecycleChangedSkus.size > 0) {
        const changedSkus = [...lifecycleChangedSkus];
        await client.query(
          `UPDATE forecast_cycle_zones
           SET status = CASE
                 WHEN status IN ('finalized', 'excluded') THEN status
                 ELSE 'stale'
               END,
               stale_skus = CASE
                 WHEN status IN ('finalized', 'excluded') THEN stale_skus
                 ELSE COALESCE((
                   SELECT jsonb_agg(DISTINCT stale_value)
                   FROM jsonb_array_elements_text(
                     COALESCE(stale_skus, '[]'::jsonb)
                     || COALESCE((
                       SELECT jsonb_agg(DISTINCT series.sku_code)
                       FROM time_series_data series
                       WHERE series.dataset_id = forecast_cycle_zones.dataset_version_id
                         AND series.sku_code = ANY($1::text[])
                     ), '[]'::jsonb)
                   ) stale(stale_value)
                 ), '[]'::jsonb)
               END,
               updated_at = CURRENT_TIMESTAMP
           WHERE company_id = $2
             AND EXISTS (
               SELECT 1
               FROM sop_cycles cycle
               JOIN time_series_data series
                 ON series.dataset_id = forecast_cycle_zones.dataset_version_id
                AND series.sku_code = ANY($1::text[])
               WHERE cycle.id = forecast_cycle_zones.sop_cycle_id
                 AND cycle.company_id = $2
                 AND cycle.division_id = $3
             )`,
          [changedSkus, companyId, divisionId]
        );
      }
      importedDatasets.push({
        datasetId, datasetName, sourceId, datasetSourceId: sourceId, divisionId,
        divisionName: division.name, salesZoneId,
        salesZoneName: zone.name, versionNumber, summary, skuList: skuCodes,
        lifecycleChangedSkus: [...lifecycleChangedSkus]
      });
    }

    await client.query('COMMIT');
    const primary = importedDatasets[0];
    res.status(201).json({
      success: true,
      datasetId: primary.datasetId,
      datasetName: primary.datasetName,
      datasets: importedDatasets,
      importBatchId,
      divisionId: primary.divisionId,
      divisionName: primary.divisionName,
      salesZoneId: primary.salesZoneId,
      salesZoneName: primary.salesZoneName,
      datasetSourceId: primary.sourceId,
      versionNumber: primary.versionNumber,
      workspaceStatus: 'imported',
      resultsStale: true,
      summary: primary.summary,
      skuList: primary.skuList || [],
      columns: normalized.columns,
      previewData: normalized.data.slice(0, 10),
      columnRoles: Array.isArray(finalColumnRoles) ? finalColumnRoles : []
    });
  } catch (error) {
    await client.query('ROLLBACK');
    if (auditFilePath && fs.existsSync(auditFilePath)) {
      fs.unlinkSync(auditFilePath);
    }
    console.error('[process-manual-import] Error:', error);
    res.status(500).json({
      error: 'Failed to import CSV data.',
      details: error.message
    });
  } finally {
    client.release();
  }
});



// GET /api/datasets/detect-existing-data - Detect existing datasets
router.get('/detect-existing-data', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const companyId = req.user.company_id;
    
    if (!companyId) {
      return res.status(400).json({ error: 'User not associated with any company' });
    }
    
    console.log(`[detect-existing-data] User ${userId}, Company ${companyId}`);
    
    // Test database connection first
    try {
      await pgPool.query('SELECT 1 as test');
      console.log('[detect-existing-data] Database connection successful');
    } catch (dbError) {
      console.error('[detect-existing-data] Database connection failed:', dbError);
      return res.status(500).json({ error: 'Database connection failed', details: dbError.message });
    }
    
    // Get datasets for the company
    const datasetsParams = [companyId];
    const roleScopeFilter = appendTenantScopeFilter(req, datasetsParams, {
      division: 'd.division_id',
      salesZone: 'd.sales_zone_id',
    });
    const datasetsQuery = `
      SELECT 
        d.id,
        d.name,
        d.description,
        d.status,
        d.division_id,
        d.sales_zone_id,
        d.source_id,
        d.version_number,
        sz.name AS sales_zone_name,
        div.name AS division_name,
        d.file_path as filename,
        d.uploaded_at as timestamp,
        d.updated_at,
        d.metadata
      FROM datasets d
      LEFT JOIN sales_zones sz ON sz.id = d.sales_zone_id
      LEFT JOIN divisions div ON div.id = d.division_id
      WHERE d.company_id = $1
        AND d.status <> 'deleted'
        ${roleScopeFilter}
      ORDER BY d.uploaded_at DESC
    `;
    
    const datasetsResult = await pgPool.query(datasetsQuery, datasetsParams);
    console.log(`[detect-existing-data] Found ${datasetsResult.rows.length} datasets`);
    
    const datasets = datasetsResult.rows.map(row => {
      let metadata = {};
      try {
        metadata = typeof row.metadata === 'string'
          ? JSON.parse(row.metadata)
          : (row.metadata || {});
      } catch (e) {
        console.warn(`[detect-existing-data] Failed to parse metadata for dataset ${row.id}:`, e);
      }
      const summary = metadata.summary || metadata;
      
      return {
        id: row.id.toString(),
        name: row.name,
        description: row.description,
        status: row.status,
        divisionId: row.division_id,
        divisionName: row.division_name,
        salesZoneId: row.sales_zone_id,
        salesZoneName: row.sales_zone_name,
        datasetSourceId: row.source_id,
        versionNumber: row.version_number,
        workspaceStatus: metadata.workspace?.status || 'imported',
        resultsStale: metadata.workspace?.resultsStale ?? true,
        cleaningApprovedAt: metadata.workspace?.cleaningApprovedAt || null,
        finalizedAt: metadata.workspace?.finalizedAt || null,
        type: 'csv',
        summary: {
          skuCount: summary.skuCount || 0,
          dateRange: summary.dateRange || ['', ''],
          totalPeriods: summary.totalPeriods || 0,
          frequency: summary.frequency || 'monthly'
        },
        filename: row.filename,
        timestamp: new Date(row.timestamp).getTime(),
        updatedAt: new Date(row.updated_at).getTime()
      };
    });
    
    res.json({ datasets });
  } catch (error) {
    console.error('Error detecting existing data:', error);
    res.status(500).json({ error: 'Failed to detect existing data', details: error.message });
  }
});

router.patch('/datasets/:datasetId', authenticateToken, async (req, res) => {
  try {
    const datasetId = Number(req.params.datasetId);
    const { name, description, status, workspace } = req.body;

    if (!Number.isInteger(datasetId) || datasetId <= 0) {
      return res.status(400).json({ error: 'A valid dataset ID is required.' });
    }
    if (status && !['active', 'archived', 'deleted'].includes(status)) {
      return res.status(400).json({ error: 'Invalid dataset status.' });
    }

    const result = await pgPool.query(
      `UPDATE datasets
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           status = COALESCE($3, status),
           metadata = CASE
             WHEN $4::jsonb IS NULL THEN metadata
             ELSE jsonb_set(
               COALESCE(metadata, '{}'::jsonb),
               '{workspace}',
               COALESCE(metadata -> 'workspace', '{}'::jsonb) || $4::jsonb,
               true
             )
           END,
           updated_at = CURRENT_TIMESTAMP,
           updated_by = $5
       WHERE id = $6 AND company_id = $7 AND status <> 'deleted'
       RETURNING id, name, description, status, metadata, updated_at`,
      [
        typeof name === 'string' && name.trim() ? name.trim() : null,
        typeof description === 'string' ? description : null,
        status || null,
        workspace ? JSON.stringify(workspace) : null,
        req.user.id,
        datasetId,
        req.user.company_id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dataset not found.' });
    }
    res.json({ success: true, dataset: result.rows[0] });
  } catch (error) {
    console.error('[update-dataset] Error:', error);
    res.status(500).json({ error: 'Failed to update dataset.', details: error.message });
  }
});

router.delete('/datasets/:datasetId', authenticateToken, async (req, res) => {
  try {
    const datasetId = Number(req.params.datasetId);
    const result = await pgPool.query(
      `UPDATE datasets
       SET status = 'deleted', updated_at = CURRENT_TIMESTAMP, updated_by = $1
       WHERE id = $2 AND company_id = $3 AND status <> 'deleted'
       RETURNING id`,
      [req.user.id, datasetId, req.user.company_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dataset not found.' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('[delete-dataset] Error:', error);
    res.status(500).json({ error: 'Failed to delete dataset.', details: error.message });
  }
});

// GET /api/datasets/load-processed-data - Load processed data for a dataset
router.get('/load-processed-data', authenticateToken, async (req, res) => {
  try {
    const datasetId = Number(req.query.datasetId);
    const userId = req.user.id;
    
    if (!Number.isInteger(datasetId) || datasetId <= 0) {
      return res.status(400).json({ error: 'Dataset ID is required' });
    }
    
    // Verify user has access to this dataset
    const accessQuery = `
      SELECT d.id, d.company_id, d.division_id, d.source_id, d.version_number, d.metadata
      FROM datasets d
      JOIN users u ON d.company_id = u.company_id
      WHERE d.id = $1 AND u.id = $2
    `;
    
    const accessResult = await pgPool.query(accessQuery, [datasetId, userId]);
    
    if (accessResult.rows.length === 0) {
      return res.status(403).json({ error: 'Access denied' });
    }
    
    const dataset = accessResult.rows[0];
    const configuredFieldsResult = await pgPool.query(
      `SELECT DISTINCT ON (definition.id)
         definition.id,
         definition.field_name,
         definition.field_type,
         mapping.dataset_column
       FROM aggregatable_field_defs definition
       JOIN dataset_aggregatable_field_map mapping
         ON mapping.field_def_id = definition.id
        AND mapping.company_id = definition.company_id
       WHERE definition.company_id = $1
         AND definition.field_type IN ('aggregatable', 'lifecycle')
         AND (mapping.division_id IS NULL OR mapping.division_id = $2)
       ORDER BY
         definition.id,
         CASE WHEN mapping.division_id = $2 THEN 0 ELSE 1 END,
         mapping.field_order,
         mapping.id`,
      [dataset.company_id, dataset.division_id]
    );

    const configuredFields = configuredFieldsResult.rows.map(row => ({
      id: row.id,
      name: row.field_name,
      datasetColumn: row.dataset_column,
      fieldType: row.field_type
    }));

    const attributeValuesResult = configuredFields.length === 0
      ? { rows: [] }
      : await pgPool.query(
          `SELECT
             sku.sku_code,
             definition.field_name,
             COALESCE(dataset_value.value, legacy_value.value) AS value
           FROM skus sku
           CROSS JOIN aggregatable_field_defs definition
           LEFT JOIN LATERAL (
             SELECT history.value
             FROM sku_aggregatable_value_history history
             LEFT JOIN datasets history_dataset
               ON history_dataset.id = history.source_dataset_id
              AND history_dataset.company_id = history.company_id
             WHERE history.company_id = sku.company_id
               AND history.sku_id = sku.id
               AND history.field_def_id = definition.id
               AND (
                 history.source_dataset_id = $4
                 OR (
                   history_dataset.source_id = $5
                   AND history_dataset.version_number <= $6
                 )
               )
             ORDER BY
               CASE WHEN history.source_dataset_id = $4 THEN 0 ELSE 1 END,
               history_dataset.version_number DESC,
               history.changed_at DESC,
               history.id DESC
             LIMIT 1
           ) dataset_value ON TRUE
           LEFT JOIN LATERAL (
             SELECT current_value.value
             FROM sku_aggregatable_values current_value
             WHERE current_value.company_id = sku.company_id
               AND current_value.sku_id = sku.id
               AND current_value.field_def_id = definition.id
               AND NOT EXISTS (
                 SELECT 1
                 FROM sku_aggregatable_value_history any_history
                 WHERE any_history.company_id = sku.company_id
                   AND any_history.sku_id = sku.id
                   AND any_history.field_def_id = definition.id
               )
             LIMIT 1
           ) legacy_value ON TRUE
           WHERE sku.company_id = $1
             AND sku.division_id = $2
             AND definition.company_id = sku.company_id
             AND definition.id = ANY($3::int[])
             AND COALESCE(dataset_value.value, legacy_value.value) IS NOT NULL`,
          [
            dataset.company_id,
            dataset.division_id,
            configuredFields.map(field => field.id),
            datasetId,
            dataset.source_id,
            dataset.version_number
          ]
        );

    const attributesBySku = new Map();
    for (const row of attributeValuesResult.rows) {
      const attributes = attributesBySku.get(row.sku_code) || {};
      attributes[row.field_name] = row.value;
      attributesBySku.set(row.sku_code, attributes);
    }

    // Reconstruct the immutable dataset version with its product attributes.
    const dataQuery = `
      SELECT 
        tsd.sku_code,
        tsd.date::text AS date,
        tsd.value,
        sku.description
      FROM time_series_data tsd
      LEFT JOIN skus sku
        ON sku.id = tsd.sku_id
       AND sku.company_id = tsd.company_id
      WHERE tsd.dataset_id = $1
      ORDER BY tsd.sku_code, tsd.date
    `;
    
    const dataResult = await pgPool.query(dataQuery, [datasetId]);
    
    // Transform data to the expected format
    const transformedData = dataResult.rows.map(row => ({
      'Material Code': row.sku_code,
      'Description': row.description || undefined,
      'Date': row.date,
      'Sales': Number(row.value),
      ...(attributesBySku.get(row.sku_code) || {})
    }));

    const metadata = dataset.metadata || {};
    res.json({
      data: transformedData,
      columns: metadata.columns || [],
      columnRoles: metadata.columnRoles || [],
      aggregatableFields: configuredFields.map(({ id, ...field }) => field)
    });
  } catch (error) {
    console.error('Error loading processed data:', error);
    res.status(500).json({ error: 'Failed to load processed data' });
  }
});

router.get('/load-cleaning-metadata', authenticateToken, async (req, res) => {
  try {
    const datasetId = Number(req.query.datasetId);
    if (!Number.isInteger(datasetId) || datasetId <= 0) {
      return res.status(400).json({ error: 'A valid datasetId is required.' });
    }

    const result = await pgPool.query(
      `SELECT metadata -> 'cleaningMetadata' AS cleaning_metadata
       FROM datasets
       WHERE id = $1 AND company_id = $2 AND status = 'active'`,
      [datasetId, req.user.company_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dataset not found.' });
    }

    res.json({
      success: true,
      cleaningMetadata: result.rows[0].cleaning_metadata || null
    });
  } catch (error) {
    console.error('[load-cleaning-metadata] Error:', error);
    res.status(500).json({
      error: 'Failed to load cleaning metadata.',
      details: error.message
    });
  }
});

router.post('/save-cleaned-data', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const datasetId = Number(req.body.datasetId);
    const { cleaningMetadata } = req.body;

    if (!Number.isInteger(datasetId) || datasetId <= 0) {
      return res.status(400).json({ error: 'A valid datasetId is required.' });
    }

    if (
      !cleaningMetadata ||
      cleaningMetadata.version !== 1 ||
      !Array.isArray(cleaningMetadata.operations) ||
      typeof cleaningMetadata.activeCorrections !== 'object'
    ) {
      return res.status(400).json({ error: 'Invalid cleaning metadata payload.' });
    }

    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE datasets
       SET metadata = jsonb_set(
             COALESCE(metadata, '{}'::jsonb),
             '{cleaningMetadata}',
             $1::jsonb,
             true
           ),
           updated_at = CURRENT_TIMESTAMP,
           updated_by = $2
       WHERE id = $3 AND company_id = $4 AND status = 'active'
       RETURNING id`,
      [JSON.stringify(cleaningMetadata), req.user.id, datasetId, req.user.company_id]
    );

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Dataset not found.' });
    }
    const changedSkus = Object.keys(cleaningMetadata.activeCorrections || {});
    await client.query(
      `UPDATE forecast_cycle_zones
       SET status = CASE
             WHEN status IN ('finalized', 'excluded') THEN status
             ELSE 'stale'
           END,
           stale_skus = CASE
             WHEN status IN ('finalized', 'excluded') THEN stale_skus
             ELSE COALESCE((
               SELECT jsonb_agg(DISTINCT value)
               FROM jsonb_array_elements_text(
                 COALESCE(stale_skus, '[]'::jsonb) || $1::jsonb
               ) AS stale_value(value)
             ), '[]'::jsonb)
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE company_id = $2 AND dataset_version_id = $3`,
      [JSON.stringify(changedSkus), req.user.company_id, datasetId]
    );
    await client.query('COMMIT');

    res.json({
      success: true,
      datasetId,
      message: 'Cleaning metadata saved successfully.'
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[save-cleaned-data] Error:', error);
    res.status(500).json({
      error: 'Failed to save cleaning metadata.',
      details: error.message
    });
  } finally {
    client.release();
  }
});

// TODO: Move dataset-related endpoints from routes.js to here
// This includes:
// - GET /datasets
// - GET /datasets/:datasetId
// - DELETE /datasets/:datasetId
// - POST /datasets/:id/rename
// - POST /update-dataset-frequency
// - POST /auto-detect-dataset-frequency
// - POST /generate-preview

export default router;
