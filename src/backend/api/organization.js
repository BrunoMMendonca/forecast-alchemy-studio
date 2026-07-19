import express from 'express';
import { Pool } from 'pg';
import { appendTenantScopeFilter, authenticateToken } from '../auth.js';
import { getUserRoles } from '../db.js';

const router = express.Router();

// Database configuration
const pgPool = new Pool({
  host: process.env.PGHOST,
  port: process.env.PGPORT,
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD
});

// Helper function to check if division has associated data
async function checkDivisionDataUsage(divisionId) {
  const client = await pgPool.connect();
  try {
    // Check if division is referenced in datasets
    const datasetQuery = `
      SELECT COUNT(*) as count 
      FROM datasets 
      WHERE division_id = $1
    `;
    const datasetResult = await client.query(datasetQuery, [divisionId]);
    
    const salesZoneQuery = `
      SELECT COUNT(*) as count 
      FROM division_sales_zones
      WHERE division_id = $1 AND is_active = true
    `;
    const salesZoneResult = await client.query(salesZoneQuery, [divisionId]);
    
    // Check if division is referenced in S&OP cycles
    const sopQuery = `
      SELECT COUNT(*) as count 
      FROM sop_cycles 
      WHERE division_id = $1
    `;
    const sopResult = await client.query(sopQuery, [divisionId]);
    
    const totalUsage = parseInt(datasetResult.rows[0].count) + 
                      parseInt(salesZoneResult.rows[0].count) +
                      parseInt(sopResult.rows[0].count);
    
    return {
      hasData: totalUsage > 0,
      datasetCount: parseInt(datasetResult.rows[0].count),
      salesZoneCount: parseInt(salesZoneResult.rows[0].count),
      sopCount: parseInt(sopResult.rows[0].count),
      totalCount: totalUsage
    };
  } finally {
    client.release();
  }
}

// Get divisions for a company
router.get('/divisions', authenticateToken, async (req, res) => {
  try {
    const params = [req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'division.id',
      salesZone: placeholder => `EXISTS (
        SELECT 1 FROM division_sales_zones role_assignment
        WHERE role_assignment.company_id = division.company_id
          AND role_assignment.division_id = division.id
          AND role_assignment.sales_zone_id = ${placeholder}
          AND role_assignment.is_active = TRUE
      )`,
    });
    const result = await pgPool.query(
      `SELECT division.id, division.name, division.description, division.industry,
              division.is_active, division.created_at, division.updated_at
       FROM divisions division
       WHERE division.company_id = $1 AND division.is_active = TRUE
         ${roleScopeFilter}
       ORDER BY division.name`,
      params
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[API] Error fetching divisions:', error);
    res.status(500).json({ error: 'Failed to fetch divisions' });
  }
});

// GET /api/divisions - Get all active divisions
router.get('/divisions/active', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const params = [req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'division.id',
      salesZone: placeholder => `EXISTS (
        SELECT 1 FROM division_sales_zones role_assignment
        WHERE role_assignment.company_id = division.company_id
          AND role_assignment.division_id = division.id
          AND role_assignment.sales_zone_id = ${placeholder}
          AND role_assignment.is_active = TRUE
      )`,
    });
    const query = `
      SELECT division.id, division.name, division.description, division.industry,
             division.is_active, division.deleted_at, division.deleted_by,
             division.created_at, division.updated_at
      FROM divisions division
      WHERE division.company_id = $1 AND division.is_active = true
        ${roleScopeFilter}
      ORDER BY division.name
    `;
    const result = await client.query(query, params);
    res.json({ divisions: result.rows });
  } catch (error) {
    console.error('Error fetching divisions:', error);
    res.status(500).json({ error: 'Failed to fetch divisions' });
  } finally {
    client.release();
  }
});

// GET /api/divisions/inactive - Get all inactive divisions
router.get('/divisions/inactive', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const params = [req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'division.id',
      salesZone: placeholder => `EXISTS (
        SELECT 1 FROM division_sales_zones role_assignment
        WHERE role_assignment.company_id = division.company_id
          AND role_assignment.division_id = division.id
          AND role_assignment.sales_zone_id = ${placeholder}
      )`,
    });
    // Simple query without JOIN to avoid any table existence issues
    const query = `
      SELECT division.id, division.name, division.description, division.industry,
             division.is_active, division.deleted_at, division.deleted_by,
             division.created_at, division.updated_at,
             'Unknown User' as deleted_by_username
      FROM divisions division
      WHERE division.company_id = $1 AND division.is_active = false
        ${roleScopeFilter}
      ORDER BY division.deleted_at DESC
    `;
    
    const result = await client.query(query, params);
    console.log(`Found ${result.rows.length} inactive divisions`);
    res.json({ divisions: result.rows });
  } catch (error) {
    console.error('Error fetching inactive divisions:', error);
    res.status(500).json({ error: 'Failed to fetch inactive divisions' });
  } finally {
    client.release();
  }
});

// DELETE /api/divisions/:id - Soft delete division
router.delete('/divisions/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const forceHardDelete = req.headers['x-force-hard-delete'] === 'true';
  const userId = req.user.id;
  
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    
    // Check if division exists
    const divisionQuery = 'SELECT * FROM divisions WHERE id = $1 AND company_id = $2';
    const divisionResult = await client.query(divisionQuery, [id, req.user.company_id]);
    
    if (divisionResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Division not found' });
    }
    
    const division = divisionResult.rows[0];
    
    // Check if division is already deleted
    if (!division.is_active) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Division is already deleted' });
    }
    
    // Check data usage
    const usage = await checkDivisionDataUsage(id);
    
    if (usage.hasData && !forceHardDelete) {
      await client.query('ROLLBACK');
      return res.status(400).json({ 
        error: 'Division is in use',
        details: {
          datasetCount: usage.datasetCount,
          salesZoneCount: usage.salesZoneCount,
          sopCount: usage.sopCount,
          totalCount: usage.totalCount
        }
      });
    }
    
    if (usage.hasData && forceHardDelete) {
      // Hard delete - remove all associated data
      console.log(`Hard deleting division ${id} with ${usage.totalCount} associated records`);
      
      // Delete associated datasets
      if (usage.datasetCount > 0) {
        await client.query('DELETE FROM datasets WHERE division_id = $1', [id]);
      }
      
      if (usage.salesZoneCount > 0) {
        await client.query('DELETE FROM division_sales_zones WHERE division_id = $1', [id]);
      }
      
      // Delete associated S&OP cycles
      if (usage.sopCount > 0) {
        await client.query('DELETE FROM sop_cycles WHERE division_id = $1', [id]);
      }
      
      // Delete the division
      await client.query('DELETE FROM divisions WHERE id = $1', [id]);
      
      await client.query('COMMIT');
      return res.json({ 
        success: true, 
        method: 'hard',
        message: 'Division and all associated data deleted permanently'
      });
    } else {
      // Soft delete - no associated data
      console.log(`Soft deleting division ${id} (no associated data)`);
      
      const updateQuery = `
        UPDATE divisions 
        SET is_active = false, deleted_at = NOW(), deleted_by = $1
        WHERE id = $2
      `;
      await client.query(updateQuery, [userId, id]);
      
      await client.query('COMMIT');
      return res.json({ 
        success: true, 
        method: 'soft',
        message: 'Division soft deleted successfully'
      });
    }
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error deleting division:', error);
    res.status(500).json({ error: 'Failed to delete division' });
  } finally {
    client.release();
  }
});

// PUT /api/divisions/:id/restore - Restore soft deleted division
router.put('/divisions/:id/restore', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    
    // Check if division exists and is deleted
    const divisionQuery = 'SELECT * FROM divisions WHERE id = $1 AND company_id = $2';
    const divisionResult = await client.query(divisionQuery, [id, req.user.company_id]);
    
    if (divisionResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Division not found' });
    }
    
    const division = divisionResult.rows[0];
    
    if (division.is_active) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Division is already active' });
    }
    
    // Restore the division
    const restoreQuery = `
      UPDATE divisions 
      SET is_active = true, deleted_at = NULL, deleted_by = NULL
      WHERE id = $1
    `;
    await client.query(restoreQuery, [id]);
    
    await client.query('COMMIT');
    res.json({ 
      success: true, 
      message: 'Division restored successfully' 
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error restoring division:', error);
    res.status(500).json({ error: 'Failed to restore division' });
  } finally {
    client.release();
  }
});

// GET /api/divisions/:id/usage - Get division usage statistics
router.get('/divisions/:id/usage', authenticateToken, async (req, res) => {
  const { id } = req.params;
  
  try {
    const usage = await checkDivisionDataUsage(id);
    res.json({ 
      divisionId: id,
      usage: usage
    });
  } catch (error) {
    console.error('Error checking division usage:', error);
    res.status(500).json({ error: 'Failed to check division usage' });
  }
});

// Get S&OP cycles for a company
router.get('/sop-cycles', authenticateToken, async (req, res) => {
  try {
    const params = [req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'cycle.division_id',
      salesZone: placeholder => `EXISTS (
        SELECT 1 FROM forecast_cycle_zones role_zone
        WHERE role_zone.sop_cycle_id = cycle.id
          AND role_zone.sales_zone_id = ${placeholder}
      )`,
    });
    const result = await pgPool.query(
      `SELECT cycle.id, cycle.name, cycle.description, cycle.start_date,
              cycle.end_date, cycle.status, cycle.is_current, cycle.created_at,
              division.name AS division_name
       FROM sop_cycles cycle
       JOIN divisions division ON division.id = cycle.division_id
       WHERE cycle.company_id = $1
         ${roleScopeFilter}
       ORDER BY cycle.start_date DESC`,
      params
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[API] Error fetching S&OP cycles:', error);
    res.status(500).json({ error: 'Failed to fetch S&OP cycles' });
  }
});

// Get the current planning-cadence template for the company default and each
// division override. Older rows may contain one record per frequency, so pick
// the most recently updated record for each scope.
router.get('/planning-cadence-configs', authenticateToken, async (req, res) => {
  try {
    const result = await pgPool.query(
      `SELECT DISTINCT ON (config.division_id)
              config.id,
              config.company_id AS "companyId",
              config.division_id AS "divisionId",
              division.name AS "divisionName",
              config.frequency,
              config.day_type AS "dayType",
              config.start_day AS "startDay",
              config.start_month AS "startMonth",
              config.cut_off_days AS "cutOffDays",
              config.is_active AS "isActive",
              config.description,
              config.auto_generate AS "autoGenerate",
              config.generate_from_date AS "generateFromDate",
              config.generate_count AS "generateCount",
              config.working_days_config AS "workingDaysConfig",
              config.working_days_settings AS "workingDaysSettings"
       FROM sop_cycle_configs config
       LEFT JOIN divisions division ON division.id = config.division_id
       WHERE config.company_id = $1 AND config.is_active = TRUE
       ORDER BY config.division_id, config.updated_at DESC, config.id DESC`,
      [req.user.company_id]
    );
    res.json({ configs: result.rows });
  } catch (error) {
    console.error('[planning-cadence-configs:list] Error:', error);
    res.status(500).json({ error: 'Failed to load planning cadence configurations.' });
  }
});

// Get user roles for a company
router.get('/user-roles', authenticateToken, async (req, res) => {
  try {
    const companyId = req.user.company_id;
    const userRoles = await getUserRoles(req.user.id, companyId);
    res.json(userRoles);
  } catch (error) {
    console.error('[API] Error fetching user roles:', error);
    res.status(500).json({ error: 'Failed to fetch user roles' });
  }
});

// Get companies
router.get('/companies', authenticateToken, async (req, res) => {
  try {
    const result = await pgPool.query(
      `SELECT id, name, description, country, website, phone, address, city,
              state_province, postal_code, company_size, fiscal_year_start,
              timezone, currency, logo_url, notes
       FROM companies
       WHERE id = $1 AND is_active = true`,
      [req.user.company_id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[API] Error fetching companies:', error);
    res.status(500).json({ error: 'Failed to fetch companies' });
  }
});

// Get organization structure configuration
router.get('/organization-structure-config', authenticateToken, async (req, res) => {
  try {
    const defaults = {
      hasMultipleDivisions: false,
      hasMultipleSalesZones: false,
      hasMultipleClusters: false,
      enableLifecycleTracking: false,
      lifecycleField: {
        datasetColumn: 'Lifecycle Phase',
      },
      lifecycleMappings: [],
      divisionUploadStyle: 'combined',
      salesZoneUploadStyle: 'combined',
      productIdentifiers: {
        skuCodeColumn: 'Material Code',
        skuDescriptionColumn: 'Description',
      },
      aggregatableFields: [
        { id: 'brand', name: 'Brand', datasetColumn: 'Brand' },
      ],
      importLevel: 'company',
      csvUploadType: null,
      divisionCsvType: null,
      setupCsvMappings: {},
      setupFlow: {
        skipDivisionStep: false,
        skipClusterStep: false,
        divisionValue: null,
        clusterValue: null,
        requiresCsvUpload: false,
        csvImportSkippable: false,
        csvStructure: {
          hasDivisionColumn: false,
          hasClusterColumn: false,
          hasLifecycleColumn: false,
        },
      }
    };

    const result = await pgPool.query(
      `SELECT value
       FROM company_settings
       WHERE company_id = $1
         AND key IN ('organization_structure', 'organization_structure_config')
       ORDER BY CASE WHEN key = 'organization_structure' THEN 0 ELSE 1 END
       LIMIT 1`,
      [req.user.company_id]
    );
    const saved = result.rows[0]?.value || {};
    const aggregatableFields = Array.isArray(saved.aggregatableFields)
      ? saved.aggregatableFields
      : saved.brandField
        ? [{ id: 'brand', name: 'Brand', datasetColumn: saved.brandField }]
        : defaults.aggregatableFields;
    const legacySeparateUploads = saved.importLevel === 'division'
      && saved.divisionCsvType === 'withoutDivisionColumn';
    res.json({
      config: {
        ...defaults,
        ...saved,
        divisionUploadStyle: saved.divisionUploadStyle
          || (legacySeparateUploads ? 'separate' : 'combined'),
        salesZoneUploadStyle: saved.salesZoneUploadStyle
          || (legacySeparateUploads ? 'separate' : 'combined'),
        aggregatableFields,
      }
    });
  } catch (error) {
    console.error('[API] Error getting organization structure configuration:', error);
    res.status(500).json({ error: 'Failed to get organization structure configuration' });
  }
});

router.put('/organization-structure-config', authenticateToken, async (req, res) => {
  try {
    const config = req.body?.config || req.body;
    const result = await pgPool.query(
      `INSERT INTO company_settings (company_id, key, value, updated_by)
       VALUES ($1, 'organization_structure', $2, $3)
       ON CONFLICT (company_id, key)
       DO UPDATE SET value = EXCLUDED.value,
                     updated_at = CURRENT_TIMESTAMP,
                     updated_by = EXCLUDED.updated_by
       RETURNING value`,
      [req.user.company_id, config || {}, req.user.id]
    );
    res.json({ success: true, config: result.rows[0].value });
  } catch (error) {
    console.error('[API] Error saving organization structure configuration:', error);
    res.status(500).json({ error: 'Failed to save organization structure configuration' });
  }
});

router.get('/sales-zones', authenticateToken, async (req, res) => {
  try {
    const params = [req.user.company_id];
    const roleScopeFilter = appendTenantScopeFilter(req, params, {
      division: 'd.id',
      salesZone: 'sz.id',
    });
    const result = await pgPool.query(
      `SELECT sz.*,
              COALESCE(
                json_agg(
                  json_build_object('id', d.id, 'name', d.name)
                  ORDER BY d.name
                ) FILTER (WHERE d.id IS NOT NULL),
                '[]'::json
              ) AS divisions
       FROM sales_zones sz
       LEFT JOIN division_sales_zones dsz
         ON dsz.sales_zone_id = sz.id AND dsz.is_active = TRUE
       LEFT JOIN divisions d
         ON d.id = dsz.division_id AND d.is_active = TRUE
       WHERE sz.company_id = $1 AND sz.is_active = TRUE
         ${roleScopeFilter}
       GROUP BY sz.id
       ORDER BY sz.name`,
      params
    );
    res.json({ salesZones: result.rows });
  } catch (error) {
    console.error('[sales-zones:list] Error:', error);
    res.status(500).json({ error: 'Failed to load sales zones.' });
  }
});

router.post('/sales-zones', authenticateToken, async (req, res) => {
  try {
    const { name, description, countryCode, region, divisionIds = [] } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Sales zone name is required.' });
    const result = await pgPool.query(
      `INSERT INTO sales_zones (
         company_id, name, description, country_code, region, created_by, updated_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (company_id, name)
       DO UPDATE SET description = EXCLUDED.description,
                     country_code = EXCLUDED.country_code,
                     region = EXCLUDED.region,
                     is_active = TRUE,
                     updated_by = EXCLUDED.updated_by,
                     updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        req.user.company_id, name.trim(), description || null,
        countryCode || null, region || null, req.user.id
      ]
    );
    const zone = result.rows[0];
    for (const rawDivisionId of divisionIds) {
      const divisionId = Number(rawDivisionId);
      await pgPool.query(
        `INSERT INTO division_sales_zones (
           company_id, division_id, sales_zone_id, assigned_by
         )
         SELECT $1, d.id, $3, $4
         FROM divisions d
         WHERE d.id = $2 AND d.company_id = $1
         ON CONFLICT (division_id, sales_zone_id)
         DO UPDATE SET is_active = TRUE, assigned_by = EXCLUDED.assigned_by`,
        [req.user.company_id, divisionId, zone.id, req.user.id]
      );
    }
    res.status(201).json({ success: true, salesZone: zone });
  } catch (error) {
    console.error('[sales-zones:create] Error:', error);
    res.status(500).json({ error: 'Failed to create sales zone.', details: error.message });
  }
});

router.put('/sales-zones/:zoneId/assignments', authenticateToken, async (req, res) => {
  const client = await pgPool.connect();
  try {
    const zoneId = Number(req.params.zoneId);
    const divisionIds = [...new Set((req.body.divisionIds || []).map(Number).filter(Number.isInteger))];
    await client.query('BEGIN');
    const zone = await client.query(
      'SELECT id FROM sales_zones WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [zoneId, req.user.company_id]
    );
    if (zone.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Sales zone not found.' });
    }
    await client.query(
      'UPDATE division_sales_zones SET is_active = FALSE WHERE sales_zone_id = $1 AND company_id = $2',
      [zoneId, req.user.company_id]
    );
    for (const divisionId of divisionIds) {
      await client.query(
        `INSERT INTO division_sales_zones (
           company_id, division_id, sales_zone_id, assigned_by
         )
         SELECT $1, d.id, $3, $4
         FROM divisions d
         WHERE d.id = $2 AND d.company_id = $1
         ON CONFLICT (division_id, sales_zone_id)
         DO UPDATE SET is_active = TRUE, assigned_by = EXCLUDED.assigned_by`,
        [req.user.company_id, divisionId, zoneId, req.user.id]
      );
    }
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[sales-zones:assign] Error:', error);
    res.status(500).json({ error: 'Failed to update sales-zone assignments.' });
  } finally {
    client.release();
  }
});

router.delete('/sales-zones/:zoneId', authenticateToken, async (req, res) => {
  try {
    const result = await pgPool.query(
      `UPDATE sales_zones
       SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $1
       WHERE id = $2 AND company_id = $3
       RETURNING id`,
      [req.user.id, Number(req.params.zoneId), req.user.company_id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Sales zone not found.' });
    await pgPool.query(
      `UPDATE division_sales_zones
       SET is_active = FALSE
       WHERE sales_zone_id = $1 AND company_id = $2`,
      [Number(req.params.zoneId), req.user.company_id]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('[sales-zones:delete] Error:', error);
    res.status(500).json({ error: 'Failed to archive sales zone.' });
  }
});

export default router;
