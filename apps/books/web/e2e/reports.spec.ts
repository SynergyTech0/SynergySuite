import { test, expect } from '@playwright/test';

test.describe('Reports', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/reports');
  });

  test('lists the reports', async ({ page }) => {
    await expect(page.locator('h1')).toContainText(/Reports/i);
    await expect(page.getByRole('button', { name: /Profit and Loss/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Balance Sheet/ })).toBeVisible();
  });

  test('opens a report with dates and downloads', async ({ page }) => {
    await page.getByRole('button', { name: /Profit and Loss/ }).click();
    await expect(page.locator('h1')).toContainText('Profit and Loss');
    await page.getByLabel('Dates').selectOption('last-year');
    await expect(page.getByRole('button', { name: /CSV/ })).toBeEnabled();
  });

  test('goes back to the list', async ({ page }) => {
    await page.getByRole('button', { name: /Cash Flow/ }).click();
    await page.getByRole('button', { name: /All reports/ }).click();
    await expect(page.getByRole('button', { name: /Trial Balance/ })).toBeVisible();
  });
});
