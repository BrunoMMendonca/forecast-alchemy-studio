import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pgPool } from '../src/backend/db.js';
import { TimeSeriesEvaluator } from '../src/backend/optimization/TimeSeriesEvaluator.js';
import {
  prepareFeatureContext,
  selectAvailableFeatureRecords
} from '../src/backend/features/ExternalFeatureContract.js';

const records = [
  {
    skuCode: 'SKU-FEATURE',
    featureDate: '2026-05-01',
    name: 'Promotion',
    role: 'promotion',
    dataType: 'boolean',
    value: true,
    availableAt: '2026-03-15T00:00:00.000Z'
  },
  {
    skuCode: 'SKU-FEATURE',
    featureDate: '2026-05-01',
    name: 'Stockout',
    role: 'stockout',
    dataType: 'boolean',
    value: true,
    availableAt: '2026-05-02T00:00:00.000Z'
  },
  {
    skuCode: 'SKU-FEATURE',
    featureDate: '2026-05-01',
    name: 'Price',
    role: 'price',
    dataType: 'number',
    value: 9.99,
    availableAt: '2026-03-20T00:00:00.000Z'
  }
];
assert.equal(selectAvailableFeatureRecords(records, '2026-04-01').length, 2);
const context = prepareFeatureContext({
  targetRows: [{ Date: '2026-05-01' }],
  records,
  forecastOrigin: '2026-04-01',
  skuCode: 'SKU-FEATURE'
});
assert.deepEqual(context.schema.exogenous.map(field => field.name), ['Price', 'Promotion', 'Stockout']);
assert.equal(context.rows[0].values.Promotion, true);
assert.equal(context.rows[0].values.Price, 9.99);
assert.equal(context.rows[0].values.Stockout, null);
assert.equal(context.excludedUnavailableCount, 1);

let fitContext;
let predictContext;
const evaluator = new TimeSeriesEvaluator({
  modelFactory: {
    createModel: async () => ({
      fit: async (_rows, supplied) => { fitContext = supplied; },
      predict: async (periods, supplied) => {
        predictContext = supplied;
        return Array.from({ length: periods }, () => 10);
      }
    })
  }
});
const evaluation = await evaluator.evaluate({
  modelType: 'future-ml-model',
  parameters: {},
  data: [
    { Date: '2026-01-01', Sales: 8 },
    { Date: '2026-02-01', Sales: 9 },
    { Date: '2026-03-01', Sales: 10 },
    { Date: '2026-04-01', Sales: 11 },
    { Date: '2026-05-01', Sales: 12 },
    { Date: '2026-06-01', Sales: 13 }
  ],
  folds: [{
    trainingStart: 0,
    trainingEnd: 4,
    validationStart: 4,
    validationEnd: 6
  }],
  seasonalPeriod: 1,
  featureContext: { records, skuCode: 'SKU-FEATURE' }
});
assert.deepEqual(fitContext.featureSchema, predictContext.featureSchema);
assert.equal(predictContext.externalFeatures.rows[0].values.Promotion, true);
assert.equal(predictContext.externalFeatures.rows[0].values.Stockout, null);
assert.equal(evaluation.folds[0].featureSnapshot.excludedUnavailableCount, 1);

const marker = `external_feature_test_${crypto.randomUUID()}`;
let definitionIds = [];
let targetSourceId = null;
const fixtureSessionTokens = [];
try {
  const sessions = await pgPool.query(
    `SELECT DISTINCT ON (users.company_id)
       users.company_id, users.id AS user_id, session.session_token
     FROM user_sessions session
     JOIN users ON users.id = session.user_id
     WHERE session.is_active = TRUE
       AND session.expires_at > NOW()
       AND users.company_id IS NOT NULL
     ORDER BY users.company_id, session.created_at DESC`
  );
  assert(sessions.rows.length >= 2, 'External-feature API test needs two active tenants.');
  const target = sessions.rows[0];
  const attacker = sessions.rows[1];
  for (const tenant of [target, attacker]) {
    const token = jwt.sign(
      { userId: tenant.user_id },
      process.env.JWT_SECRET || 'your-secret-key-change-in-production',
      { expiresIn: '10m' }
    );
    await pgPool.query(
      `INSERT INTO user_sessions (
         user_id, session_token, refresh_token, expires_at
       ) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
      [tenant.user_id, token, crypto.randomBytes(32).toString('hex')]
    );
    fixtureSessionTokens.push(token);
    tenant.session_token = token;
  }
  const source = await pgPool.query(
    `SELECT id FROM dataset_sources
     WHERE company_id = $1 AND status = 'active'
     ORDER BY id LIMIT 1`,
    [target.company_id]
  );
  assert.equal(source.rowCount, 1, 'Target tenant needs an active dataset source.');
  targetSourceId = source.rows[0].id;
  const baseUrl = process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}/api`;
  const request = (path, token, options = {}) => fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const imported = await request('/external-features/import', target.session_token, {
    method: 'POST',
    body: JSON.stringify({
      datasetSourceId: targetSourceId,
      sourceReference: marker,
      rows: [
        {
          skuCode: 'SKU-FEATURE-API',
          date: '2026-07-01',
          feature: `${marker}_promotion`,
          role: 'promotion',
          dataType: 'boolean',
          value: true,
          availableAt: '2026-06-01T00:00:00.000Z'
        },
        {
          skuCode: 'SKU-FEATURE-API',
          date: '2026-07-01',
          feature: `${marker}_stockout`,
          role: 'stockout',
          dataType: 'boolean',
          value: true,
          availableAt: '2026-07-02T00:00:00.000Z'
        }
      ]
    })
  });
  assert.equal(imported.status, 201, await imported.text());
  const known = await request(
    `/external-features?datasetSourceId=${targetSourceId}&skuCode=SKU-FEATURE-API&asOf=2026-06-15`,
    target.session_token
  );
  assert.equal(known.status, 200);
  assert.equal((await known.json()).rows.length, 1);
  const crossTenant = await request('/external-features/import', attacker.session_token, {
    method: 'POST',
    body: JSON.stringify({
      datasetSourceId: targetSourceId,
      rows: [{
        skuCode: 'ATTACK',
        date: '2026-07-01',
        feature: 'Attack',
        value: 1,
        availableAt: '2026-06-01T00:00:00.000Z'
      }]
    })
  });
  assert.equal(crossTenant.status, 404);
  const definitions = await pgPool.query(
    'SELECT id FROM external_feature_definitions WHERE name LIKE $1',
    [`${marker}%`]
  );
  definitionIds = definitions.rows.map(row => row.id);
} finally {
  if (targetSourceId) {
    await pgPool.query(
      'DELETE FROM external_feature_values WHERE dataset_source_id = $1 AND source_reference = $2',
      [targetSourceId, marker]
    );
  }
  if (definitionIds.length > 0) {
    await pgPool.query(
      'DELETE FROM external_feature_definitions WHERE id = ANY($1::int[])',
      [definitionIds]
    );
  }
  if (fixtureSessionTokens.length > 0) {
    await pgPool.query(
      'DELETE FROM user_sessions WHERE session_token = ANY($1::text[])',
      [fixtureSessionTokens]
    );
  }
  await pgPool.end();
}

console.log('External-feature availability, schema parity, API, and tenant-isolation checks passed.');
