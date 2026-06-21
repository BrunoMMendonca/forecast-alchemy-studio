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
    [`Explore Aggregation ${crypto.randomUUID()}`]
  );
  companyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [companyId, `explore_${companyId}`, `explore-${companyId}@example.test`]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [userId, companyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Beverages', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  const divisionId = division.rows[0].id;
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Portugal', TRUE, $2) RETURNING id`,
    [companyId, userId]
  );
  const salesZoneId = zone.rows[0].id;
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, created_by
     ) VALUES ($1, $2, $3, 'Beverages · Portugal', $4)
     RETURNING id`,
    [companyId, divisionId, salesZoneId, userId]
  );
  const sourceId = source.rows[0].id;
  const sku = await pgPool.query(
    `INSERT INTO skus (
       company_id, division_id, sku_code, description, created_by
     ) VALUES ($1, $2, 'SKU-EXPLORE-1', 'Sparkling Water', $3)
     RETURNING id`,
    [companyId, divisionId, userId]
  );
  const skuId = sku.rows[0].id;
  const definitions = await pgPool.query(
    `INSERT INTO aggregatable_field_defs (
       company_id, field_name, field_type, created_by
     ) VALUES
       ($1, 'Brand', 'aggregatable', $2),
       ($1, 'Color', 'aggregatable', $2)
     RETURNING id, field_name`,
    [companyId, userId]
  );
  for (const definition of definitions.rows) {
    await pgPool.query(
      `INSERT INTO dataset_aggregatable_field_map (
         company_id, field_def_id, dataset_column, created_by
       ) VALUES ($1, $2, $3, $4)`,
      [
        companyId,
        definition.id,
        definition.field_name === 'Brand' ? 'Brand Name' : 'Product Color',
        userId
      ]
    );
  }
  const datasets = [];
  for (const version of [1, 2]) {
    const dataset = await pgPool.query(
      `INSERT INTO datasets (
         company_id, division_id, sales_zone_id, source_id, version_number,
         name, file_path, metadata, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        companyId,
        divisionId,
        salesZoneId,
        sourceId,
        version,
        `Beverages · Portugal · v${version}`,
        `explore-v${version}.csv`,
        {
          columns: ['Material Code', 'Description', 'Brand', 'Color', 'Date', 'Sales'],
          columnRoles: ['Material Code', 'Description', 'Brand', 'Color', 'Date', 'Sales']
        },
        userId
      ]
    );
    datasets.push(dataset.rows[0].id);
    await pgPool.query(
      `INSERT INTO time_series_data (
         company_id, dataset_id, sku_id, sku_code, date, value
       ) VALUES ($1, $2, $3, 'SKU-EXPLORE-1', $4, $5)`,
      [companyId, dataset.rows[0].id, skuId, `2026-0${version}-01`, version * 100]
    );
  }
  const definitionIds = Object.fromEntries(
    definitions.rows.map(row => [row.field_name, row.id])
  );
  await pgPool.query(
    `INSERT INTO sku_aggregatable_value_history (
       company_id, sku_id, field_def_id, value, source_dataset_id,
       change_type, changed_by, created_by
     ) VALUES
       ($1, $2, $3, 'Aurora', $4, 'created', $6, $6),
       ($1, $2, $5, 'Blue', $4, 'created', $6, $6),
       ($1, $2, $3, 'Northstar', $7, 'changed', $6, $6)`,
    [
      companyId,
      skuId,
      definitionIds.Brand,
      datasets[0],
      definitionIds.Color,
      userId,
      datasets[1]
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

  const loadVersion = async datasetId => {
    const response = await fetch(
      `${baseUrl}/load-processed-data?datasetId=${datasetId}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };

  const versionOne = await loadVersion(datasets[0]);
  const versionTwo = await loadVersion(datasets[1]);
  assert.deepEqual(
    versionOne.aggregatableFields.map(field => field.name),
    ['Brand', 'Color']
  );
  assert.equal(versionOne.data[0].Description, 'Sparkling Water');
  assert.equal(versionOne.data[0].Brand, 'Aurora');
  assert.equal(versionOne.data[0].Color, 'Blue');
  assert.equal(versionTwo.data[0].Brand, 'Northstar');
  assert.equal(versionTwo.data[0].Color, 'Blue');

  console.log('Explore aggregation fields and immutable dataset values passed.');
} finally {
  if (companyId) {
    await pgPool.query(`SET session_replication_role = 'replica'`);
    await pgPool.query('DELETE FROM companies WHERE id = $1', [companyId]);
    await pgPool.query(`SET session_replication_role = 'origin'`);
  }
  await pgPool.end();
}
