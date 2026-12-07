import { expect, test } from '@playwright/test';

test('shows a route loading state while a lazy screen downloads', async ({ page }) => {
  await page.route('**/src/pages/Index.tsx*', async route => {
    await new Promise(resolve => setTimeout(resolve, 750));
    await route.continue();
  });
  await page.goto('/');
  await expect(page.getByTestId('route-loading')).toBeVisible();
  await expect(page.getByRole('heading', { name: /forecast/i }).first()).toBeVisible();
});

test('shows a recoverable route error when a lazy chunk fails', async ({ page }) => {
  await page.route('**/src/pages/OnboardingPage.tsx*', route => route.abort());
  await page.goto('/onboarding');
  await expect(page.getByTestId('route-load-error')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload app' })).toBeVisible();
});
