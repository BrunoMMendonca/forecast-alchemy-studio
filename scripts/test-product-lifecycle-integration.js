import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
let companyId;

try {
  const company = await pgPool.query(
    `INSERT INTO companies (name, setup_completed)
     VALUES ($1, TRUE) RETURNING id`,
    [`Lifecycle Integration ${crypto.randomUUID()}`]
  );
  companyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [companyId, `lifecycle_${companyId}`, `lifecycle-${companyId}@example.com`]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [userId, companyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Portfolio', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Portugal', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, assigned_by
     ) VALUES ($1, $2, $3, $4)`,
    [companyId, division.rows[0].id, zone.rows[0].id, userId]
  );
  const lifecycleMappings = [
    { id: 'emerging', value: 'Emerging', phase: 'launch' },
    { id: 'core', value: 'Core', phase: 'stable' },
  ];
  await pgPool.query(
    `INSERT INTO company_settings (company_id, key, value, updated_by)
     VALUES ($1, 'organization_structure', $2, $3)`,
    [
      companyId,
      {
        enableLifecycleTracking: true,
        lifecycleField: { datasetColumn: 'Status' },
        lifecycleMappings,
        importLevel: 'division',
        divisionCsvType: 'withoutDivisionColumn',
      },
      userId
    ]
  );
  const definition = await pgPool.query(
    `INSERT INTO aggregatable_field_defs (
       company_id, field_name, field_type, options, created_by
     ) VALUES ($1, 'Lifecycle Phase', 'lifecycle', $2, $3)
     RETURNING id`,
    [companyId, { mappings: lifecycleMappings }, userId]
  );
  await pgPool.query(
    `INSERT INTO dataset_aggregatable_field_map (
       company_id, field_def_id, dataset_column, created_by
     ) VALUES ($1, $2, 'Status', $3)`,
    [companyId, definition.rows[0].id, userId]
  );
  const cycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, frequency, status, created_by
     ) VALUES ($1, $2, 'Lifecycle Cycle', '2026-06-01', 'monthly', 'active', $3)
     RETURNING id`,
    [companyId, division.rows[0].id, userId]
  );
  const cycleZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, status
     ) VALUES ($1, $2, $3, 'draft') RETURNING id`,
    [companyId, cycle.rows[0].id, zone.rows[0].id]
  );
  const token = jwt.sign(
    { userId },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '10m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (
       user_id, session_token, refresh_token, expires_at
     ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [userId, token, crypto.randomBytes(32).toString('hex')]
  );

  const headers = [
    'Material Code', 'Description', 'Status', '2024-01-01', '2024-02-01'
  ];
  const mappings = [
    { role: 'Material Code', originalName: 'Material Code' },
    { role: 'Description', originalName: 'Description' },
    { role: 'Lifecycle Phase', originalName: 'Status' },
    { role: 'Date', originalName: '2024-01-01' },
    { role: 'Date', originalName: '2024-02-01' },
  ];
  const importVersion = async (status, fileName) => {
    const data = [{
      'Material Code': 'SKU-LIFE-1',
      Description: 'Lifecycle product',
      Status: status,
      '2024-01-01': 10,
      '2024-02-01': 12,
    }];
    const response = await fetch(`${baseUrl}/process-manual-import`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        headers,
        data,
        mappings,
        dateRange: { start: 3, end: 4 },
        dateFormat: 'yyyy-mm-dd',
        finalColumnRoles: mappings.map(mapping => mapping.role),
        originalCsvString: `${fileName},${status}`,
        divisionId: division.rows[0].id,
        salesZoneId: zone.rows[0].id,
        selectedDivision: 'Portfolio',
        selectedSalesZone: 'Portugal',
        fileName,
      })
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    return body;
  };

  await importVersion('Emerging', 'lifecycle-v1.csv');
  await importVersion('Core', 'lifecycle-v2.csv');

  const history = await pgPool.query(
    `SELECT previous_value, value, canonical_phase, change_type
     FROM sku_aggregatable_value_history
     WHERE company_id = $1
     ORDER BY id`,
    [companyId]
  );
  assert.equal(history.rows.length, 2);
  assert.deepEqual(history.rows[0], {
    previous_value: null,
    value: 'launch',
    canonical_phase: 'launch',
    change_type: 'created',
  });
  assert.deepEqual(history.rows[1], {
    previous_value: 'launch',
    value: 'stable',
    canonical_phase: 'stable',
    change_type: 'changed',
  });

  const stale = await pgPool.query(
    `SELECT status, stale_skus
     FROM forecast_cycle_zones WHERE id = $1`,
    [cycleZone.rows[0].id]
  );
  assert.equal(stale.rows[0].status, 'stale');
  assert.deepEqual(stale.rows[0].stale_skus, ['SKU-LIFE-1']);

  const contextResponse = await fetch(
    `${baseUrl}/forecast/lifecycle-context?cycleZoneId=${cycleZone.rows[0].id}&sku=SKU-LIFE-1`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const context = await contextResponse.json();
  assert.equal(contextResponse.status, 200, JSON.stringify(context));
  assert.equal(context.lifecycle.currentPhase, 'stable');
  assert.equal(context.lifecycle.previousPhase, 'launch');
  assert.equal(context.lifecycle.changedForCycle, true);
  assert.equal(context.lifecycle.isStale, true);

  console.log('Product lifecycle import, history, stale-state, and review checks passed.');
} finally {
  if (companyId) {
    await pgPool.query(`SET session_replication_role = 'replica'`);
    await pgPool.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await pgPool.query(`SET session_replication_role = 'origin'`);
  }
  await pgPool.end();
}
