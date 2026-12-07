import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createForecastTenantFixture,
  deleteForecastTenantFixture,
} from '../e2e/fixtures.ts';
import { pgPool } from '../src/backend/db.js';

const baseUrl = process.env.API_BASE_URL || 'http://127.0.0.1:3002/api';
const fixture = await createForecastTenantFixture();

try {
  const source = await pgPool.query(
    `INSERT INTO dataset_sources (
       company_id, division_id, sales_zone_id, name, created_by
     ) VALUES ($1, $2, $3, 'Queue cleanup source', $4)
     RETURNING id`,
    [fixture.companyId, fixture.divisionId, fixture.salesZoneId, fixture.userId]
  );
  const dataset = await pgPool.query(
    `INSERT INTO datasets (
       company_id, division_id, sales_zone_id, source_id, version_number,
       name, file_path, metadata, created_by
     ) VALUES ($1, $2, $3, $4, 1, 'Queue cleanup dataset', 'fixture.csv', $5, $6)
     RETURNING id`,
    [
      fixture.companyId,
      fixture.divisionId,
      fixture.salesZoneId,
      source.rows[0].id,
      { summary: { skuCount: 1, totalPeriods: 3 } },
      fixture.userId,
    ]
  );
  const draftCycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, frequency, created_by
     ) VALUES ($1, $2, 'Draft cleanup cycle', '2026-06-01', 'active', 'monthly', $3)
     RETURNING id`,
    [fixture.companyId, fixture.divisionId, fixture.userId]
  );
  const finalizedCycle = await pgPool.query(
    `INSERT INTO sop_cycles (
       company_id, division_id, name, start_date, status, frequency,
       is_completed, completed_at, created_by
     ) VALUES (
       $1, $2, 'Finalized cleanup cycle', '2026-05-01', 'completed', 'monthly',
       TRUE, CURRENT_TIMESTAMP, $3
     ) RETURNING id`,
    [fixture.companyId, fixture.divisionId, fixture.userId]
  );
  const createZone = async (cycleId, status) => {
    const result = await pgPool.query(
      `INSERT INTO forecast_cycle_zones (
         company_id, sop_cycle_id, sales_zone_id, dataset_source_id,
         dataset_version_id, status
       ) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        fixture.companyId,
        cycleId,
        fixture.salesZoneId,
        source.rows[0].id,
        dataset.rows[0].id,
        status,
      ]
    );
    return result.rows[0].id;
  };
  const draftZoneId = await createZone(draftCycle.rows[0].id, 'review');
  const finalizedZoneId = await createZone(finalizedCycle.rows[0].id, 'finalized');
  await pgPool.query(
    `INSERT INTO forecast_zone_finalizations (
       company_id, sop_cycle_id, cycle_zone_id, sales_zone_id,
       dataset_version_id, version, final_forecasts, finalized_by
     ) VALUES ($1, $2, $3, $4, $5, 1, $6, $7)`,
    [
      fixture.companyId,
      finalizedCycle.rows[0].id,
      finalizedZoneId,
      fixture.salesZoneId,
      dataset.rows[0].id,
      JSON.stringify([{ sku: 'SKU-QUEUE', values: [1, 2, 3] }]),
      fixture.userId,
    ]
  );

  const createJob = async ({ cycleId, zoneId, status }) => {
    const optimizationId = crypto.randomUUID();
    const result = await pgPool.query(
      `INSERT INTO optimization_jobs (
         company_id, user_id, sku_code, dataset_id, sop_cycle_id,
         sales_zone_id, cycle_zone_id, method, payload, reason, batch_id,
         status, progress, optimization_id, optimization_hash
       ) VALUES (
         $1, $2, 'SKU-QUEUE', $3, $4, $5, $6, 'grid', '{}', 'queue_cleanup_fixture',
         $7, $8, $9, $10, $11
       ) RETURNING id`,
      [
        fixture.companyId,
        fixture.userId,
        dataset.rows[0].id,
        cycleId,
        fixture.salesZoneId,
        zoneId,
        optimizationId,
        status,
        status === 'pending' ? 0 : 100,
        optimizationId,
        crypto.randomUUID().replaceAll('-', ''),
      ]
    );
    return result.rows[0].id;
  };
  const addForecast = jobId => pgPool.query(
    `INSERT INTO forecasts (
       company_id, sop_cycle_id, dataset_id, sales_zone_id, cycle_zone_id,
       period_id, method_type, periods, parameters, predictions,
       optimization_id, job_id, generated_at, generated_by
     )
     SELECT company_id, sop_cycle_id, dataset_id, sales_zone_id, cycle_zone_id,
            'fixture', 'grid', 3, '{}', '[1,2,3]', optimization_id, id,
            CURRENT_TIMESTAMP, user_id
     FROM optimization_jobs WHERE id = $1`,
    [jobId]
  );

  const draftCompletedId = await createJob({
    cycleId: draftCycle.rows[0].id,
    zoneId: draftZoneId,
    status: 'completed',
  });
  const draftFailedId = await createJob({
    cycleId: draftCycle.rows[0].id,
    zoneId: draftZoneId,
    status: 'failed',
  });
  const finalizedCompletedId = await createJob({
    cycleId: finalizedCycle.rows[0].id,
    zoneId: finalizedZoneId,
    status: 'completed',
  });
  await addForecast(draftCompletedId);
  await addForecast(finalizedCompletedId);

  const headers = {
    Authorization: `Bearer ${fixture.token}`,
    'Content-Type': 'application/json',
  };
  const clearResponse = await fetch(`${baseUrl}/jobs/clear-completed`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(clearResponse.status, 200);
  const clearResult = await clearResponse.json();
  assert.equal(clearResult.removed, 1);
  assert.equal(clearResult.dismissed, 1);

  const afterClear = await pgPool.query(
    `SELECT job.id, job.queue_dismissed_at,
            EXISTS (SELECT 1 FROM forecasts WHERE job_id = job.id) AS has_forecast
     FROM optimization_jobs job
     WHERE job.id = ANY($1::int[])
     ORDER BY job.id`,
    [[draftCompletedId, draftFailedId, finalizedCompletedId]]
  );
  assert.equal(afterClear.rows.some(row => row.id === draftCompletedId), false);
  assert.equal(afterClear.rows.find(row => row.id === draftFailedId).queue_dismissed_at, null);
  assert(afterClear.rows.find(row => row.id === finalizedCompletedId).queue_dismissed_at);
  assert.equal(afterClear.rows.find(row => row.id === finalizedCompletedId).has_forecast, true);

  const pendingId = await createJob({
    cycleId: draftCycle.rows[0].id,
    zoneId: draftZoneId,
    status: 'pending',
  });
  const resetResponse = await fetch(`${baseUrl}/jobs/reset`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(resetResponse.status, 200);
  const resetResult = await resetResponse.json();
  assert(resetResult.removed >= 1);
  assert.equal(resetResult.cancelled, 1);
  const remaining = await pgPool.query(
    `SELECT id, queue_dismissed_at
     FROM optimization_jobs
     WHERE id = ANY($1::int[])
     ORDER BY id`,
    [[draftFailedId, pendingId, finalizedCompletedId]]
  );
  assert.deepEqual(remaining.rows.map(row => row.id), [finalizedCompletedId, pendingId]);
  assert(remaining.rows.every(row => row.queue_dismissed_at));

  console.log('Optimization queue cleanup preserves only completed-cycle finalizations.');
} finally {
  await deleteForecastTenantFixture(fixture.companyId);
  await pgPool.end();
}
