import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
const sku = `SELECTION-FIXTURE-${crypto.randomUUID()}`;
let testSessionToken = null;
let fixtureCompanyId = null;

try {
  const company = await pgPool.query(
    `INSERT INTO companies (name, setup_completed)
     VALUES ($1, TRUE)
     RETURNING id`,
    [`Model Selection ${crypto.randomUUID()}`]
  );
  fixtureCompanyId = company.rows[0].id;
  const user = await pgPool.query(
    `INSERT INTO users (
       company_id, username, email, password_hash, is_active, setup_completed
     ) VALUES ($1, $2, $3, 'test', TRUE, TRUE)
     RETURNING id`,
    [
      fixtureCompanyId,
      `model_selection_${fixtureCompanyId}`,
      `model-selection-${fixtureCompanyId}@example.com`,
    ]
  );
  const userId = user.rows[0].id;
  await pgPool.query(
    `INSERT INTO user_roles (user_id, company_id, role_type, is_active)
     VALUES ($1, $2, 'company_admin', TRUE)`,
    [userId, fixtureCompanyId]
  );
  const division = await pgPool.query(
    `INSERT INTO divisions (company_id, name, is_active, created_by)
     VALUES ($1, 'Selection Division', TRUE, $2)
     RETURNING id`,
    [fixtureCompanyId, userId]
  );
  const divisionId = division.rows[0].id;
  const zone = await pgPool.query(
    `INSERT INTO sales_zones (company_id, name, is_active, created_by)
     VALUES ($1, 'Selection Zone', TRUE, $2)
     RETURNING id`,
    [fixtureCompanyId, userId]
  );
  const salesZoneId = zone.rows[0].id;
  await pgPool.query(
    `INSERT INTO division_sales_zones (
       company_id, division_id, sales_zone_id, assigned_by
     ) VALUES ($1, $2, $3, $4)`,
    [fixtureCompanyId, divisionId, salesZoneId, userId]
  );
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, status, created_by
     ) VALUES ($1, $2, $3, 'Selection Source', 'active', $4)
     RETURNING id`,
    [fixtureCompanyId, divisionId, salesZoneId, userId]
  );
  const dataset = await pgPool.query(
    `INSERT INTO datasets (
       company_id, division_id, sales_zone_id, source_id, version_number,
       name, file_path, dataset_hash, source_type, metadata, status, created_by
     ) VALUES (
       $1, $2, $3, $4, 1, 'Selection Dataset', '/fixtures/selection.csv',
       $5, 'manual', '{}'::jsonb, 'active', $6
     )
     RETURNING id`,
    [
      fixtureCompanyId,
      divisionId,
      salesZoneId,
      source.rows[0].id,
      crypto.randomUUID().replaceAll('-', ''),
      userId,
    ]
  );
  const cycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, frequency, created_by
     ) VALUES ($1, $2, 'Source Selection Cycle', '2098-01-01', 'draft', 'monthly', $3)
     RETURNING id`,
    [fixtureCompanyId, divisionId, userId]
  );
  const cycleZone = await pgPool.query(
    `INSERT INTO forecast_cycle_zones (
       company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
       dataset_version_id, status
     ) VALUES ($1, $2, $3, $4, $5, 'draft')
     RETURNING id`,
    [
      fixtureCompanyId,
      cycle.rows[0].id,
      salesZoneId,
      source.rows[0].id,
      dataset.rows[0].id,
    ]
  );
  const scope = {
    company_id: fixtureCompanyId,
    user_id: userId,
    cycle_id: cycle.rows[0].id,
    division_id: divisionId,
    frequency: 'monthly',
    cycle_zone_id: cycleZone.rows[0].id,
    sales_zone_id: salesZoneId,
  };
  testSessionToken = jwt.sign(
    { userId: scope.user_id },
    process.env.JWT_SECRET || 'your-secret-key-change-in-production',
    { expiresIn: '10m' }
  );
  await pgPool.query(
    `INSERT INTO user_sessions (
       user_id, session_token, refresh_token, expires_at
     ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [scope.user_id, testSessionToken, crypto.randomBytes(32).toString('hex')]
  );
  const headers = {
    Authorization: `Bearer ${testSessionToken}`,
    'Content-Type': 'application/json'
  };
  const selectionUrl = `${baseUrl}/forecast/selections/${scope.cycle_zone_id}/${encodeURIComponent(sku)}`;

  const gridResponse = await fetch(selectionUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      selectedModelId: 'linear-trend',
      selectedMethod: 'grid',
      selectedParameters: { window: 6 },
      parameterSets: { grid: { window: 6 } },
      selectionSource: 'automatic'
    })
  });
  const gridBody = await gridResponse.json();
  assert.equal(gridResponse.status, 200, JSON.stringify(gridBody));

  const aiResponse = await fetch(selectionUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      selectedModelId: 'linear-trend',
      selectedMethod: 'ai',
      selectedParameters: { window: 8 },
      parameterSets: { ai: { window: 8 } },
      selectionSource: 'automatic'
    })
  });
  const aiBody = await aiResponse.json();
  assert.equal(aiResponse.status, 200, JSON.stringify(aiBody));
  assert.equal(aiBody.selection.selected_method, 'ai');

  const invalidManual = await fetch(selectionUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      selectedModelId: 'naive',
      selectedMethod: 'manual',
      selectedParameters: {}
    })
  });
  assert.equal(invalidManual.status, 400);

  const manualResponse = await fetch(selectionUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      selectedModelId: 'naive',
      selectedMethod: 'manual',
      selectedParameters: { fallback: 'last_observation' },
      parameterSets: { manual: { fallback: 'last_observation' } },
      overrideReason: 'Planner selected the stable baseline for launch review.'
    })
  });
  const manualBody = await manualResponse.json();
  assert.equal(manualResponse.status, 200, JSON.stringify(manualBody));
  const manualSelection = manualBody.selection;
  assert.equal(manualSelection.selected_method, 'manual');
  assert.deepEqual(manualSelection.parameter_sets.grid, { window: 6 });
  assert.deepEqual(
    manualSelection.parameter_sets.manual,
    { fallback: 'last_observation' }
  );
  assert.deepEqual(manualSelection.parameter_sets.ai, { window: 8 });
  assert.equal(manualSelection.selected_by, scope.user_id);
  assert.match(manualSelection.override_reason, /stable baseline/);

  const eventResult = await pgPool.query(
    `SELECT event_type, reason, changed_by
     FROM forecast_model_selection_events
     WHERE selection_id = $1
     ORDER BY id`,
    [manualSelection.id]
  );
  assert.deepEqual(eventResult.rows.map(row => row.event_type), ['selected', 'changed', 'changed']);
  assert.equal(eventResult.rows[2].changed_by, scope.user_id);
  assert.match(eventResult.rows[2].reason, /stable baseline/);

  const createCycleResponse = await fetch(`${baseUrl}/sop-cycles`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: `Selection inheritance ${crypto.randomUUID()}`,
      startDate: '2099-01-01',
      frequency: scope.frequency || 'monthly',
      divisionId: scope.division_id,
      inheritFromCycleId: scope.cycle_id
    })
  });
  const createdCycleBody = await createCycleResponse.json();
  assert.equal(createCycleResponse.status, 201, JSON.stringify(createdCycleBody));
  const createdCycle = createdCycleBody.cycle;
  const targetZone = createdCycle.zones.find(
    zone => Number(zone.sales_zone_id) === Number(scope.sales_zone_id)
  );
  assert(targetZone, 'Inherited cycle must contain the source sales zone.');

  const inheritedResult = await pgPool.query(
    `SELECT selection.*, event.event_type
     FROM forecast_model_selections selection
     JOIN forecast_model_selection_events event
       ON event.selection_id = selection.id
     WHERE selection.cycle_zone_id = $1 AND selection.sku_code = $2`,
    [targetZone.id, sku]
  );
  assert.equal(inheritedResult.rows.length, 1);
  assert.equal(inheritedResult.rows[0].selection_source, 'inherited');
  assert.equal(inheritedResult.rows[0].selected_model_id, 'naive');
  assert.equal(inheritedResult.rows[0].selected_method, 'manual');
  assert.deepEqual(inheritedResult.rows[0].parameter_sets.grid, { window: 6 });
  assert.deepEqual(inheritedResult.rows[0].parameter_sets.ai, { window: 8 });
  assert.equal(inheritedResult.rows[0].event_type, 'inherited');

  console.log('Persistent model-selection and inheritance checks passed.');
} finally {
  if (fixtureCompanyId) {
    const companyIds = [[fixtureCompanyId]];
    await pgPool.query('DELETE FROM forecast_model_selection_events WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM forecast_model_selections WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM sop_cycle_extensions WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM forecast_cycle_zones WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM datasets WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM dataset_sources WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM division_sales_zones WHERE company_id = ANY($1::int[])', companyIds);
    await pgPool.query('DELETE FROM sop_cycles WHERE company_id = ANY($1::int[])', companyIds);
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
