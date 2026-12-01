import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { baseUrlWithToken, MISSING, TONE } from './fixtures.js';

const reason = existsSync(MISSING) ? readFileSync(MISSING, 'utf8').trim() : '';
test.skip(reason !== '', reason);

async function chooseMenu(page: Page, menu: string, item: RegExp | string): Promise<void> {
  await page.locator('.menubar').getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function chooseSubmenu(page: Page, menu: string, parent: string, item: string): Promise<void> {
  await page.locator('.menubar').getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: parent }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('runs the File, Edit and View menus on a real film', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  const created = await page.evaluate(async () => {
    const res = await fetch('api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mintdit-studio': '1' },
      body: JSON.stringify({ name: 'Menu film', width: 1080, height: 1920, fps: 30 }),
    });
    return (await res.json()) as { project: { dir: string } };
  });
  await page.goto(`${baseUrlWithToken}#/p/${created.project.dir}`);
  await expect(page.locator('.stage__canvas')).toBeVisible();

  await page.getByTestId('media-input').setInputFiles(TONE);
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
  await page.getByRole('button', { name: /add .* to timeline/i }).click();
  const fit = page.getByRole('dialog', { name: 'Mintdit Studio' });
  await expect(fit).toBeVisible();
  await fit.getByRole('button', { name: /1080 × 1920 · 30 fps/ }).click();
  const clips = page.getByTestId(/^clip-/);
  await expect(clips).toHaveCount(1);
  await clips.first().click();

  // File -> Project settings opens the canvas dialog and cancel leaves the film unchanged.
  await chooseMenu(page, 'File', /^Project settings/);
  await expect(page.getByRole('dialog', { name: 'Project settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Project settings' })).toHaveCount(0);
  await chooseMenu(page, 'File', /^Project settings/);
  await page.getByRole('dialog', { name: 'Project settings' }).getByLabel('Name', { exact: true }).fill('Menu film renamed');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Project settings' })).toHaveCount(0);
  await expect(page.locator('.titlebar__context')).toHaveText('Menu film renamed');

  // File -> Open film lists this studio's films.
  await chooseMenu(page, 'File', /^Open film/);
  await expect(page.getByRole('dialog', { name: 'Open film' })).toBeVisible();
  await expect(page.getByRole('option', { name: /Menu film/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // The recent submenu opens beside its parent instead of over it.
  await page.locator('.menubar').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open recent' }).click();
  const rootBox = await page.locator('#menu-file').boundingBox();
  const subBox = await page.locator('.menubar__list--sub').boundingBox();
  expect(rootBox).not.toBeNull();
  expect(subBox).not.toBeNull();
  expect(subBox!.x).toBeGreaterThan(rootBox!.x + rootBox!.width);
  await page.keyboard.press('Escape');

  // View -> Go to uses the selected clip's end, then the project end.
  await chooseSubmenu(page, 'View', 'Go to', 'Selected clip end');
  await expect(page.getByLabel('Playhead')).toHaveValue('2');
  await chooseSubmenu(page, 'View', 'Go to', 'Project end');
  await expect(page.getByLabel('Playhead')).toHaveValue('2');

  // Edit -> Copy and Paste duplicate the clip at the playhead.
  await chooseMenu(page, 'Edit', /^Copy/);
  await chooseMenu(page, 'Edit', /^Paste/);
  await expect(clips).toHaveCount(2);
  await chooseMenu(page, 'Edit', /^Undo/);
  await expect(clips).toHaveCount(1);
  await chooseMenu(page, 'Edit', /^Redo/);
  await expect(clips).toHaveCount(2);

  // The preview stays clean until a guide is requested.
  await expect(page.locator('.stage__safe')).toHaveCount(0);
  await expect(page.locator('.stage__grid')).toHaveCount(0);
  await page.locator('.menubar').getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Safe zones' }).click();
  await expect(page.locator('.stage__safe')).toHaveCount(1);
  await expect(page.locator('.stage__safe--action')).toHaveCount(1);
  await expect(page.locator('.stage__safe--title')).toHaveCount(1);
  await page.locator('.menubar').getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Transparency grid' }).click();
  await expect(page.locator('.stage__grid')).toHaveCount(1);

  // Full screen targets the player, and the same item restores the window.
  await chooseMenu(page, 'View', /^Full screen/);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.keyboard.press('Alt+Enter');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);

  // Tools -> Plugins opens the plugin workspace, even with none installed.
  await chooseMenu(page, 'Tools', /^Plugins/);
  const workspace = page.locator('.dock--media');
  await expect(workspace.getByRole('heading', { name: 'Plugins' })).toBeVisible();
  await expect(workspace.getByLabel('Search plugins')).toBeVisible();
  await expect(workspace.getByText(/no plugins yet/i)).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Plugins', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await workspace.getByRole('button', { name: 'Media' }).click();
  await expect(page.getByLabel('Media pool')).toBeVisible();

  // Escape closes a menu without running an item.
  await page.locator('.menubar').getByRole('button', { name: 'View', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Safe zones' })).toHaveCount(0);

  // Ctrl+Shift+, sends '<' on a US layout but should still open Preferences.
  await page.keyboard.press('Control+Shift+Comma');
  await expect(page).toHaveURL(/#\/settings$/);
});
