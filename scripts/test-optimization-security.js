import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
let fixtureJobId = null;
let attackerSessionToken = null;

try {
  const targetSessions = await pgPool.query(
    `SELECT DISTINCT ON (u.company_id)
       u.company_id, u.id AS user_id, session.session_token, job.id AS template_job_id
     FROM user_sessions session
     JOIN users u ON u.id = session.user_id
     JOIN optimization_jobs job
       ON job.company_id = u.company_id
      AND job.sop_cycle_id IS NOT NULL
     WHERE session.is_active = TRUE
       AND session.expires_at > NOW()
       AND u.company_id IS NOT NULL
     ORDER BY u.company_id, session.created_at DESC, job.id DESC`
  );
  assert(targetSessions.rows.length >= 1, 'Security test requires a company with an optimization fixture.');
  const targetSession = targetSessions.rows[0];
  const attackerResult = await pgPool.query(
    `SELECT u.company_id, u.id AS user_id, session.session_token
     FROM user_sessions session
     JOIN users u ON u.id = session.user_id
     WHERE session.is_active = TRUE
       AND session.expires_at > NOW()
       AND u.company_id IS NOT NULL
       AND u.company_id <> $1
     ORDER BY session.created_at DESC
     LIMIT 1`,
    [targetSession.company_id]
  );
  assert.equal(attackerResult.rows.length, 1, 'Security test requires an active session in another company.');
  const attacker = attackerResult.rows[0];
  attackerSessionToken = jwt.sign(
    { userId: attacker.user_id },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '10m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (
       user_id, session_token, refresh_token, expires_at
     ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [attacker.user_id, attackerSessionToken, crypto.randomBytes(32).toString('hex')]
  );

  const targetTemplate = await pgPool.query(
    'SELECT * FROM optimization_jobs WHERE id = $1 AND company_id = $2',
    [targetSession.template_job_id, targetSession.company_id]
  );
  assert.equal(targetTemplate.rows.length, 1, 'Target company requires an optimization fixture.');
  const template = targetTemplate.rows[0];
  const optimizationId = crypto.randomUUID();
  const optimizationHash = crypto.randomUUID().replaceAll('-', '');
  const inserted = await pgPool.query(
    `INSERT INTO optimization_jobs (
       company_id, cluster_id, user_id, sku_id, sku_code, dataset_id,
       sop_cycle_id, sales_zone_id, cycle_zone_id, method, payload, reason,
       batch_id, status, progress, priority, optimization_id, optimization_hash
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'tenant_security_fixture',
       $12, 'pending', 0, $13, $14, $15
     )
     RETURNING id`,
    [
      template.company_id,
      template.cluster_id,
      targetSession.user_id,
      template.sku_id,
      template.sku_code,
      template.dataset_id,
      template.sop_cycle_id,
      template.sales_zone_id,
      template.cycle_zone_id,
      template.method,
      template.payload || {},
      optimizationId,
      template.priority || 1,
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
    [targetSession.company_id, fixtureJobId, resultHash]
  );

  const authHeaders = {
    Authorization: `Bearer ${attackerSessionToken}`,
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
  assert.equal(unchanged.rows[0].status, 'pending');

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
        companyId: targetSession.company_id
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
  if (attackerSessionToken) {
    await pgPool.query(
      'DELETE FROM user_sessions WHERE session_token = $1',
      [attackerSessionToken]
    );
  }
  await pgPool.end();
}
