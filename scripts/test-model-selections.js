import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
const sku = `SELECTION-FIXTURE-${crypto.randomUUID()}`;
let sourceCycleZoneId = null;
let targetCycleId = null;
let testSessionToken = null;

try {
  const fixture = await pgPool.query(
    `SELECT
       session.session_token,
       users.company_id,
       users.id AS user_id,
       cycle.id AS cycle_id,
       cycle.division_id,
       cycle.frequency,
       zone.id AS cycle_zone_id,
       zone.sales_zone_id
     FROM user_sessions session
     JOIN users ON users.id = session.user_id
     JOIN companies company ON company.id = users.company_id
     JOIN sop_cycles cycle
       ON cycle.company_id = users.company_id
      AND cycle.division_id IS NOT NULL
     JOIN forecast_cycle_zones zone ON zone.sop_cycle_id = cycle.id
     WHERE session.is_active = TRUE
       AND session.expires_at > NOW()
       AND zone.status <> 'excluded'
     ORDER BY cycle.id DESC, zone.id
     LIMIT 1`
  );
  assert.equal(fixture.rows.length, 1, 'Selection test requires a cycle-zone and active session.');
  const scope = fixture.rows[0];
  sourceCycleZoneId = scope.cycle_zone_id;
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
  targetCycleId = createdCycle.id;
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
  if (targetCycleId) {
    await pgPool.query('DELETE FROM sop_cycles WHERE id = $1', [targetCycleId]);
  }
  if (sourceCycleZoneId) {
    await pgPool.query(
      'DELETE FROM forecast_model_selections WHERE cycle_zone_id = $1 AND sku_code = $2',
      [sourceCycleZoneId, sku]
    );
  }
  if (testSessionToken) {
    await pgPool.query(
      'DELETE FROM user_sessions WHERE session_token = $1',
      [testSessionToken]
    );
  }
  await pgPool.end();
}
