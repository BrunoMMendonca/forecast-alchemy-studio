import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pgPool } from '../src/backend/db.js';

const migrationUrl = new URL(
  '../database/migrations/20260619_optimization_evaluation_contract.sql',
  import.meta.url
);
const migrationSql = await fs.readFile(migrationUrl, 'utf8');
const client = await pgPool.connect();

try {
  await client.query('BEGIN');
  await client.query(`
    CREATE TEMP TABLE optimization_results (
      id SERIAL PRIMARY KEY,
      hash TEXT,
      parameters JSONB,
      scores JSONB,
      forecasts JSONB,
      evaluation_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb
    ) ON COMMIT DROP
  `);
  await client.query(
    `INSERT INTO optimization_results (
       hash, parameters, scores, forecasts, evaluation_snapshot
     ) VALUES
       ('legacy-fixture', '[{"window":3}]', '[{"mape":12}]', '[[1,2,3]]', '{}'),
       ('canonical-fixture', '[{"window":4}]', '[{"wape":0.1}]', '[[4,5,6]]',
        '{"version":1,"canonicalSeries":{"seriesHash":"fixture"}}')`
  );

  await client.query(migrationSql);
  await client.query(migrationSql);

  const rows = await client.query(
    `SELECT hash, parameters, scores, forecasts, evaluation_version, evaluation_kind
     FROM optimization_results
     ORDER BY hash`
  );
  const canonical = rows.rows.find(row => row.hash === 'canonical-fixture');
  const legacy = rows.rows.find(row => row.hash === 'legacy-fixture');
  assert.equal(canonical.evaluation_version, 1);
  assert.equal(canonical.evaluation_kind, 'canonical');
  assert.equal(legacy.evaluation_version, 0);
  assert.equal(legacy.evaluation_kind, 'legacy');
  assert.deepEqual(legacy.parameters, [{ window: 3 }]);
  assert.deepEqual(legacy.scores, [{ mape: 12 }]);
  assert.deepEqual(legacy.forecasts, [[1, 2, 3]]);

  await client.query('ROLLBACK');
  console.log('Optimization evaluation migration is additive and idempotent.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pgPool.end();
}
