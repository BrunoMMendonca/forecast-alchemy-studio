import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  createForecastTenantFixture,
  deleteForecastTenantFixture,
  type ForecastTenantFixture,
} from './fixtures';
import { pgPool } from '../src/backend/db.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
const csvPath = path.join(directory, 'data', 'forecast-workflow.csv');
let fixture: ForecastTenantFixture;

test.beforeAll(async () => {
  fixture = await createForecastTenantFixture();
});

test.afterAll(async () => {
  if (fixture?.companyId) await deleteForecastTenantFixture(fixture.companyId);
  await pgPool.end();
});

test('upload through independent zone finalization', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(10_000);
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
  }, fixture.token);

  await page.goto('/forecast');
  await expect(page.getByRole('heading', { name: 'Datasets', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Upload CSV' }).click();
  await expect(page.getByRole('heading', { name: 'Upload a new dataset' })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(csvPath);

  const manualImport = page.getByText('Manual Import', { exact: true });
  if (await manualImport.isVisible().catch(() => false)) await manualImport.click();

  const continueButton = page.getByRole('button', { name: 'Continue', exact: true });
  if (await continueButton.isVisible().catch(() => false)) await continueButton.click();

  await page.getByRole('button', { name: 'Next: Mapping' }).click();
  await page.getByRole('button', { name: 'Confirm Mapping & Import' }).click();

  await expect(page.getByText('Choose or create a forecast cycle')).toBeVisible({
    timeout: 30_000,
  });

  await test.step('create a recurring cycle', async () => {
    await page.getByRole('button', { name: 'New cycle' }).click();
    const cycleDialog = page.getByRole('dialog');
    await expect(cycleDialog.getByRole('heading', { name: 'Create forecast cycle' })).toBeVisible();
    await cycleDialog.locator('input').nth(1).fill('E2E Monthly Cycle');
    await cycleDialog.getByRole('button', { name: 'Create cycle' }).click();
  });

  await expect(page.getByRole('heading', { name: 'Clean & Prepare' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Approve cleaned data' }).click();
  await expect(page.getByRole('heading', { name: 'Explore' })).toBeVisible();
  await page.getByRole('button', { name: 'Configure forecast' }).click();
  await expect(page.getByRole('heading', { name: 'Configure forecast' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to optimization' }).click();
  await expect(page.getByRole('heading', { name: 'Optimize models' })).toBeVisible();
  await page.getByRole('button', { name: 'Run optimization' }).click();

  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT zone.id, zone.sop_cycle_id, zone.sales_zone_id, zone.dataset_version_id
       FROM forecast_cycle_zones zone
       JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
       WHERE zone.company_id = $1 AND cycle.name = 'E2E Monthly Cycle'
       LIMIT 1`,
      [fixture.companyId]
    );
    return result.rows[0] || null;
  }, { timeout: 30_000 }).not.toBeNull();
  const cycleZoneResult = await pgPool.query(
    `SELECT zone.id, zone.sop_cycle_id, zone.sales_zone_id, zone.dataset_version_id
     FROM forecast_cycle_zones zone
     JOIN sop_cycles cycle ON cycle.id = zone.sop_cycle_id
     WHERE zone.company_id = $1 AND cycle.name = 'E2E Monthly Cycle'
     LIMIT 1`,
    [fixture.companyId]
  );
  const cycleZone = cycleZoneResult.rows[0];

  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT
         COUNT(*)::integer AS total,
         COUNT(*) FILTER (WHERE status IN ('completed', 'failed', 'skipped', 'cancelled'))::integer AS terminal,
         COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed
       FROM optimization_jobs
       WHERE company_id = $1 AND cycle_zone_id = $2`,
      [fixture.companyId, cycleZone.id]
    );
    const row = result.rows[0];
    return row.total > 0 && row.terminal === row.total && row.completed > 0;
  }, { timeout: 120_000, intervals: [1000, 2000, 5000] }).toBe(true);

  await page.getByRole('button', { name: 'Review' }).click();
  await expect(page.getByRole('heading', { name: 'Optimization Results' })).toBeVisible({
    timeout: 30_000,
  });
  const gridBadge = page.getByText('Grid', { exact: true }).first();
  await expect(gridBadge).toBeVisible({ timeout: 30_000 });
  await gridBadge.click();
  const manualBadge = page.getByText('Manual', { exact: true }).first();
  await expect(manualBadge).toBeVisible({ timeout: 30_000 });
  await manualBadge.click();
  const reasonDialog = page.getByRole('dialog');
  await expect(reasonDialog.getByRole('heading', { name: 'Use manual model parameters' })).toBeVisible();
  await reasonDialog.locator('textarea').fill(
    'Browser E2E validates an explicit planner model selection.'
  );
  await expect(reasonDialog.getByText('Draft saved')).toBeVisible();
  await reasonDialog.getByRole('button', { name: 'Use manual parameters' }).click();

  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT override_reason
       FROM forecast_model_selections
       WHERE company_id = $1 AND cycle_zone_id = $2`,
      [fixture.companyId, cycleZone.id]
    );
    return result.rows[0]?.override_reason || '';
  }).toContain('Browser E2E');

  await page.getByRole('button', { name: 'Approve forecast' }).click();
  await expect(page.getByRole('heading', { name: 'Model Selection & Review' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole('button', { name: 'Finalize forecast' }).click();
  await expect(page.getByRole('button', { name: 'Forecast finalized' })).toBeDisabled();

  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT COUNT(*)::integer AS count
       FROM forecast_zone_finalizations
       WHERE company_id = $1 AND cycle_zone_id = $2`,
      [fixture.companyId, cycleZone.id]
    );
    return result.rows[0].count;
  }).toBe(1);
});
