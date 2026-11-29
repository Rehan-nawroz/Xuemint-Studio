import { existsSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { baseUrlWithToken, MISSING, TONE } from './fixtures.js';

const reason = existsSync(MISSING) ? readFileSync(MISSING, 'utf8').trim() : '';
test.skip(reason !== '', reason);

function serious(results: Awaited<ReturnType<AxeBuilder['analyze']>>) {
  const found = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  return found.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }));
}

test('imports, edits and renders a film', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.locator('.start').getByRole('button', { name: 'New film' }).click();
  await page.getByLabel('Name').fill('E2E');
  await page.getByRole('button', { name: /^create$/i }).click();

  await page.getByTestId('media-input').setInputFiles(TONE);
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
  await page.getByRole('button', { name: /add .* to timeline/i }).click();
  const clips = page.getByTestId(/^clip-/);
  await expect(clips).toHaveCount(1);

  await clips.first().click();
  await page.locator('.ruler').click({ position: { x: 100, y: 8 } });
  await page.keyboard.press('s');
  await expect(clips).toHaveCount(2);

  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press('Space');
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  await page.getByRole('tab', { name: 'Export' }).click();
  await page.locator('.export').getByRole('button', { name: /^render$/i }).click();
  await expect(page.locator('.export').getByText(/\.mp4/)).toBeVisible({ timeout: 60_000 });
});
