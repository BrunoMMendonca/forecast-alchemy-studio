import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
let fixtureJobId = null;
let fixtureCycleZoneId = null;
let fixtureDatasetId = null;
const fixtureCompanyIds = [];

try {
  const createTenant = async label => {
    const company = await pgPool.query(
      `INSERT INTO companies (name, setup_completed)
       VALUES ($1, TRUE)
       RETURNING id`,
      [`Optimization Security ${label} ${crypto.randomUUID()}`]
    );
    const companyId = company.rows[0].id;
    fixtureCompanyIds.push(companyId);
    const user = await pgPool.query(
      `INSERT INTO users (
         company_id, username, email, password_hash, is_active, setup_completed
       ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
       RETURNING id`,
      [
        companyId,
        `optimization_security_${label}_${companyId}`,
        `optimization-security-${label}-${companyId}@example.com`,
      ]
    );
    const userId = user.rows[0].id;
    await pgPool.query(
      `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
       VALUES ($1, $2, 'company_admin', TRUE)`,
      [userId, companyId]
    );
    const sessionToken = jwt.sign(
      { userId },
      process.env.JWT_SECRET || 'your-secret-key-change-in-production',
      { expiresIn: '10m' }
    );
    await pgPool.query(
      `INSERT INTO user_sessions (
         user_id, session_token, refresh_token, expires_at
       ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
      [userId, sessionToken, crypto.randomBytes(32).toString('hex')]
    );
    return { company_id: companyId, user_id: userId, session_token: sessionToken };
  };

  const target = await createTenant('target');
  const attacker = await createTenant('attacker');
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Security Division', TRUE, $2)
     RETURNING id`,
    [target.company_id, target.user_id]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Security Zone', TRUE, $2)
     RETURNING id`,
    [target.company_id, target.user_id]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, assigned_by
     ) VALUES ($1, $2, $3, $4)`,
    [target.company_id, division.rows[0].id, zone.rows[0].id, target.user_id]
  );
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, status, created_by
     ) VALUES ($1, $2, $3, 'Security Source', 'active', $4)
     RETURNING id`,
    [target.company_id, division.rows[0].id, zone.rows[0].id, target.user_id]
  );
  const dataset = await pgPool.query(
    `INSERT INTO datasets (
       company_id, division_id, sales_zone_id, source_id, version_number,
       name, file_path, dataset_hash, source_type, metadata, status, created_by
     ) VALUES (
       $1, $2, $3, $4, 1,
       'Security Dataset', '/fixtures/security.csv', $5, 'manual', '{}'::jsonb,
       'active', $6
     )
     RETURNING id`,
    [
      target.company_id,
      division.rows[0].id,
      zone.rows[0].id,
      source.rows[0].id,
      crypto.randomUUID().replaceAll('-', ''),
      target.user_id,
    ]
  );
  fixtureDatasetId = dataset.rows[0].id;
  const cycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, frequency, created_by
     ) VALUES ($1, $2, 'Security Cycle', CURRENT_DATE, 'draft', 'monthly', $3)
     RETURNING id`,
    [target.company_id, division.rows[0].id, target.user_id]
  );
  const cycleZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
       dataset_version_id, status
     ) VALUES ($1, $2, $3, $4, $5, 'draft')
     RETURNING id`,
    [
      target.company_id,
      cycle.rows[0].id,
      zone.rows[0].id,
      source.rows[0].id,
      fixtureDatasetId,
    ]
  );
  fixtureCycleZoneId = cycleZone.rows[0].id;
  const sku = await pgPool.query(
    `INSERT INTO skus (company_id, division_id, sku_code, created_by)
     VALUES ($1, $2, 'SKU-SECURITY', $3)
     RETURNING id`,
    [target.company_id, division.rows[0].id, target.user_id]
  );
  const optimizationId = crypto.randomUUID();
  const optimizationHash = crypto.randomUUID().replaceAll('-', '');
  const inserted = await pgPool.query(
    `INSERT INTO optimization_jobs (
       company_id, user_id, sku_id, sku_code, dataset_id,
       sop_cycle_id, sales_zone_id, cycle_zone_id, method, payload, reason,
       batch_id, status, progress, priority, optimization_id, optimization_hash,
       completed_at
     ) VALUES (
       $1, $2, $3, 'SKU-SECURITY', $4, $5, $6, $7, 'grid', '{}'::jsonb,
       'tenant_security_fixture', $8, 'completed', 100, 1, $9, $10, NOW()
     )
     RETURNING id`,
    [
      target.company_id,
      target.user_id,
      sku.rows[0].id,
      fixtureDatasetId,
      cycle.rows[0].id,
      zone.rows[0].id,
      fixtureCycleZoneId,
      optimizationId,
      optimizationId,
      optimizationHash
    ]
  );
  fixtureJobId = inserted.rows[0].id;
  const resultHash = crypto.randomUUID().replaceAll('-', '');
  await pgPool.query(
    `INSERT INTO optimization_results (
       company_id, job_id, hash, model_id, method, parameters, scores, forecasts
     ) VALUES ($1, $2, $3, 'naive', 'grid', '[]', '[]', '[]')`,
    [target.company_id, fixtureJobId, resultHash]
  );

  const authHeaders = {
    Authorization: `Bearer ${attacker.session_token}`,
    'Content-Type': 'application/json'
  };
  const cancelResponse = await fetch(
    `${baseUrl}/optimizations/${optimizationId}/cancel`,
    { method: 'POST', headers: authHeaders }
  );
  assert.equal(cancelResponse.status, 404);
  const unchanged = await pgPool.query(
    'SELECT status FROM optimization_jobs WHERE id = $1',
    [fixtureJobId]
  );
  assert.equal(unchanged.rows[0].status, 'completed');

  const resultResponse = await fetch(
    `${baseUrl}/optimizations/results/${resultHash}`,
    { headers: authHeaders }
  );
  assert.equal(resultResponse.status, 404);

  const directStoreResponse = await fetch(
    `${baseUrl}/optimizations/results/store`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        hash: crypto.randomUUID().replaceAll('-', ''),
        modelId: 'naive',
        method: 'grid',
        scores: [],
        forecasts: [],
        companyId: target.company_id
      })
    }
  );
  assert.equal(directStoreResponse.status, 410);

  console.log('Optimization tenant-isolation HTTP checks passed.');
} finally {
  if (fixtureJobId) {
    await pgPool.query('DELETE FROM optimization_results WHERE job_id = $1', [fixtureJobId]);
    await pgPool.query('DELETE FROM optimization_jobs WHERE id = $1', [fixtureJobId]);
  }
  if (fixtureCycleZoneId) {
    await pgPool.query(
      'DELETE FROM forecast_cycle_zones WHERE id = $1',
      [fixtureCycleZoneId]
    );
  }
  if (fixtureDatasetId) {
    await pgPool.query('DELETE FROM datasets WHERE id = $1', [fixtureDatasetId]);
  }
  if (fixtureCompanyIds.length > 0) {
    const companyIds = [fixtureCompanyIds];
    await pgPool.query('DELETE FROM dataset_sources WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM division_sales_zones WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM sop_cycles WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM skus WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM audit_logs WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query(
      `DELETE FROM user_sessions
       WHERE user_id IN (SELECT id FROM users WHERE company_id = ANY($1::int[]))`,
      companyIds
    );
    await pgPool.query('DELETE FROM user_roles WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM users WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM sales_zones WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM divisions WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM companies WHERE id = ANY($1::int[])', companyIds);
  }
  await pgPool.end();
}
