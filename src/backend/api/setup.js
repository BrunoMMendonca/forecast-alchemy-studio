import express from 'express';
import { Pool } from 'pg';
import { authenticateToken } from '../auth.js';

const router = express.Router();

// Database configuration
const pgPool = new Pool({
  host: process.env.PGHOST,
  port: process.env.PGPORT,
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD
});

const parsePositiveId = value => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const getFieldType = fieldName => {
  const normalized = fieldName.toLowerCase();
  if (normalized.includes('division') || normalized.includes('cluster') || normalized.includes('sales zone')) return 'organizational';
  if (normalized.includes('material') || normalized.includes('sku') || normalized.includes('code')) return 'identifier';
  if (normalized.includes('description') || normalized.includes('name')) return 'descriptive';
  if (normalized.includes('date')) return 'date';
  return 'custom';
};

// Get setup status
router.get('/status', async (req, res) => {
  try {
    const sessionToken = req.headers.authorization?.replace('Bearer ', '');
    if (!sessionToken) {
      return res.status(401).json({ error: 'No session token provided' });
    }

    // For now, return a basic setup status
    // This should be enhanced to check actual database state
    const setupStatus = {
      setupRequired: false,
      setupWizardAccessible: true,
      hasDatasets: false,
      divisionCount: 0,
      clusterCount: 0,
      datasetCount: 0,
      companyCount: 1
    };

    res.json(setupStatus);
  } catch (error) {
    console.error('[API] Error getting setup status:', error);
    res.status(500).json({ error: 'Failed to get setup status' });
  }
});

// Create company
router.post('/companies', authenticateToken, async (req, res) => {
  try {
    const { name, description, country, website, phone, address, city, state_province, postal_code, company_size, fiscal_year_start, timezone, currency, logo_url, notes } = req.body;
    const userId = req.user.id;

    if (!name) {
      return res.status(400).json({ error: 'Company name is required' });
    }

    const result = await pgPool.query(
      'INSERT INTO companies (name, description, country, website, phone, address, city, state_province, postal_code, company_size, fiscal_year_start, timezone, currency, logo_url, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id, name, description',
      [name, description || null, country || null, website || null, phone || null, address || null, city || null, state_province || null, postal_code || null, company_size || null, fiscal_year_start || null, timezone || 'UTC', currency || 'USD', logo_url || null, notes || null, userId]
    );

    res.json({
      success: true,
      company: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error creating company:', error);
    res.status(500).json({ error: 'Failed to create company' });
  }
});

// Create division
router.post('/divisions', authenticateToken, async (req, res) => {
  try {
    const { name, description, industry } = req.body;
    const companyId = req.user.company_id;

    if (!name) {
      return res.status(400).json({ error: 'Division name is required' });
    }

    const result = await pgPool.query(
      'INSERT INTO divisions (company_id, name, description, industry, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id, name, description, industry, is_active',
      [companyId, name, description || null, industry || null]
    );

    res.json({
      success: true,
      division: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error creating division:', error);
    res.status(500).json({ error: 'Failed to create division' });
  }
});

// Update division
router.put('/divisions/:id', authenticateToken, async (req, res) => {
  try {
    const divisionId = parseInt(req.params.id);
    const { name, description, industry } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Division name is required' });
    }

    const result = await pgPool.query(
      `UPDATE divisions SET name = $1, description = $2, industry = $3,
         updated_at = CURRENT_TIMESTAMP, updated_by = $4
       WHERE id = $5 AND company_id = $6
       RETURNING id, name, description, industry`,
      [name, description || null, industry || null, req.user.id, divisionId, req.user.company_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Division not found' });
    }

    res.json({
      success: true,
      division: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error updating division:', error);
    res.status(500).json({ error: 'Failed to update division' });
  }
});

// Create cluster
router.post('/clusters', authenticateToken, async (req, res) => {
  try {
    const { divisionId, name, description, countryCode, region } = req.body;
    const companyId = req.user.company_id;

    if (!name || !divisionId) {
      return res.status(400).json({ error: 'Cluster name and division ID are required' });
    }

    const result = await pgPool.query(
      'INSERT INTO clusters (company_id, division_id, name, description, country_code, region, is_active) VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING id, name, description, country_code, region, is_active',
      [companyId, divisionId, name, description || null, countryCode || null, region || null]
    );

    res.json({
      success: true,
      cluster: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error creating cluster:', error);
    res.status(500).json({ error: 'Failed to create cluster' });
  }
});

// Update cluster
router.put('/clusters/:id', authenticateToken, async (req, res) => {
  try {
    const clusterId = parseInt(req.params.id);
    const { name, description, countryCode, region } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Cluster name is required' });
    }

    const result = await pgPool.query(
      `UPDATE clusters SET name = $1, description = $2, country_code = $3,
         region = $4, updated_at = CURRENT_TIMESTAMP, updated_by = $5
       WHERE id = $6 AND company_id = $7
       RETURNING id, name, description, country_code, region`,
      [name, description || null, countryCode || null, region || null, req.user.id, clusterId, req.user.company_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cluster not found' });
    }

    res.json({
      success: true,
      cluster: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error updating cluster:', error);
    res.status(500).json({ error: 'Failed to update cluster' });
  }
});

// Create S&OP cycle
router.post('/sop-cycles', authenticateToken, async (req, res) => {
  try {
    const { name, description, divisionId, startDate, endDate } = req.body;
    const companyId = req.user.company_id;

    if (!name || !startDate || !endDate) {
      return res.status(400).json({ error: 'Cycle name, start date, and end date are required' });
    }

    const result = await pgPool.query(
      'INSERT INTO sop_cycles (company_id, division_id, name, description, start_date, end_date, is_current, is_completed, status) VALUES ($1, $2, $3, $4, $5, $6, false, false, \'active\') RETURNING id, name, description, start_date, end_date',
      [companyId, divisionId || null, name, description || null, startDate, endDate]
    );

    res.json({
      success: true,
      sopCycle: result.rows[0]
    });
  } catch (error) {
    console.error('[API] Error creating S&OP cycle:', error);
    res.status(500).json({ error: 'Failed to create S&OP cycle' });
  }
});

// Complete setup
router.post('/complete', authenticateToken, async (req, res) => {
  try {
    const companyId = req.user.company_id;
    const userId = req.user.id;

    await pgPool.query('BEGIN');

    await pgPool.query(
      'UPDATE users SET setup_completed = true WHERE id = $1',
      [userId]
    );

    await pgPool.query(
      `UPDATE companies
       SET setup_completed = true,
           setup_wizard_accessible = false,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [companyId]
    );

    await pgPool.query('COMMIT');

    res.json({
      success: true,
      message: 'Setup completed successfully'
    });
  } catch (error) {
    await pgPool.query('ROLLBACK');
    console.error('[API] Error completing setup:', error);
    res.status(500).json({ error: 'Failed to complete setup' });
  }
});

// Persist the complete wizard state atomically and mark setup complete.
router.post('/finalize', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const companyId = req.user.company_id;
    const userId = req.user.id;
    const {
      company: companyForm = {},
      orgStructure = {},
      sopCycleConfig = null,
      sopCycleConfigs = [],
      complete = true,
    } = req.body;

    if (!companyId) {
      return res.status(400).json({ error: 'User must belong to a company.' });
    }
    if (!companyForm.name?.trim()) {
      return res.status(400).json({ error: 'Company name is required.' });
    }

    await client.query('BEGIN');

    const adminResult = await client.query(
      `SELECT 1
       FROM user_roles
       WHERE user_id = $1
         AND company_id = $2
         AND is_active = TRUE
         AND role_type IN ('company_admin', 'division_admin')`,
      [userId, companyId]
    );
    if (adminResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Only company administrators can complete setup.' });
    }

    await client.query(
      `UPDATE companies SET
         name = $1,
         description = $2,
         country = $3,
         website = $4,
         phone = $5,
         address = $6,
         city = $7,
         state_province = $8,
         postal_code = $9,
         company_size = $10,
         fiscal_year_start = $11,
         timezone = $12,
         currency = $13,
         logo_url = $14,
         notes = $15,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $16`,
      [
        companyForm.name.trim(),
        companyForm.description || null,
        companyForm.country || null,
        companyForm.website || null,
        companyForm.phone || null,
        companyForm.address || null,
        companyForm.city || null,
        companyForm.state_province || null,
        companyForm.postal_code || null,
        companyForm.company_size || null,
        companyForm.fiscal_year_start || null,
        companyForm.timezone || 'UTC',
        companyForm.currency || 'USD',
        companyForm.logo_url || null,
        companyForm.notes || null,
        companyId,
      ]
    );

    const deletedDivisionIds = (orgStructure.deletedItems?.divisions || [])
      .map(item => parsePositiveId(item.id))
      .filter(Boolean);
    const deletedClusterIds = (orgStructure.deletedItems?.clusters || [])
      .map(item => parsePositiveId(item.id))
      .filter(Boolean);

    if (deletedClusterIds.length > 0) {
      await client.query(
        `UPDATE clusters
         SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $1
         WHERE company_id = $2 AND id = ANY($3::int[])`,
        [userId, companyId, deletedClusterIds]
      );
      await client.query(
        `UPDATE sales_zones
         SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $1
         WHERE company_id = $2 AND id = ANY($3::int[])`,
        [userId, companyId, deletedClusterIds]
      );
      await client.query(
        `UPDATE division_sales_zones
         SET is_active = FALSE
         WHERE company_id = $1 AND sales_zone_id = ANY($2::int[])`,
        [companyId, deletedClusterIds]
      );
    }
    if (deletedDivisionIds.length > 0) {
      await client.query(
        `UPDATE divisions
         SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $1
         WHERE company_id = $2 AND id = ANY($3::int[])`,
        [userId, companyId, deletedDivisionIds]
      );
    }

    const divisionIdsByName = new Map();
    const divisions = Array.isArray(orgStructure.pendingDivisions)
      ? orgStructure.pendingDivisions
      : [];
    if (complete && !divisions.some(division => division.name?.trim())) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'Choose a Main Portfolio or create at least one division before completing setup.'
      });
    }

    for (const division of divisions) {
      if (!division.name?.trim()) continue;
      const requestedId = parsePositiveId(division.id);
      let result;

      if (requestedId) {
        result = await client.query(
          `UPDATE divisions
           SET name = $1, description = $2, industry = $3, is_active = TRUE,
               updated_at = CURRENT_TIMESTAMP, updated_by = $4
           WHERE id = $5 AND company_id = $6
           RETURNING id, name`,
          [
            division.name.trim(),
            division.description || null,
            division.industry || null,
            userId,
            requestedId,
            companyId,
          ]
        );
      }

      if (!result || result.rows.length === 0) {
        result = await client.query(
          `INSERT INTO divisions (
             company_id, name, description, industry, is_active, created_by, updated_by
           ) VALUES ($1, $2, $3, $4, TRUE, $5, $5)
           ON CONFLICT (company_id, name)
           DO UPDATE SET
             description = EXCLUDED.description,
             industry = EXCLUDED.industry,
             is_active = TRUE,
             updated_at = CURRENT_TIMESTAMP,
             updated_by = EXCLUDED.updated_by
           RETURNING id, name`,
          [
            companyId,
            division.name.trim(),
            division.description || null,
            division.industry || null,
            userId,
          ]
        );
      }

      divisionIdsByName.set(result.rows[0].name.toLowerCase(), result.rows[0].id);
    }

    const salesZones = Array.isArray(orgStructure.pendingSalesZones)
      ? orgStructure.pendingSalesZones
      : Array.isArray(orgStructure.pendingClusters)
        ? orgStructure.pendingClusters
      : [];
    const salesZoneIdsByName = new Map();

    for (const zone of salesZones) {
      if (!zone.name?.trim()) continue;
      const zoneResult = await client.query(
        `INSERT INTO sales_zones (
           company_id, name, description, country_code, region,
           is_active, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, TRUE, $6, $6)
         ON CONFLICT (company_id, name)
         DO UPDATE SET
           description = EXCLUDED.description,
           country_code = EXCLUDED.country_code,
           region = EXCLUDED.region,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP,
           updated_by = EXCLUDED.updated_by
         RETURNING id, name`,
        [
          companyId,
          zone.name.trim(),
          zone.description || null,
          zone.countryCode || null,
          zone.region || null,
          userId,
        ]
      );
      const salesZoneId = zoneResult.rows[0].id;
      salesZoneIdsByName.set(zoneResult.rows[0].name.toLowerCase(), salesZoneId);

      const explicitDivisionIds = Array.isArray(zone.divisionIds)
        ? zone.divisionIds.map(parsePositiveId).filter(Boolean)
        : [];
      const namedDivisionIds = Array.isArray(zone.divisionNames)
        ? zone.divisionNames
            .map(name => divisionIdsByName.get(String(name).toLowerCase()))
            .filter(Boolean)
        : [];
      const legacyDivisionId = parsePositiveId(zone.divisionId)
        || divisionIdsByName.get(String(zone.divisionName || '').toLowerCase());
      const assignedDivisionIds = explicitDivisionIds.length > 0
        ? explicitDivisionIds
        : namedDivisionIds.length > 0
          ? namedDivisionIds
        : legacyDivisionId
          ? [legacyDivisionId]
          : [...divisionIdsByName.values()];

      await client.query(
        `UPDATE division_sales_zones
         SET is_active = FALSE
         WHERE company_id = $1 AND sales_zone_id = $2`,
        [companyId, salesZoneId]
      );

      for (const divisionId of assignedDivisionIds) {
        const assignment = await client.query(
          `INSERT INTO division_sales_zones (
             company_id, division_id, sales_zone_id, assigned_by
           )
           SELECT $1, d.id, $3, $4
           FROM divisions d
           WHERE d.id = $2 AND d.company_id = $1
           ON CONFLICT (division_id, sales_zone_id)
           DO UPDATE SET is_active = TRUE, assigned_by = EXCLUDED.assigned_by
           RETURNING division_id`,
          [companyId, divisionId, salesZoneId, userId]
        );
        if (assignment.rows.length === 0) {
          throw new Error(`A selected division for sales zone "${zone.name}" is unavailable.`);
        }

        // Transitional compatibility row for legacy code still reading clusters.
        await client.query(
          `INSERT INTO clusters (
             company_id, division_id, name, description, country_code, region,
             is_active, created_by, updated_by
           ) VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $7)
           ON CONFLICT (division_id, name)
           DO UPDATE SET is_active = TRUE,
                         description = EXCLUDED.description,
                         country_code = EXCLUDED.country_code,
                         region = EXCLUDED.region,
                         updated_at = CURRENT_TIMESTAMP,
                         updated_by = EXCLUDED.updated_by`,
          [
            companyId, divisionId, zone.name.trim(), zone.description || null,
            zone.countryCode || null, zone.region || null, userId
          ]
        );
      }
    }

    const fieldMappings = [];
    for (const division of divisions) {
      if (division.fieldMapping?.trim()) {
        fieldMappings.push({
          fieldName: 'Division',
          datasetColumn: division.fieldMapping.trim(),
          divisionId: null,
        });
      }
    }
    for (const zone of salesZones) {
      if (!zone.fieldMapping?.trim()) continue;
      fieldMappings.push({
        fieldName: 'Sales Zone',
        datasetColumn: zone.fieldMapping.trim(),
        divisionId: null,
      });
    }
    if (orgStructure.enableLifecycleTracking) {
      fieldMappings.push({
        fieldName: 'Lifecycle Phase',
        datasetColumn: orgStructure.lifecycleField?.datasetColumn
          || orgStructure.csvMapping?.lifecycleColumn
          || 'Lifecycle Phase',
        divisionId: null,
        fieldType: 'lifecycle',
      });
    }
    const submittedAggregatableFields = Array.isArray(orgStructure.aggregatableFields)
      ? orgStructure.aggregatableFields
      : orgStructure.brandField?.trim()
        ? [{
            id: 'brand',
            name: 'Brand',
            datasetColumn: orgStructure.brandField.trim(),
          }]
        : [];
    const aggregatableFields = [];
    const aggregatableNames = new Set();
    const aggregatableColumns = new Set();
    for (const field of submittedAggregatableFields) {
      const fieldName = String(field?.name || '').trim();
      const datasetColumn = String(field?.datasetColumn || fieldName).trim();
      const normalizedName = fieldName.toLowerCase();
      const normalizedColumn = datasetColumn.toLowerCase();
      if (
        !fieldName
        || !datasetColumn
        || aggregatableNames.has(normalizedName)
        || aggregatableColumns.has(normalizedColumn)
      ) continue;
      if ([
        'material code',
        'description',
        'date',
        'sales',
        'division',
        'cluster',
        'sales zone',
        'product lifecycle',
        'lifecycle phase',
      ].includes(normalizedName)) {
        continue;
      }
      aggregatableNames.add(normalizedName);
      aggregatableColumns.add(normalizedColumn);
      const normalizedField = {
        id: String(field?.id || normalizedName.replace(/[^a-z0-9]+/g, '-')),
        name: fieldName,
        datasetColumn,
      };
      aggregatableFields.push(normalizedField);
      fieldMappings.push({
        fieldName,
        datasetColumn,
        divisionId: null,
        fieldType: 'aggregatable',
      });
    }

    for (const mapping of fieldMappings) {
      const fieldType = mapping.fieldType || getFieldType(mapping.fieldName);
      const isRequired = ['Division', 'Cluster'].includes(mapping.fieldName);
      const options = mapping.fieldName === 'Lifecycle Phase'
        ? { mappings: orgStructure.lifecycleMappings || [] }
        : null;
      const existingDefinition = await client.query(
        `SELECT id
         FROM aggregatable_field_defs
         WHERE company_id = $1 AND lower(field_name) = lower($2)
         ORDER BY id
         LIMIT 1`,
        [companyId, mapping.fieldName]
      );
      const definition = existingDefinition.rows.length > 0
        ? await client.query(
            `UPDATE aggregatable_field_defs
             SET field_name = $1,
                 field_type = $2,
                 is_required = $3,
                 options = COALESCE($4, options)
             WHERE id = $5
             RETURNING id`,
            [
              mapping.fieldName,
              fieldType,
              isRequired,
              options,
              existingDefinition.rows[0].id,
            ]
          )
        : await client.query(
            `INSERT INTO aggregatable_field_defs (
               company_id, field_name, field_type, is_required, options, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
            [
              companyId,
              mapping.fieldName,
              fieldType,
              isRequired,
              options,
              userId,
            ]
          );

      await client.query(
        `INSERT INTO dataset_aggregatable_field_map (
           company_id, field_def_id, dataset_column, division_id, created_by
         )
         SELECT $1, $2, $3, $4, $5
         WHERE NOT EXISTS (
           SELECT 1
           FROM dataset_aggregatable_field_map
           WHERE company_id = $1
             AND field_def_id = $2
             AND dataset_column = $3
             AND division_id IS NOT DISTINCT FROM $4::integer
         )`,
        [
          companyId,
          definition.rows[0].id,
          mapping.datasetColumn,
          mapping.divisionId,
          userId,
        ]
      );
    }

    const persistedOrgStructure = {
      hasMultipleDivisions: divisionIdsByName.size > 1,
      hasMultipleSalesZones: Boolean(
        salesZoneIdsByName.size > 1
      ),
      hasMultipleClusters: Boolean(
        salesZoneIdsByName.size > 1
      ),
      enableLifecycleTracking: Boolean(orgStructure.enableLifecycleTracking),
      lifecycleField: {
        datasetColumn: orgStructure.lifecycleField?.datasetColumn
          || orgStructure.csvMapping?.lifecycleColumn
          || 'Lifecycle Phase',
      },
      lifecycleMappings: orgStructure.lifecycleMappings || [],
      divisionUploadStyle: orgStructure.divisionUploadStyle
        || (orgStructure.importLevel === 'division'
          && orgStructure.divisionCsvType === 'withoutDivisionColumn'
          ? 'separate'
          : 'combined'),
      salesZoneUploadStyle: orgStructure.salesZoneUploadStyle
        || (orgStructure.importLevel === 'division'
          && orgStructure.divisionCsvType === 'withoutDivisionColumn'
          ? 'separate'
          : 'combined'),
      aggregatableFields,
      // Transitional compatibility for clients that still expect one Brand column.
      brandField: aggregatableFields.find(
        field => field.name.toLowerCase() === 'brand'
      )?.datasetColumn || '',
      importLevel: orgStructure.importLevel || 'company',
      csvUploadType: orgStructure.csvUploadType || null,
      divisionCsvType: orgStructure.divisionCsvType || null,
      setupFlow: orgStructure.setupFlow || {},
    };
    await client.query(
      `INSERT INTO company_settings (company_id, key, value, updated_by)
       VALUES ($1, 'organization_structure', $2, $3)
       ON CONFLICT (company_id, key)
       DO UPDATE SET value = EXCLUDED.value,
                     updated_at = CURRENT_TIMESTAMP,
                     updated_by = EXCLUDED.updated_by`,
      [companyId, persistedOrgStructure, userId]
    );

    const cadenceConfigs = Array.isArray(sopCycleConfigs) && sopCycleConfigs.length > 0
      ? sopCycleConfigs
      : sopCycleConfig?.frequency
        ? [sopCycleConfig]
        : [];
    for (const cadenceConfig of cadenceConfigs) {
      const requestedDivisionName = String(cadenceConfig.divisionName || '').trim();
      const configuredDivisionId = parsePositiveId(cadenceConfig.divisionId)
        || divisionIdsByName.get(requestedDivisionName.toLowerCase())
        || null;
      if (requestedDivisionName && !configuredDivisionId) {
        if (complete) {
          throw new Error(`Planning cadence division "${requestedDivisionName}" is unavailable.`);
        }
        continue;
      }
      await client.query(
        `DELETE FROM sop_cycle_configs
         WHERE company_id = $1
           AND division_id IS NOT DISTINCT FROM $2::integer
           AND frequency <> $3`,
        [companyId, configuredDivisionId, cadenceConfig.frequency]
      );
      await client.query(
        `INSERT INTO sop_cycle_configs (
           company_id, division_id, frequency, day_type, start_day, start_month,
           cut_off_days, is_active, auto_generate, generate_from_date,
           generate_count, working_days_config, working_days_settings,
           created_by, updated_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, $8, $9, $10, $11, $12, $12
         )
         ON CONFLICT (company_id, division_id, frequency)
         DO UPDATE SET
           day_type = EXCLUDED.day_type,
           start_day = EXCLUDED.start_day,
           start_month = EXCLUDED.start_month,
           cut_off_days = EXCLUDED.cut_off_days,
           is_active = TRUE,
           auto_generate = EXCLUDED.auto_generate,
           generate_from_date = EXCLUDED.generate_from_date,
           generate_count = EXCLUDED.generate_count,
           working_days_config = EXCLUDED.working_days_config,
           working_days_settings = EXCLUDED.working_days_settings,
           updated_at = CURRENT_TIMESTAMP,
           updated_by = EXCLUDED.updated_by`,
        [
          companyId,
          configuredDivisionId,
          cadenceConfig.frequency,
          cadenceConfig.dayType || 'regular',
          cadenceConfig.startDay || 1,
          cadenceConfig.startMonth || null,
          cadenceConfig.cutOffDays ?? 3,
          cadenceConfig.generateFromDate || new Date().toISOString().slice(0, 10),
          cadenceConfig.generateCount || 12,
          cadenceConfig.workingDaysConfig || null,
          cadenceConfig.workingDaysSettings || null,
          userId,
        ]
      );
    }

    if (complete) {
      await client.query(
        'UPDATE users SET setup_completed = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
        [userId]
      );
      await client.query(
        `UPDATE companies
         SET setup_completed = TRUE,
             setup_wizard_accessible = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [companyId]
      );
    }

    await client.query('COMMIT');
    res.json({
      success: true,
      message: complete ? 'Setup completed successfully.' : 'Setup draft saved.',
      completed: Boolean(complete),
      summary: {
        divisions: divisionIdsByName.size,
        salesZones: salesZoneIdsByName.size,
        clusters: salesZoneIdsByName.size,
        mappings: fieldMappings.length,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[API] Error finalizing setup:', error);
    res.status(500).json({
      error: 'Failed to finalize setup.',
      details: error.message,
    });
  } finally {
    client.release();
  }
});

// Create divisions from CSV (silent creation for setup wizard)
router.post('/csv/create-divisions', authenticateToken, async (req, res) => {
  try {
    const { divisions, companyId } = req.body;
    const userId = req.user.id;

    if (!divisions || !Array.isArray(divisions)) {
      return res.status(400).json({ error: 'Divisions array is required' });
    }

    const createdDivisions = [];

    for (const divisionName of divisions) {
      const result = await pgPool.query(
        'INSERT INTO divisions (company_id, name, description, created_by, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id, name',
        [companyId, divisionName, `Division: ${divisionName}`, userId]
      );
      createdDivisions.push(result.rows[0]);
    }

    res.json({
      success: true,
      message: `Created ${createdDivisions.length} divisions`,
      divisions: createdDivisions
    });
  } catch (error) {
    console.error('[API] Error creating divisions from CSV:', error);
    res.status(500).json({ error: 'Failed to create divisions from CSV' });
  }
});

// Create clusters from CSV (silent creation for setup wizard)
router.post('/csv/create-clusters', authenticateToken, async (req, res) => {
  try {
    const { clusters, divisionNames, companyId } = req.body;
    const userId = req.user.id;

    if (!clusters || !Array.isArray(clusters)) {
      return res.status(400).json({ error: 'Clusters array is required' });
    }

    const createdClusters = [];

    if (divisionNames && divisionNames.length > 0) {
      // Scenario 1: Division names provided - create clusters for specific divisions
      const divisionsResult = await pgPool.query(
        'SELECT id, name FROM divisions WHERE company_id = $1 AND name = ANY($2)',
        [companyId, divisionNames]
      );
      const divisions = divisionsResult.rows;

      // Create clusters for each matching division
      for (const division of divisions) {
        for (const clusterName of clusters) {
          const result = await pgPool.query(
            'INSERT INTO clusters (company_id, division_id, name, description, created_by, is_active) VALUES ($1, $2, $3, $4, $5, true) RETURNING id, name, division_id',
            [companyId, division.id, clusterName, `Cluster: ${clusterName}`, userId]
          );
          createdClusters.push(result.rows[0]);
        }
      }
    } else {
      // Scenario 2: No division names provided - create clusters for all divisions
      const divisionsResult = await pgPool.query(
        'SELECT id, name FROM divisions WHERE company_id = $1',
        [companyId]
      );
      const divisions = divisionsResult.rows;

      if (divisions.length === 0) {
        // No divisions exist yet - create a default division first
        const defaultDivisionResult = await pgPool.query(
          'INSERT INTO divisions (company_id, name, description, created_by, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id, name',
          [companyId, 'Default Division', 'Default division for cluster creation', userId]
        );
        divisions.push(defaultDivisionResult.rows[0]);
      }

      // Create clusters for each division
      for (const division of divisions) {
        for (const clusterName of clusters) {
          const result = await pgPool.query(
            'INSERT INTO clusters (company_id, division_id, name, description, created_by, is_active) VALUES ($1, $2, $3, $4, $5, true) RETURNING id, name, division_id',
            [companyId, division.id, clusterName, `Cluster: ${clusterName}`, userId]
          );
          createdClusters.push(result.rows[0]);
        }
      }
    }

    res.json({
      success: true,
      message: `Created ${createdClusters.length} clusters`,
      clusters: createdClusters
    });
  } catch (error) {
    console.error('[API] Error creating clusters from CSV:', error);
    res.status(500).json({ error: 'Failed to create clusters from CSV' });
  }
});

export default router; 
