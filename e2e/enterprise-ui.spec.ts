import { expect, test, type Page } from '@playwright/test';

const expectNoHorizontalOverflow = async (page: Page) => {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
};

test('public product experience is coherent and responsive', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', {
    name: 'Make every forecast a controlled business decision.',
  })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(page.getByText('Manage the exceptions, not every line.')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: /Get started/ }).click();
  await expect(page.getByRole('heading', { name: 'Choose how you want to continue' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Create workspace/ })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', {
    name: 'Make every forecast a controlled business decision.',
  })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('authentication forms share the enterprise entry template', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText('Planning by exception', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Log In' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveAttribute('autocomplete', 'email');
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password');

  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByLabel('Company Name *')).toHaveAttribute('autocomplete', 'organization');
  await expectNoHorizontalOverflow(page);
});
