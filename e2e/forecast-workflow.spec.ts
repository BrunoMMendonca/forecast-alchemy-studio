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
const setupDiscoveryPath = path.join(directory, 'data', 'setup-discovery.csv');
let fixture: ForecastTenantFixture;

test.beforeAll(async () => {
  fixture = await createForecastTenantFixture();
});

test.afterAll(async () => {
  if (fixture?.companyId) await deleteForecastTenantFixture(fixture.companyId);
});

test('upload through independent zone finalization', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(10_000);
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
    sessionStorage.setItem('setupWizardReloaded', 'true');
  }, fixture.token);

  await page.goto('/forecast');
  await expect(page.getByRole('heading', { name: 'Datasets', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await test.step('use ultrawide workspace capacity without excessive gutters', async () => {
    await page.setViewportSize({ width: 3425, height: 1189 });
    const dimensions = await page.evaluate(() => {
      const workspace = document.querySelector<HTMLElement>('[data-enterprise-workspace]');
      const main = document.querySelector<HTMLElement>('#application-main');
      if (!workspace || !main) return null;
      const workspaceBounds = workspace.getBoundingClientRect();
      const mainBounds = main.getBoundingClientRect();
      return {
        workspaceWidth: workspaceBounds.width,
        mainWidth: mainBounds.width,
        leftGutter: workspaceBounds.left - mainBounds.left,
      };
    });
    expect(dimensions).not.toBeNull();
    expect(dimensions!.workspaceWidth).toBeGreaterThan(2800);
    expect(dimensions!.workspaceWidth / dimensions!.mainWidth).toBeGreaterThan(0.9);
    expect(dimensions!.leftGutter).toBeLessThan(130);
    await page.setViewportSize({ width: 1280, height: 720 });
  });
  await expect(page.getByRole('navigation', { name: 'Forecast workflow' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Datasets/ })).toHaveAttribute('aria-current', 'step');
  const viewport = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth);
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
  await test.step('review history in the linked cleaning workbench', async () => {
    const workbench = page.getByRole('region', { name: 'Cleaning workbench' });
    await expect(workbench).toBeVisible();
    await expect(workbench.getByRole('img', { name: /Observed, expected, and accepted demand history/ })).toBeVisible();
    await expect(workbench.getByRole('grid', { name: 'Historical cleaning values by period' })).toBeVisible();
    await expect(workbench.getByText('Drag the chart or use the scrollbar below the table', { exact: true })).toBeVisible();
    await expect(workbench.getByText('Tolerance', { exact: true }).first()).toBeVisible();
    await expect(workbench.getByText('Expected', { exact: true }).first()).toBeVisible();
    await expect(workbench.getByText('unexpected zero', { exact: false })).toBeVisible();

    const timeline = workbench.locator('[data-cleaning-timeline]');
    await expect.poll(() => timeline.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    await workbench.locator('[data-cleaning-chart]').scrollIntoViewIfNeeded();
    const timelineBounds = await timeline.boundingBox();
    expect(timelineBounds).not.toBeNull();
    const initialScrollLeft = await timeline.evaluate(element => element.scrollLeft);
    await page.mouse.move(
      timelineBounds!.x + timelineBounds!.width - 80,
      timelineBounds!.y + 170,
    );
    await page.mouse.down();
    await page.mouse.move(
      timelineBounds!.x + 120,
      timelineBounds!.y + 170,
      { steps: 10 },
    );
    await page.mouse.up();
    await expect.poll(() => timeline.evaluate(element => element.scrollLeft)).toBeGreaterThan(initialScrollLeft + 100);

    await workbench.getByRole('button', { name: /Accept suggestion/ }).click();
    await expect(workbench.getByText('Saved automatically', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(workbench.getByRole('button', { name: /Undo last decision/ })).toBeEnabled();
    await workbench.getByRole('button', { name: /Undo last decision/ }).click();
    await expect(workbench.getByText('Saved automatically', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(workbench.getByText('Needs review', { exact: true }).first()).toBeVisible();

    await workbench.getByRole('button', { name: /Accept this SKU’s suggestions/ }).click();
    const batchDialog = page.getByRole('alertdialog');
    await expect(batchDialog.getByRole('heading', { name: /Accept 1 suggestions/ })).toBeVisible();
    await batchDialog.getByRole('button', { name: 'Accept suggestions' }).click();
    await expect(workbench.getByText('0 to review', { exact: true })).toBeVisible({ timeout: 15_000 });

    const pageWidth = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(pageWidth.scrollWidth).toBeLessThanOrEqual(pageWidth.clientWidth);
  });
  const approveCleaning = page.getByRole('button', { name: 'Approve cleaned data' });
  await expect(approveCleaning).toBeEnabled();
  await approveCleaning.click();
  await expect(page.getByRole('heading', { name: 'Explore' })).toBeVisible();
  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT
         revision.status,
         zone.cleaning_snapshot ->> 'version' AS snapshot_version
       FROM cycle_zone_cleaning_revisions revision
       JOIN forecast_cycle_zones zone ON zone.id = revision.cycle_zone_id
       WHERE zone.company_id = $1
       ORDER BY revision.id DESC
       LIMIT 1`,
      [fixture.companyId]
    );
    return result.rows[0];
  }).toMatchObject({ status: 'approved', snapshot_version: '2' });
  const aggregateControl = page.getByText('Aggregate by:', { exact: true }).locator('..');
  await aggregateControl.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Brand', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Actual by Brand - All' })).toBeVisible();
  await expect(page.getByText('Aurora', { exact: true }).first()).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Forecast decision workspace' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Portfolio', { exact: true })).toBeVisible();
  await expect(page.getByText('Attribute group', { exact: true })).toBeVisible();
  await expect(page.getByText('SKU detail', { exact: true })).toBeVisible();

  await expect.poll(async () => {
    const result = await pgPool.query(
      `SELECT COUNT(*)::integer AS count
       FROM forecast_model_selections
       WHERE company_id = $1 AND cycle_zone_id = $2`,
      [fixture.companyId, cycleZone.id]
    );
    return result.rows[0].count;
  }).toBe(0);

  await page.getByRole('button', { name: 'Accept all recommendations' }).click();
  await expect(page.getByText('Review complete', { exact: true })).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole('button', { name: 'Approve selections and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Final adjustments' })).toBeVisible({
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

  await page.getByRole('button', { name: 'Open optimization queue' }).click();
  const queue = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Optimization Queue' }),
  });
  await expect(queue).toBeVisible();
  const clearCompleted = queue.getByRole('button', { name: 'Clear Completed' });
  if (await clearCompleted.isEnabled()) {
    await clearCompleted.click();
    await expect(queue.getByText('Completed (0)', { exact: true })).toBeVisible();
    await expect(queue.getByText('Not run (0)', { exact: true })).toBeVisible();
  }
  await queue.getByRole('button', { name: 'Reset All' }).click();
  const resetDialog = page.getByRole('alertdialog');
  await expect(resetDialog.getByRole('heading', { name: 'Reset the optimization queue?' })).toBeVisible();
  await resetDialog.getByRole('button', { name: 'Reset queue' }).click();
  await expect(queue).toBeHidden();

  await page.getByRole('button', { name: 'Open optimization queue' }).click();
  const emptyQueue = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Optimization Queue' }),
  });
  await expect(emptyQueue.getByText('Active (0)', { exact: true })).toBeVisible();
  await expect(emptyQueue.getByText('Completed (0)', { exact: true })).toBeVisible();
  await expect(emptyQueue.getByText('Not run (0)', { exact: true })).toBeVisible();
  await expect(emptyQueue.getByText('Failed (0)', { exact: true })).toBeVisible();
});

test('discovers setup structure from one CSV while preserving manual configuration', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
    sessionStorage.setItem('setupWizardReloaded', 'true');
  }, fixture.token);

  await page.goto('/setup?step=1');
  await expect(page.getByRole('heading', { name: 'Forecasting Scope' })).toBeVisible({
    timeout: 30_000,
  });
  const divisionDiscovery = page.getByText('Discover divisions from your CSV').locator('..').locator('..');
  await divisionDiscovery.locator('input[type="file"]').setInputFiles(setupDiscoveryPath);
  await expect(page.getByRole('paragraph').filter({ hasText: /^Snacks$/ })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: /^Beverages$/ })).toBeVisible();

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Sales zones', level: 3 })).toBeVisible();
  await expect(page.getByText('Spain', { exact: true }).last()).toBeVisible();
  await expect(page.getByText('Portugal', { exact: true }).last()).toBeVisible();

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', {
    name: 'Division and sales-zone assignments',
    level: 3,
  })).toBeVisible();
  const spainAssignment = page.locator('div.rounded-lg.border.p-4').filter({
    has: page.getByText('Spain', { exact: true }),
  });
  await expect(spainAssignment.getByRole('checkbox', { name: 'Beverages' })).toBeChecked();
  await expect(spainAssignment.getByRole('checkbox', { name: 'Snacks' })).toBeChecked();

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', {
    name: 'Product and data configuration',
    level: 3,
  })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '2025-01-01' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Unhide dates' })).toBeVisible();
  await page.getByRole('button', { name: 'Unhide dates' }).click();
  await expect(page.getByRole('checkbox', { name: '2025-01-01' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide dates' }).click();
  await expect(page.getByRole('combobox', { name: 'SKU code column' }))
    .toHaveText(/Material Code/);
  await expect(page.getByRole('combobox', { name: 'SKU name or description column' }))
    .toHaveText(/Description/);
  await page.getByRole('checkbox', { name: 'Color' }).check();
  await expect(page.getByLabel('Aggregatable field 2 name')).toHaveValue('Color');
  await page.getByRole('switch', { name: 'Product lifecycle tracking' }).click();
  await expect(page.getByRole('combobox', { name: 'Expected lifecycle CSV column' }))
    .toHaveText(/Status/);
  await expect(page.getByText('Stable', { exact: true })).toBeVisible();
  await expect(page.getByText('Launch', { exact: true })).toBeVisible();
  await expect(page.getByText('From CSV', { exact: true })).toHaveCount(2);

  await expect.poll(async () => {
    const persisted = await pgPool.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM divisions
           WHERE company_id = $1 AND name = 'Beverages' AND is_active = TRUE
         ) AS preserved_manual_division,
         EXISTS (
           SELECT 1 FROM divisions
           WHERE company_id = $1 AND name = 'Snacks' AND is_active = TRUE
         ) AS discovered_division,
         EXISTS (
           SELECT 1
           FROM division_sales_zones assignment
           JOIN divisions division ON division.id = assignment.division_id
           JOIN sales_zones zone ON zone.id = assignment.sales_zone_id
           WHERE assignment.company_id = $1
             AND assignment.is_active = TRUE
             AND division.name = 'Snacks'
             AND zone.name = 'Spain'
         ) AS inferred_assignment,
         EXISTS (
           SELECT 1
           FROM company_settings
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND value -> 'setupCsvMappings' ->> 'divisionColumn' = 'Division'
         ) AS persisted_division_mapping,
         EXISTS (
           SELECT 1
           FROM company_settings
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND value -> 'setupCsvMappings' ->> 'salesZoneColumn' = 'Sales Zone'
         ) AS persisted_zone_mapping,
         EXISTS (
           SELECT 1
           FROM company_settings
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND value -> 'aggregatableFields' @> '[{"name":"Color","datasetColumn":"Color"}]'::jsonb
         ) AS persisted_color,
         EXISTS (
           SELECT 1
           FROM company_settings
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND value -> 'setupCsvMappings' ->> 'lifecycleColumn' = 'Status'
             AND value -> 'lifecycleField' ->> 'datasetColumn' = 'Status'
         ) AS persisted_lifecycle,
         EXISTS (
           SELECT 1
           FROM company_settings,
             jsonb_array_elements(value -> 'lifecycleMappings') AS mapping
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND mapping ->> 'value' = 'Launch'
             AND mapping ->> 'phase' = 'launch'
             AND mapping ->> 'discoverySource' = 'setup-csv-lifecycle'
         ) AS persisted_lifecycle_value,
         EXISTS (
           SELECT 1
           FROM company_settings
           WHERE company_id = $1
             AND key = 'organization_structure'
             AND value -> 'productIdentifiers' ->> 'skuCodeColumn' = 'Material Code'
             AND value -> 'productIdentifiers' ->> 'skuDescriptionColumn' = 'Description'
         ) AS persisted_product_identifiers`,
      [fixture.companyId]
    );
    return persisted.rows[0];
  }, { timeout: 30_000 }).toEqual({
    preserved_manual_division: true,
    discovered_division: true,
    inferred_assignment: true,
    persisted_division_mapping: true,
    persisted_zone_mapping: true,
    persisted_color: true,
    persisted_lifecycle: true,
    persisted_lifecycle_value: true,
    persisted_product_identifiers: true,
  });
});

test('shows setup health and requires an explicit final review', async ({ page }) => {
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
    sessionStorage.setItem('setupWizardReloaded', 'true');
  }, fixture.token);

  await page.goto('/setup?step=6');
  await expect(page.getByRole('heading', { name: 'Review your organization setup' }))
    .toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Setup health' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish setup' })).toBeVisible();
  await expect(page.getByText('Setup successfully completed')).toHaveCount(0);

  await page.getByRole('button', { name: /ready$/ }).click();
  await expect(page.getByRole('complementary').locator('h2').filter({ hasText: 'Setup health' }))
    .toBeVisible();
});
