import { expect, test } from '@playwright/test';
import { pgPool } from '../src/backend/db.js';
import {
  createAdminPortalFixture,
  deleteForecastTenantFixture,
  type AdminPortalFixture,
} from './fixtures';

let fixture: AdminPortalFixture;

test.beforeAll(async () => {
  fixture = await createAdminPortalFixture();
});

test.afterAll(async () => {
  if (fixture?.targetCompanyId) {
    await deleteForecastTenantFixture(fixture.targetCompanyId);
  }
  if (fixture?.platformCompanyId) {
    await deleteForecastTenantFixture(fixture.platformCompanyId);
  }
});

test('admin exception workflow, customer access action, and support session', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(token => {
    localStorage.setItem('sessionToken', token);
  }, fixture.token);

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin overview' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Exception inbox', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Platform administration' })).toBeVisible();

  await page.getByRole('link', { name: 'Companies', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Companies', exact: true })).toBeVisible();
  await page.getByLabel('Search companies').fill(fixture.targetCompanyName);
  const companyRow = page.getByRole('row').filter({
    has: page.getByText(fixture.targetCompanyName, { exact: true }),
  });
  await expect(companyRow).toBeVisible();
  await companyRow.getByRole('link', { name: /Manage/ }).click();
  await expect(page.getByRole('heading', { name: fixture.targetCompanyName })).toBeVisible();

  await page.getByRole('tab', { name: 'Forecast operations' }).click();
  await expect(page.getByRole('heading', { name: 'Forecast operations' })).toBeVisible();
  await expect(page.getByText('Missing version', { exact: true })).toBeVisible();
  await expect(page.getByText('Recent import batches', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Users & access' }).click();
  const userRow = page.getByRole('row').filter({
    has: page.getByText(fixture.customerUsername, { exact: true }),
  });
  await expect(userRow.getByText('Locked', { exact: true })).toBeVisible();
  await userRow.getByTitle('Unlock').click();
  const unlockDialog = page.getByRole('dialog');
  await unlockDialog.getByLabel('Reason').fill('Unlock after verifying the customer identity in E2E.');
  await unlockDialog.getByRole('button', { name: 'unlock', exact: true }).click();
  await expect.poll(async () => {
    const result = await pgPool.query(
      'SELECT locked_until, login_attempts FROM users WHERE id = $1',
      [fixture.customerUserId]
    );
    return result.rows[0];
  }).toEqual({ locked_until: null, login_attempts: 0 });

  await page.getByRole('button', { name: 'Open support workspace' }).click();
  const startDialog = page.getByRole('dialog');
  await startDialog.getByLabel('Reason').fill('Inspect the customer forecast workspace during E2E validation.');
  await startDialog.getByRole('button', { name: 'Start read-only support' }).click();

  await expect(page).toHaveURL(/\/forecast$/);
  await expect(page.getByText(`Support mode · ${fixture.targetCompanyName}`, { exact: false })).toBeVisible();
  await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Elevate write access' }).click();
  const elevateDialog = page.getByRole('dialog');
  await elevateDialog.getByLabel('Reason').fill('Validate temporary audited support write elevation.');
  await elevateDialog.getByRole('button', { name: 'Elevate access' }).click();
  await expect(page.getByText('Write elevated', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'End support' }).click();
  const endDialog = page.getByRole('dialog');
  await endDialog.getByLabel('Reason').fill('The E2E support investigation is complete.');
  await endDialog.getByRole('button', { name: 'End and return to admin' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/companies/${fixture.targetCompanyId}$`));
  await expect(page.getByRole('heading', { name: fixture.targetCompanyName })).toBeVisible();
  await expect(page.getByText(`Support mode · ${fixture.targetCompanyName}`, { exact: false })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('forecastAlchemySupportSessionId')))
    .toBeNull();
});
