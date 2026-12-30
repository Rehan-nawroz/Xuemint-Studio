import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { baseUrlWithToken } from './fixtures.js';

function serious(results: Awaited<ReturnType<AxeBuilder['analyze']>>) {
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }));
}

test('changes appearance in Settings and remembers it', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${baseUrlWithToken}#/settings`);
  await expect(page.locator('.loading-screen')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('heading', { name: 'Appearance', level: 2 })).toBeVisible();
  await expect(page.locator('.titlebar').getByRole('button', { name: /switch to (light|dark) theme/i })).toHaveCount(0);
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.getByLabel('Theme mode').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.locator('.settings-palette__card').filter({ hasText: 'Forest' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'forest');
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.getByLabel('Monitor theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-monitor-theme', 'dark');
  await page.getByRole('switch', { name: 'Use the built-in browser for external links' }).click();
  await page.getByLabel('Font style').selectOption('serif');
  await expect(page.locator('html')).toHaveAttribute('data-font-style', 'serif');
  await page.getByLabel('Text size').selectOption('large');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
  await page.getByLabel('Content width').selectOption('wide');
  await expect(page.locator('html')).toHaveAttribute('data-content-width', 'wide');
  await page.getByLabel('File icons').selectOption('rounded');
  await expect(page.locator('html')).toHaveAttribute('data-file-icons', 'rounded');
  await page.getByRole('switch', { name: 'Blur and glass effects' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-blur', 'off');

  await page.reload();
  await expect(page.locator('.loading-screen')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'forest');
  await expect(page.locator('html')).toHaveAttribute('data-monitor-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-font-style', 'serif');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
  await expect(page.locator('html')).toHaveAttribute('data-content-width', 'wide');
  await expect(page.locator('html')).toHaveAttribute('data-file-icons', 'rounded');
  await expect(page.locator('html')).toHaveAttribute('data-blur', 'off');

  await page.goto(`${baseUrlWithToken}#/`);
  await expect(page.locator('.titlebar')).toBeVisible();
  await expect(page.locator('.titlebar').getByRole('button', { name: /switch to (light|dark) theme/i })).toHaveCount(0);
  await expect(page.locator('.statusbar__legal').getByRole('link', { name: 'Privacy Policy' })).toBeVisible();
  await expect(page.locator('.statusbar__legal').getByRole('link', { name: 'Terms of Use' })).toBeVisible();
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.goto(`${baseUrlWithToken}#/settings/privacy`);
  await expect(page.getByRole('heading', { name: 'Privacy Policy', level: 2 })).toBeVisible();
  await expect(page.getByText('What stays on your device')).toBeVisible();
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.goto(`${baseUrlWithToken}#/settings/terms`);
  await expect(page.getByRole('heading', { name: 'Terms of Use', level: 2 })).toBeVisible();
  await expect(page.getByText('Source-available license')).toBeVisible();
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);
});
