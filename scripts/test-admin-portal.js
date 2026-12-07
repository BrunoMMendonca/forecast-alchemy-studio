import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';
import { sanitizeAuditValue } from '../src/backend/adminAudit.js';

const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
const jwtSecret = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const suffix = crypto.randomUUID();
const createdCompanyIds = [];
const createdUserIds = [];

async function createCompany(name) {
  const result = await pgPool.query(
    `INSERT INTO companies (name, setup_completed, setup_wizard_accessible)
     VALUES ($1, TRUE, TRUE) RETURNING id`,
    [`Admin Portal ${name} ${suffix}`]
  );
  createdCompanyIds.push(result.rows[0].id);
  return result.rows[0].id;
}

async function createUser(
  companyId,
  label,
  isSuperAdmin = false,
  role = 'viewer',
  scope = {}
) {
  const result = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, is_super_admin
     ) VALUES ($1, $2, $3, 'test-only', TRUE, $4) RETURNING id`,
    [companyId, `${label}_${suffix}`, `${label}-${suffix}@example.test`, isSuperAdmin]
  );
  const userId = result.rows[0].id;
  createdUserIds.push(userId);
  await pgPool.query(
    `INSERT INTO user_roles (
       user_id, company_id, role_type, division_id, sales_zone_id,
       is_active, created_by
     ) VALUES ($1, $2, $3, $4, $5, TRUE, $1)`,
    [userId, companyId, role, scope.divisionId || null, scope.salesZoneId || null]
  );
  const token = jwt.sign({ userId }, jwtSecret, { expiresIn: '30m' });
  await pgPool.query(
    `INSERT INTO user_sessions (user_id, session_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
    [userId, token, crypto.randomBytes(32).toString('hex')]
  );
  return { userId, token };
}

const request = async (path, token, options = {}) => {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${baseUrl}${path}`, { ...options, headers });
};

const body = async response => response.json().catch(() => ({}));

async function removeFixtures() {
  if (createdCompanyIds.length === 0) return;
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL session_replication_role = 'replica'`);
    if (createdUserIds.length > 0) {
      const userScopedTables = await client.query(
        `SELECT column_info.table_name
         FROM information_schema.columns column_info
         JOIN information_schema.tables table_info
           ON table_info.table_schema = column_info.table_schema
          AND table_info.table_name = column_info.table_name
          AND table_info.table_type = 'BASE TABLE'
         WHERE column_info.table_schema = 'public'
           AND column_info.column_name = 'user_id'
           AND column_info.table_name NOT IN (
             SELECT table_name FROM information_schema.columns
             WHERE table_schema = 'public' AND column_name = 'company_id'
           )`
      );
      for (const { table_name: tableName } of userScopedTables.rows) {
        await client.query(
          `DELETE FROM "${tableName}" WHERE user_id = ANY($1::int[])`,
          [createdUserIds]
        );
      }
    }
    const companyScopedTables = await client.query(
      `SELECT DISTINCT column_info.table_name
       FROM information_schema.columns column_info
       JOIN information_schema.tables table_info
         ON table_info.table_schema = column_info.table_schema
        AND table_info.table_name = column_info.table_name
        AND table_info.table_type = 'BASE TABLE'
       WHERE column_info.table_schema = 'public'
         AND column_info.column_name = 'company_id'
         AND column_info.table_name <> 'companies'`
    );
    for (const { table_name: tableName } of companyScopedTables.rows) {
      await client.query(
        `DELETE FROM "${tableName}" WHERE company_id = ANY($1::int[])`,
        [createdCompanyIds]
      );
    }
    await client.query('DELETE FROM companies WHERE id = ANY($1::int[])', [createdCompanyIds]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function createForecastFixture(companyId, userId, label = 'primary') {
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, $2, TRUE, $3) RETURNING id`,
    [companyId, `Portfolio ${label} ${suffix}`, userId]
  );
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, $2, TRUE, $3) RETURNING id`,
    [companyId, `Zone ${label} ${suffix}`, userId]
  );
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, is_active, assigned_by
     ) VALUES ($1, $2, $3, TRUE, $4)`,
    [companyId, division.rows[0].id, zone.rows[0].id, userId]
  );
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, created_by
     ) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [companyId, division.rows[0].id, zone.rows[0].id, `Source ${label} ${suffix}`, userId]
  );
  const dataset = await pgPool.query(
    `INSERT INTO datasets (
       company_id, division_id, sales_zone_id, source_id, version_number,
       name, file_path, status, created_by, approved_at, approved_by
     ) VALUES ($1, $2, $3, $4, 1, $5, $6, 'active', $7,
               CURRENT_TIMESTAMP, $7) RETURNING id`,
    [companyId, division.rows[0].id, zone.rows[0].id, source.rows[0].id, `Dataset ${label} ${suffix}`, `test/${label}-${suffix}.csv`, userId]
  );
  const finalizedCycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, is_completed,
       created_by, completed_at
     ) VALUES ($1, $2, $3, CURRENT_DATE, 'completed', TRUE, $4, CURRENT_TIMESTAMP)
     RETURNING id`,
    [companyId, division.rows[0].id, `Finalized ${label} ${suffix}`, userId]
  );
  const finalizedZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
       dataset_version_id, status, finalized_version, finalized_at, finalized_by
     ) VALUES ($1, $2, $3, $4, $5, 'finalized', 1, CURRENT_TIMESTAMP, $6)
     RETURNING id`,
    [companyId, finalizedCycle.rows[0].id, zone.rows[0].id, source.rows[0].id, dataset.rows[0].id, userId]
  );
  await pgPool.query(
    `INSERT INTO forecast_zone_finalizations (
       company_id, sop_cycle_id, cycle_zone_id, sales_zone_id,
       dataset_version_id, version, final_forecasts, finalized_by
     ) VALUES ($1, $2, $3, $4, $5, 1, '[]'::jsonb, $6)`,
    [companyId, finalizedCycle.rows[0].id, finalizedZone.rows[0].id, zone.rows[0].id, dataset.rows[0].id, userId]
  );
  const protectedJob = await pgPool.query(
    `INSERT INTO optimization_jobs (
       company_id, user_id, sku_code, dataset_id, sop_cycle_id,
       sales_zone_id, cycle_zone_id, method, status, progress, error
     ) VALUES ($1, $2, $7, $3, $4, $5, $6,
               'naive', 'failed', 100, 'test failure') RETURNING id`,
    [
      companyId, userId, dataset.rows[0].id, finalizedCycle.rows[0].id,
      zone.rows[0].id, finalizedZone.rows[0].id, `${label.toUpperCase()}-FINAL-SKU`,
    ]
  );
  const activeCycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, is_completed, created_by
     ) VALUES ($1, $2, $3, CURRENT_DATE, 'active', FALSE, $4) RETURNING id`,
    [companyId, division.rows[0].id, `Active ${label} ${suffix}`, userId]
  );
  const activeZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
       dataset_version_id, status
     ) VALUES ($1, $2, $3, $4, $5, 'optimizing') RETURNING id`,
    [companyId, activeCycle.rows[0].id, zone.rows[0].id, source.rows[0].id, dataset.rows[0].id]
  );
  const activeJob = await pgPool.query(
    `INSERT INTO optimization_jobs (
       company_id, user_id, sku_code, dataset_id, sop_cycle_id,
       sales_zone_id, cycle_zone_id, method, status, progress, started_at
     ) VALUES ($1, $2, $7, $3, $4, $5, $6,
               'naive', 'running', 20, CURRENT_TIMESTAMP) RETURNING id`,
    [
      companyId, userId, dataset.rows[0].id, activeCycle.rows[0].id,
      zone.rows[0].id, activeZone.rows[0].id, `${label.toUpperCase()}-ACTIVE-SKU`,
    ]
  );
  return {
    divisionId: division.rows[0].id,
    salesZoneId: zone.rows[0].id,
    datasetId: dataset.rows[0].id,
    protectedJobId: protectedJob.rows[0].id,
    activeJobId: activeJob.rows[0].id,
    activeCycleId: activeCycle.rows[0].id,
    finalizedZoneId: finalizedZone.rows[0].id,
  };
}

try {
  const platformCompanyId = await createCompany('Platform');
  const targetCompanyId = await createCompany('Target');
  const foreignCompanyId = await createCompany('Foreign');
  const admin = await createUser(platformCompanyId, 'platform-admin', true, 'company_admin');
  const otherAdmin = await createUser(platformCompanyId, 'other-platform-admin', true, 'company_admin');
  const customer = await createUser(targetCompanyId, 'customer', false, 'company_admin');
  const targetViewer = await createUser(targetCompanyId, 'target-viewer', false, 'viewer');
  const targetAnalyst = await createUser(targetCompanyId, 'target-analyst', false, 'analyst');
  const foreign = await createUser(foreignCompanyId, 'foreign', false, 'company_admin');
  const forecast = await createForecastFixture(targetCompanyId, customer.userId);
  const secondaryForecast = await createForecastFixture(targetCompanyId, customer.userId, 'secondary');
  const scopedViewer = await createUser(
    targetCompanyId,
    'scoped-viewer',
    false,
    'viewer',
    { divisionId: forecast.divisionId }
  );
  const foreignDivision = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, $2, TRUE, $3) RETURNING id`,
    [foreignCompanyId, `Foreign division ${suffix}`, foreign.userId]
  );

  let response = await request('/admin/overview', null);
  assert.equal(response.status, 401, 'Admin APIs must require authentication.');
  response = await request('/admin/overview', customer.token);
  assert.equal(response.status, 403, 'Customer admins must not access the platform portal API.');
  const deniedAdminEndpoints = [
    ['GET', '/admin/companies'],
    ['GET', `/admin/companies/${targetCompanyId}`],
    ['GET', `/admin/companies/${targetCompanyId}/organization`],
    ['GET', `/admin/companies/${targetCompanyId}/data-health`],
    ['GET', `/admin/companies/${targetCompanyId}/cycles`],
    ['GET', `/admin/companies/${targetCompanyId}/users`],
    ['GET', `/admin/users/${targetViewer.userId}/sessions`],
    ['POST', `/admin/companies/${targetCompanyId}/suspend`],
    ['POST', `/admin/companies/${targetCompanyId}/restore`],
    ['POST', `/admin/companies/${targetCompanyId}/invitations`],
    ['POST', '/admin/invitations/1/cancel'],
    ['POST', `/admin/users/${targetViewer.userId}/deactivate`],
    ['POST', `/admin/users/${targetViewer.userId}/reactivate`],
    ['POST', `/admin/users/${targetViewer.userId}/unlock`],
    ['POST', `/admin/users/${targetViewer.userId}/revoke-sessions`],
    ['PUT', `/admin/users/${targetViewer.userId}/roles`],
    ['POST', '/admin/support-sessions'],
    ['POST', '/admin/support-sessions/00000000-0000-4000-8000-000000000000/elevate'],
    ['DELETE', '/admin/support-sessions/00000000-0000-4000-8000-000000000000'],
    ['GET', '/admin/jobs'],
    ['POST', `/admin/jobs/${forecast.protectedJobId}/retry`],
    ['POST', `/admin/jobs/${forecast.protectedJobId}/cancel`],
    ['POST', `/admin/jobs/${forecast.protectedJobId}/dismiss`],
    ['GET', '/admin/workers'],
    ['GET', '/admin/audit'],
    ['GET', '/admin/audit/export'],
  ];
  for (const [method, endpoint] of deniedAdminEndpoints) {
    response = await request(endpoint, customer.token, {
      method,
      ...(!['GET', 'HEAD'].includes(method)
        ? { body: JSON.stringify({ reason: 'Unauthorized admin endpoint contract test.' }) }
        : {}),
    });
    assert.equal(response.status, 403, `${method} ${endpoint} must reject non-super-admins.`);
  }
  response = await request('/admin/overview', admin.token);
  assert.equal(response.status, 200);
  assert.equal((await body(response)).system.database, 'connected');

  response = await request(`/admin/companies/${targetCompanyId}`, admin.token);
  assert.equal(response.status, 200);
  const companyDetail = await body(response);
  assert(Array.isArray(companyDetail.recentJobs));
  assert(Array.isArray(companyDetail.recentActivity));
  response = await request(`/admin/companies/${targetCompanyId}/data-health`, admin.token);
  assert.equal(response.status, 200);
  const dataHealth = await body(response);
  assert.equal(dataHealth.sources[0].versions.length, 1);
  response = await request(`/admin/companies/${targetCompanyId}/cycles`, admin.token);
  assert.equal(response.status, 200);
  const cycleHealth = await body(response);
  assert(cycleHealth.cycles.some(cycle => cycle.zones.length > 0));

  response = await request('/divisions', targetViewer.token);
  assert.equal(response.status, 200, 'Viewers may read tenant configuration.');
  response = await request('/detect-existing-data', scopedViewer.token);
  assert.equal(response.status, 200);
  const scopedDatasets = (await body(response)).datasets;
  assert.deepEqual(
    scopedDatasets.map(dataset => Number(dataset.id)),
    [forecast.datasetId],
    'Scoped collection reads must exclude other divisions.'
  );
  response = await request(`/load-cleaning-metadata?datasetId=${forecast.datasetId}`, scopedViewer.token);
  assert.equal(response.status, 200, 'Scoped viewers may read resources in their division.');
  response = await request(
    `/load-cleaning-metadata?datasetId=${secondaryForecast.datasetId}`,
    scopedViewer.token
  );
  assert.equal(response.status, 403, 'Scoped viewers must not read resources in another division.');
  assert.equal((await body(response)).code, 'ROLE_SCOPE_DENIED');
  response = await request('/sop-cycles', scopedViewer.token);
  assert.equal(response.status, 200);
  const scopedCycles = (await body(response)).cycles;
  assert(scopedCycles.length > 0);
  assert(
    scopedCycles.every(cycle => Number(cycle.division_id) === forecast.divisionId),
    'Cycle collections must be filtered by role scope.'
  );
  response = await request('/jobs', targetViewer.token, {
    method: 'POST', body: JSON.stringify({}),
  });
  assert.equal(response.status, 403, 'Viewers must remain read-only.');
  response = await request('/sales-zones', targetAnalyst.token, {
    method: 'POST', body: JSON.stringify({ name: `Analyst zone ${suffix}` }),
  });
  assert.equal(response.status, 403, 'Analysts cannot administer organization structure.');
  response = await request(
    `/sop-cycles/${forecast.activeCycleId}/zones/${forecast.salesZoneId}/finalize`,
    targetAnalyst.token,
    { method: 'POST', body: JSON.stringify({}) }
  );
  assert.equal(response.status, 403, 'Analysts cannot finalize forecasts.');

  response = await request(`/admin/users/${targetViewer.userId}/sessions`, admin.token);
  assert.equal(response.status, 200);
  const sessionListing = await body(response);
  assert.equal(sessionListing.sessions.length, 1);
  assert(!Object.hasOwn(sessionListing.sessions[0], 'session_token'));
  assert(!Object.hasOwn(sessionListing.sessions[0], 'refresh_token'));

  response = await request(`/admin/companies/${targetCompanyId}/invitations`, admin.token, {
    method: 'POST',
    body: JSON.stringify({
      email: `invite-${suffix}@example.test`,
      username: `invite_${suffix}`,
      roles: [{ roleType: 'viewer' }],
      reason: 'Invite a read-only customer user for the admin API contract test.',
    }),
  });
  assert.equal(response.status, 201);
  const invitation = (await body(response)).invitation;
  response = await request(`/admin/invitations/${invitation.id}/cancel`, admin.token, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Cancel the test invitation after verifying its acceptance link.' }),
  });
  assert.equal(response.status, 200);
  assert.equal((await body(response)).invitation.status, 'cancelled');

  response = await request(`/admin/companies/${targetCompanyId}/invitations`, admin.token, {
    method: 'POST',
    body: JSON.stringify({
      email: `accept-${suffix}@example.test`,
      username: `accept_${suffix}`,
      roles: [{ roleType: 'viewer' }],
      reason: 'Verify one-time invitation acceptance for a customer viewer.',
    }),
  });
  assert.equal(response.status, 201);
  const acceptancePath = (await body(response)).acceptancePath;
  const invitationToken = acceptancePath.split('/').at(-1);
  response = await request('/auth/invite/accept', null, {
    method: 'POST',
    body: JSON.stringify({ invitationToken, newPassword: 'AdminPortalTest!42' }),
  });
  assert.equal(response.status, 200);
  response = await request('/auth/invite/accept', null, {
    method: 'POST',
    body: JSON.stringify({ invitationToken, newPassword: 'AdminPortalTest!42' }),
  });
  assert.equal(response.status, 400, 'Invitation acceptance links must be one-time use.');

  response = await request(`/admin/users/${targetViewer.userId}/deactivate`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Verify reversible customer access deactivation.' }),
  });
  assert.equal(response.status, 200);
  assert.equal((await body(response)).user.is_active, false);
  response = await request(`/admin/users/${targetViewer.userId}/reactivate`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Restore the customer viewer after the access test.' }),
  });
  assert.equal(response.status, 200);
  assert.equal((await body(response)).user.is_active, true);

  response = await request('/admin/support-sessions', admin.token, {
    method: 'POST',
    body: JSON.stringify({ companyId: targetCompanyId, reason: 'Investigate customer setup and access state.' }),
  });
  assert.equal(response.status, 201);
  const support = (await body(response)).supportSession;
  assert.equal(support.accessLevel, 'read');

  response = await request('/auth/context', admin.token, {
    headers: { 'X-Support-Session': support.id },
  });
  assert.equal(response.status, 200);
  const context = await body(response);
  assert.equal(context.effectiveCompany.id, targetCompanyId);
  assert.equal(context.supportSession.accessLevel, 'read');

  response = await request('/auth/context', otherAdmin.token, {
    headers: { 'X-Support-Session': support.id },
  });
  assert.equal(response.status, 403, 'Support sessions must be bound to their creating admin.');

  response = await request('/sales-zones', admin.token, {
    method: 'POST',
    headers: { 'X-Support-Session': support.id },
    body: JSON.stringify({ name: `Blocked write ${suffix}` }),
  });
  assert.equal(response.status, 403);
  assert.equal((await body(response)).code, 'SUPPORT_WRITE_ELEVATION_REQUIRED');

  response = await request(`/admin/support-sessions/${support.id}/elevate`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Correct the customer sales-zone configuration.' }),
  });
  assert.equal(response.status, 200);

  response = await request('/sales-zones', admin.token, {
    method: 'POST',
    headers: { 'X-Support-Session': support.id },
    body: JSON.stringify({ name: `Support zone ${suffix}`, divisionIds: [foreignDivision.rows[0].id] }),
  });
  assert.equal(response.status, 201);
  const createdZone = (await body(response)).salesZone;
  assert.equal(createdZone.company_id, targetCompanyId);
  const crossAssignment = await pgPool.query(
    'SELECT 1 FROM division_sales_zones WHERE sales_zone_id = $1 AND division_id = $2',
    [createdZone.id, foreignDivision.rows[0].id]
  );
  assert.equal(crossAssignment.rowCount, 0, 'Cross-company division IDs must be ignored or rejected.');

  response = await request(`/admin/users/${customer.userId}/roles`, admin.token, {
    method: 'PUT',
    body: JSON.stringify({
      reason: 'Attempt a forged cross-company role assignment.',
      token: 'test-secret-value',
      roles: [{ roleType: 'division_admin', divisionId: foreignDivision.rows[0].id }],
    }),
  });
  assert.equal(response.status, 400, 'Cross-company role scopes must be rejected.');

  response = await request(`/admin/jobs/${forecast.protectedJobId}/retry`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Verify finalized cycle history remains protected.' }),
  });
  assert.equal(response.status, 409, 'Finalized completed-cycle jobs must be immutable.');

  response = await request(`/admin/support-sessions/${support.id}`, admin.token, {
    method: 'DELETE', body: JSON.stringify({ reason: 'Support investigation has been completed.' }),
  });
  assert.equal(response.status, 200);
  response = await request('/auth/context', admin.token, { headers: { 'X-Support-Session': support.id } });
  assert.equal(response.status, 403);

  response = await request('/admin/support-sessions', admin.token, {
    method: 'POST',
    body: JSON.stringify({ companyId: targetCompanyId, reason: 'Exercise automatic support-session expiry handling.' }),
  });
  assert.equal(response.status, 201);
  const expiringSupport = (await body(response)).supportSession;
  await pgPool.query(
    `UPDATE admin_support_sessions
     SET started_at = CURRENT_TIMESTAMP - INTERVAL '2 minutes',
         expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
     WHERE id = $1`,
    [expiringSupport.id]
  );
  response = await request('/auth/context', admin.token, {
    headers: { 'X-Support-Session': expiringSupport.id },
  });
  assert.equal(response.status, 403);
  assert.equal((await body(response)).code, 'SUPPORT_SESSION_EXPIRED');

  response = await request(`/admin/companies/${targetCompanyId}/suspend`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Security test suspension for the customer tenant.' }),
  });
  assert.equal(response.status, 200);
  const suspension = await body(response);
  assert(suspension.sessionsRevoked >= 1);
  assert(suspension.jobsCancelled >= 1);
  const suspendedState = await pgPool.query(
    `SELECT company.is_active, job.status,
            (SELECT COUNT(*) FROM forecast_zone_finalizations WHERE cycle_zone_id = $3)::integer AS finalizations
     FROM companies company, optimization_jobs job
     WHERE company.id = $1 AND job.id = $2`,
    [targetCompanyId, forecast.activeJobId, forecast.finalizedZoneId]
  );
  assert.equal(suspendedState.rows[0].is_active, false);
  assert.equal(suspendedState.rows[0].status, 'cancelled');
  assert.equal(suspendedState.rows[0].finalizations, 1);
  response = await request('/auth/me', customer.token);
  assert.equal(response.status, 401, 'Suspension must revoke existing customer sessions.');

  response = await request('/admin/support-sessions', admin.token, {
    method: 'POST',
    body: JSON.stringify({ companyId: targetCompanyId, reason: 'Inspect a suspended company in read-only support mode.' }),
  });
  assert.equal(response.status, 201);
  const suspendedSupport = (await body(response)).supportSession;
  response = await request(`/admin/support-sessions/${suspendedSupport.id}/elevate`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Attempt write elevation while the customer is suspended.' }),
  });
  assert.equal(response.status, 409);
  response = await request(`/admin/support-sessions/${suspendedSupport.id}`, admin.token, {
    method: 'DELETE', body: JSON.stringify({ reason: 'Close the suspended-company inspection session.' }),
  });
  assert.equal(response.status, 200);

  response = await request(`/admin/companies/${targetCompanyId}/restore`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Security test completed; restore customer access.' }),
  });
  assert.equal(response.status, 200);
  const restoredJob = await pgPool.query('SELECT status FROM optimization_jobs WHERE id = $1', [forecast.activeJobId]);
  assert.equal(restoredJob.rows[0].status, 'cancelled', 'Restoration must not retry cancelled jobs automatically.');

  response = await request(`/admin/jobs/${forecast.activeJobId}/retry`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Retry eligible cancelled work after explicit operator review.' }),
  });
  assert.equal(response.status, 200);
  assert.equal((await body(response)).job.status, 'pending');
  response = await request(`/admin/jobs/${forecast.activeJobId}/cancel`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Cancel the retried test work cooperatively.' }),
  });
  assert.equal(response.status, 200);
  response = await request(`/admin/jobs/${forecast.activeJobId}/dismiss`, admin.token, {
    method: 'POST', body: JSON.stringify({ reason: 'Dismiss the terminal test queue entry from routine views.' }),
  });
  assert.equal(response.status, 200);
  response = await request(`/admin/jobs?companyId=${targetCompanyId}&search=PRIMARY-ACTIVE-SKU`, admin.token);
  assert.equal(response.status, 200);
  assert.equal((await body(response)).items.length, 0, 'Dismissed jobs must leave the default queue view.');

  await new Promise(resolve => setTimeout(resolve, 100));
  const audit = await pgPool.query(
    `SELECT id, action, outcome, reason, before_values, after_values, details
     FROM admin_audit_events WHERE actor_user_id = $1 ORDER BY id`,
    [admin.userId]
  );
  for (const action of [
    'support.session.started', 'support.write.denied', 'support.session.elevated',
    'support.post', 'support.session.ended', 'company.suspended', 'company.restored',
    'invitation.created', 'invitation.cancelled', 'user.deactivate', 'user.reactivate',
    'admin.request.failed',
  ]) {
    assert(audit.rows.some(event => event.action === action), `Missing admin audit event: ${action}`);
  }
  const sanitized = sanitizeAuditValue({ password: 'secret', csvData: 'large', token: 'token', ordinary: 'kept' });
  assert.deepEqual(sanitized, { password: '[redacted]', csvData: '[redacted]', token: '[redacted]', ordinary: 'kept' });
  assert(!JSON.stringify(audit.rows).includes('test-secret-value'), 'Audit records must redact sensitive request fields.');
  const deniedAudit = await pgPool.query(
    `SELECT 1 FROM admin_audit_events
     WHERE actor_user_id = $1 AND action = 'admin.request.denied' AND outcome = 'denied'`,
    [customer.userId]
  );
  assert(deniedAudit.rowCount > 0, 'Denied platform API attempts must be audited.');
  await assert.rejects(
    pgPool.query('UPDATE admin_audit_events SET reason = reason WHERE id = $1', [audit.rows[0].id]),
    /append-only/,
    'Admin audit events must be immutable at the database layer.'
  );

  console.log('Platform admin API, support access, suspension, tenant isolation, and audit checks passed.');
} finally {
  await removeFixtures();
  await pgPool.end();
}
