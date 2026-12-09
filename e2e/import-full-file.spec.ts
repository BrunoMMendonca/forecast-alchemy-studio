import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  createForecastTenantFixture,
  deleteForecastTenantFixture,
  type ForecastTenantFixture,
} from './fixtures';
import { pgPool } from '../src/backend/db.js';

// The import screens show a sample of the file: at most 100 rows and 50
// columns. This file is larger than the sample in both directions, so the test
// fails if anything other than the whole file reaches the database.
const SKUS = 150;
const MONTHS = 60;

let fixture: ForecastTenantFixture;
let csvDirectory: string;
let csvPath: string;

test.beforeAll(async () => {
  fixture = await createForecastTenantFixture();
  const months = Array.from({ length: MONTHS }, (_, index) =>
    new Date(Date.UTC(2021, index, 1)).toISOString().slice(0, 10));
  const lines = [
    ['Division', 'Sales Zone', 'Material Code', 'Description', 'Brand', ...months].join(','),
  ];
  for (let sku = 1; sku <= SKUS; sku += 1) {
    const code = `FULL-${String(sku).padStart(4, '0')}`;
    const sales = months.map((_, month) => 100 + sku + ((month * 7) % 23));
    lines.push(['Beverages', 'Portugal', code, `Full file item ${sku}`, 'Aurora', ...sales].join(','));
  }
  csvDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'forecast-alchemy-import-'));
  csvPath = path.join(csvDirectory, 'full-file-150x60.csv');
  fs.writeFileSync(csvPath, `${lines.join('\n')}\n`);
});

test.afterAll(async () => {
  if (fixture?.companyId) await deleteForecastTenantFixture(fixture.companyId);
  if (csvDirectory) fs.rmSync(csvDirectory, { recursive: true, force: true });
});

test('a file larger than the preview is imported whole', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
    sessionStorage.setItem('setupWizardReloaded', 'true');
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

  await test.step('the preview says it is a sample of a larger file', async () => {
    await expect(page.getByText(/first 100 of 150 rows/i)).toBeVisible();
    await expect(page.getByText(/first 50 of 65 columns/i)).toBeVisible();
  });

  await page.getByRole('button', { name: 'Next: Mapping' }).click();
  await page.getByRole('button', { name: 'Confirm Mapping & Import' }).click();
  await expect(page.getByText('Choose or create a forecast cycle')).toBeVisible({
    timeout: 60_000,
  });

  const stored = await pgPool.query(
    `SELECT count(DISTINCT series.sku_code)::int AS skus,
            count(DISTINCT series.date)::int AS periods,
            count(*)::int AS observations,
            min(series.date)::text AS first_period,
            max(series.date)::text AS last_period,
            sum(series.value::float8)::float AS total
     FROM datasets dataset
     JOIN time_series_data series ON series.dataset_id = dataset.id
     WHERE dataset.company_id = $1`,
    [fixture.companyId]
  );
  let expectedTotal = 0;
  for (let sku = 1; sku <= SKUS; sku += 1) {
    for (let month = 0; month < MONTHS; month += 1) expectedTotal += 100 + sku + ((month * 7) % 23);
  }
  expect(stored.rows[0]).toEqual({
    skus: SKUS,
    periods: MONTHS,
    observations: SKUS * MONTHS,
    first_period: '2021-01-01',
    last_period: '2025-12-01',
    total: expectedTotal,
  });

  const dataset = await pgPool.query(
    `SELECT metadata->'summary' AS summary FROM datasets WHERE company_id = $1`,
    [fixture.companyId]
  );
  expect(dataset.rows).toHaveLength(1);
  expect(dataset.rows[0].summary).toMatchObject({
    skuCount: SKUS,
    totalPeriods: MONTHS,
    dateRange: ['2021-01-01', '2025-12-01'],
    frequency: 'monthly',
  });
});
