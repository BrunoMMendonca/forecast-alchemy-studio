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
    [`Multi Division Import ${crypto.randomUUID()}`]
  );
  companyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [companyId, `multi_div_${companyId}`, `multi-div-${companyId}@example.com`]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [userId, companyId]
  );
  const divisions = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES
       ($1, 'Beverages', TRUE, $2),
       ($1, 'Foods', TRUE, $2)
     RETURNING id, name`,
    [companyId, userId]
  );
  const divisionIds = Object.fromEntries(
    divisions.rows.map(division => [division.name, division.id])
  );
  const zones = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES
       ($1, 'Portugal', TRUE, $2),
       ($1, 'Spain', TRUE, $2)
     RETURNING id, name`,
    [companyId, userId]
  );
  for (const divisionId of Object.values(divisionIds)) {
    for (const zone of zones.rows) {
      await pgPool.query(
        `INSERT INTO division_sales_zones (
           company_id, division_id, sales_zone_id, assigned_by
         ) VALUES ($1, $2, $3, $4)`,
        [companyId, divisionId, zone.id, userId]
      );
    }
  }
  await pgPool.query(
    `INSERT INTO company_settings (company_id, key, value, updated_by)
     VALUES ($1, 'organization_structure', $2, $3)`,
    [
      companyId,
      {
        hasMultipleDivisions: true,
        hasMultipleSalesZones: true,
        divisionUploadStyle: 'combined',
        salesZoneUploadStyle: 'combined',
        importLevel: 'company',
        divisionCsvType: 'withDivisionColumn',
      },
      userId
    ]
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
  const configHeaders = { Authorization: `Bearer ${token}` };
  let configResponse = await fetch(`${baseUrl}/organization-structure-config`, {
    headers: configHeaders
  });
  let configBody = await configResponse.json();
  assert.equal(configResponse.status, 200, JSON.stringify(configBody));
  assert.equal(configBody.config.divisionUploadStyle, 'combined');
  assert.equal(configBody.config.salesZoneUploadStyle, 'combined');

  await pgPool.query(
    `UPDATE company_settings
     SET value = (value - 'divisionUploadStyle' - 'salesZoneUploadStyle')
       || '{"importLevel":"division","divisionCsvType":"withoutDivisionColumn"}'::jsonb
     WHERE company_id = $1 AND key = 'organization_structure'`,
    [companyId]
  );
  configResponse = await fetch(`${baseUrl}/organization-structure-config`, {
    headers: configHeaders
  });
  configBody = await configResponse.json();
  assert.equal(configBody.config.divisionUploadStyle, 'separate');
  assert.equal(configBody.config.salesZoneUploadStyle, 'separate');
  await pgPool.query(
    `UPDATE company_settings
     SET value = value || $2::jsonb
     WHERE company_id = $1 AND key = 'organization_structure'`,
    [
      companyId,
      {
        divisionUploadStyle: 'combined',
        salesZoneUploadStyle: 'combined',
        importLevel: 'company',
        divisionCsvType: 'withDivisionColumn',
      }
    ]
  );

  const headers = [
    'Division', 'Sales Zone', 'Material Code', 'Description',
    '2024-01-01', '2024-02-01'
  ];
  const mappings = [
    { role: 'Division', originalName: 'Division' },
    { role: 'Sales Zone', originalName: 'Sales Zone' },
    { role: 'Material Code', originalName: 'Material Code' },
    { role: 'Description', originalName: 'Description' },
    { role: 'Date', originalName: '2024-01-01' },
    { role: 'Date', originalName: '2024-02-01' },
  ];
  const data = [
    ['Beverages', 'Portugal', 'BEV-PT-1'],
    ['Beverages', 'Spain', 'BEV-ES-1'],
    ['Foods', 'Portugal', 'FOOD-PT-1'],
    ['Foods', 'Spain', 'FOOD-ES-1'],
  ].map(([division, zone, sku], index) => ({
    Division: division,
    'Sales Zone': zone,
    'Material Code': sku,
    Description: `${division} ${zone}`,
    '2024-01-01': 10 + index,
    '2024-02-01': 20 + index,
  }));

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
      dateRange: { start: 4, end: 5 },
      dateFormat: 'yyyy-mm-dd',
      finalColumnRoles: mappings.map(mapping => mapping.role),
      originalCsvString: 'combined-division-zone-fixture',
      fileName: 'all-divisions.csv',
    })
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.datasets.length, 4);
  assert.equal(new Set(body.datasets.map(dataset => dataset.divisionName)).size, 2);
  assert.equal(new Set(body.datasets.map(dataset => dataset.salesZoneName)).size, 2);
  assert.equal(new Set(body.datasets.map(dataset => dataset.datasetSourceId)).size, 4);

  const sources = await pgPool.query(
    `SELECT division.name AS division_name, zone.name AS zone_name,
            dataset.version_number, batch.import_mode
     FROM dataset_sources source
     JOIN divisions division ON division.id = source.division_id
     JOIN sales_zones zone ON zone.id = source.sales_zone_id
     JOIN datasets dataset ON dataset.source_id = source.id
     JOIN dataset_import_batches batch ON batch.id = dataset.import_batch_id
     WHERE source.company_id = $1
     ORDER BY division.name, zone.name`,
    [companyId]
  );
  assert.equal(sources.rows.length, 4);
  assert.ok(sources.rows.every(row => row.version_number === 1));
  assert.ok(sources.rows.every(row => row.import_mode === 'multi_zone'));

  console.log('Combined multi-division and multi-zone import checks passed.');
} finally {
  if (companyId) {
    await pgPool.query(`SET session_replication_role = 'replica'`);
    await pgPool.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await pgPool.query(`SET session_replication_role = 'origin'`);
  }
  await pgPool.end();
}
