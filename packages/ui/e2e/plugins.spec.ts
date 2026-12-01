import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { baseUrlWithToken } from './fixtures.js';

function serious(results: Awaited<ReturnType<AxeBuilder['analyze']>>) {
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }));
}

test('installs and enables a plugin from the official catalog', async ({ page }) => {
  await page.goto(`${baseUrlWithToken}#/plugins`);
  await expect(page.getByRole('heading', { name: 'Plugins', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Title Case', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('The plugin only reads the project. It cannot change the film.')).toBeVisible();

  await page.getByRole('button', { name: 'Install plugin' }).click();
  await expect(page.getByText('Title Case installed. Review its access to enable it.')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Access' })).toHaveAttribute('aria-selected', 'true');

  const permission = page.getByRole('checkbox', { name: /Read this film/ });
  const enable = page.getByRole('button', { name: 'Enable' });
  await expect(permission).not.toBeChecked();
  await expect(enable).toBeDisabled();
  await permission.check();
  await enable.click();
  await expect(page.getByText('Title Case is enabled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Disable' })).toBeVisible();

  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.getByRole('button', { name: 'Back to library' }).click();
  await expect(page).toHaveURL(/#\/$/);
});

test('filters the catalog without inventing results', async ({ page }) => {
  await page.goto(`${baseUrlWithToken}#/plugins`);
  const search = page.getByRole('searchbox', { name: 'Search plugins' });
  await search.fill('missing plugin');
  await expect(page.getByText('No plugins match this search.')).toBeVisible();
  await search.fill('title');
  await expect(page.getByRole('button', { name: /Title Case/ })).toBeVisible();
});
