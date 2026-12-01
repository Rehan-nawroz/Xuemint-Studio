import { existsSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { baseUrlWithToken, MISSING, TONE, TONE_AUDIO } from './fixtures.js';

const reason = existsSync(MISSING) ? readFileSync(MISSING, 'utf8').trim() : '';
test.skip(reason !== '', reason);

function serious(results: Awaited<ReturnType<AxeBuilder['analyze']>>) {
  const found = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  return found.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }));
}

test('keeps a long timeline inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 944, height: 600 });
  await page.goto(baseUrlWithToken);
  const created = await page.evaluate(async () => {
    const res = await fetch('api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mintdit-studio': '1' },
      body: JSON.stringify({ name: 'Long reel', width: 1080, height: 1920, fps: 30 }),
    });
    return (await res.json()) as { project: { dir: string } };
  });
  const dir = created.project.dir;
  const status = await page.evaluate(async (target) => {
    const res = await fetch(`api/projects/${target}/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mintdit-studio': '1' },
      body: JSON.stringify({
        ops: [
          { op: 'track.add', args: { id: 'trk_long', kind: 'caption' } },
          { op: 'clip.add', args: { id: 'clp_long', trackId: 'trk_long', start: 0, duration: 60, text: { value: 'Long' } } },
        ],
      }),
    });
    return res.status;
  }, dir);
  expect(status).toBe(200);

  await page.goto(`${baseUrlWithToken}#/p/${dir}`);
  await expect(page.locator('.stage__canvas')).toBeVisible();
  const layout = await page.evaluate(() => {
    const canvas = document.querySelector('.stage__canvas')?.getBoundingClientRect();
    const scrub = document.querySelector('.transport__scrub')?.getBoundingClientRect();
    const timeline = document.querySelector('.timeline-dock')?.getBoundingClientRect();
    return {
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      width: window.innerWidth,
      height: window.innerHeight,
      canvas: canvas === undefined ? null : { left: canvas.left, right: canvas.right },
      scrubWidth: scrub?.width ?? 0,
      timeline: timeline === undefined ? null : { top: timeline.top, bottom: timeline.bottom, width: timeline.width },
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
  expect(layout.scrollHeight).toBeLessThanOrEqual(layout.height + 1);
  expect(layout.canvas?.left).toBeGreaterThanOrEqual(0);
  expect(layout.canvas?.right).toBeLessThanOrEqual(layout.width);
  expect(layout.scrubWidth).toBeGreaterThan(200);
  expect(layout.timeline?.top).toBeGreaterThanOrEqual(0);
  expect(layout.timeline?.bottom).toBeLessThanOrEqual(layout.height + 1);
  expect(layout.timeline?.width).toBeGreaterThan(400);
});

test('asks how dragged media should fit the project', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  await page.locator('.start').getByRole('button', { name: 'New film' }).click();
  await expect(page.locator('.editor')).toBeVisible();
  await expect(page.locator('.dock--stage .dock__meta')).toContainText('1920 × 1080 · 25 fps');

  await page.getByTestId('media-input').setInputFiles(TONE);
  const card = page.getByTestId('asset-card');
  await expect(card).toHaveCount(1);
  const row = page.locator('.timeline__row').first();
  const clips = page.getByTestId(/^clip-/);
  const fit = page.getByRole('dialog', { name: 'Mintdit Studio' });

  await card.dragTo(row, { targetPosition: { x: 400, y: 28 } });
  await expect(fit).toBeVisible();
  await expect(fit).toContainText("This video's resolution or frame rate doesn't match the project settings");
  await expect(fit.getByRole('button', { name: /320 × 180 · 30 fps/ })).toBeVisible();
  await fit.getByLabel("Don't show this again").check();
  await fit.getByRole('button', { name: 'Close' }).click();
  await expect(fit).toBeHidden();
  await expect(clips).toHaveCount(1);
  await expect(page.locator('.dock--stage .dock__meta')).toContainText('1920 × 1080 · 25 fps');

  await card.dragTo(row, { targetPosition: { x: 700, y: 28 } });
  await expect(fit).toBeHidden();
  await expect(clips).toHaveCount(2);

  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator('.editor')).toBeVisible();
  await card.dragTo(row, { targetPosition: { x: 400, y: 28 } });
  await expect(fit).toBeVisible();
  await fit.getByRole('button', { name: /320 × 180 · 30 fps/ }).click();
  await expect(fit).toBeHidden();
  await expect(clips).toHaveCount(3);
  await expect(page.locator('.dock--stage .dock__meta')).toContainText('320 × 180 · 30 fps');

  await card.dragTo(row, { targetPosition: { x: 900, y: 28 } });
  await expect(fit).toBeHidden();
  await expect(clips).toHaveCount(4);
});

test('moves a caption by dragging it in the preview', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  const created = await page.evaluate(async () => {
    const res = await fetch('api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mintdit-studio': '1' },
      body: JSON.stringify({ name: 'Caption drag', width: 1280, height: 720, fps: 30 }),
    });
    return (await res.json()) as { project: { dir: string } };
  });
  const dir = created.project.dir;
  const status = await page.evaluate(async (target) => {
    const res = await fetch(`api/projects/${target}/ops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mintdit-studio': '1' },
      body: JSON.stringify({
        ops: [
          { op: 'track.add', args: { id: 'trk_caption', kind: 'caption' } },
          {
            op: 'clip.add',
            args: { id: 'clp_caption', trackId: 'trk_caption', start: 0, duration: 5, text: { value: 'Hello', fontSize: 64 } },
          },
        ],
      }),
    });
    return res.status;
  }, dir);
  expect(status).toBe(200);

  await page.goto(`${baseUrlWithToken}#/p/${dir}`);
  const text = page.getByRole('button', { name: 'Text: Hello' });
  await expect(text).toBeVisible();
  const before = await text.boundingBox();
  const stage = await page.locator('.stage__canvas').boundingBox();
  if (before === null || stage === null) throw new Error('The caption or stage has no layout box');

  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    before.x + before.width / 2 + stage.width * 0.25,
    before.y + before.height / 2 - stage.height * 0.25,
    { steps: 10 },
  );
  await page.mouse.up();

  const after = await text.boundingBox();
  if (after === null) throw new Error('The caption disappeared after the drag');
  expect(after.x).toBeGreaterThan(before.x + stage.width * 0.15);
  expect(after.y).toBeLessThan(before.y - stage.height * 0.15);

  await expect
    .poll(async () =>
      page.evaluate(async (target) => {
        const res = await fetch(`api/projects/${target}`);
        const data = (await res.json()) as {
          project: { tracks: Array<{ kind: string; clips: Array<{ text: { x?: number; y?: number } | null }> }> };
        };
        const caption = data.project.tracks.find((track) => track.kind === 'caption');
        const style = caption?.clips[0]?.text;
        return style?.x !== undefined && style.y !== undefined;
      }, dir),
    )
    .toBe(true);
});

test('splits audio and drags one half to a second audio track', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  await page.locator('.start').getByRole('button', { name: 'New film' }).click();
  await expect(page.locator('.editor')).toBeVisible();

  await page.getByTestId('media-input').setInputFiles(TONE_AUDIO);
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
  await page.getByRole('button', { name: /add .* to timeline/i }).click();
  const clips = page.getByTestId(/^clip-/);
  await expect(clips).toHaveCount(1);

  await clips.first().click();
  await page.locator('.ruler').click({ position: { x: 100, y: 8 } });
  await page.keyboard.press('s');
  await expect(clips).toHaveCount(2);

  await page.getByRole('button', { name: 'Timeline options' }).click();
  await page.getByRole('menuitem', { name: 'Add Audio Track' }).click();
  const rows = page.locator('.timeline__row');
  await expect(rows).toHaveCount(3);

  const sourceRow = rows.nth(1);
  const targetRow = rows.nth(2);
  const halves = sourceRow.locator('.clip--audio');
  await expect(halves).toHaveCount(2);
  const second = await halves.nth(1).boundingBox();
  const target = await targetRow.boundingBox();
  expect(second).not.toBeNull();
  expect(target).not.toBeNull();
  if (second === null || target === null) return;

  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();

  await expect(sourceRow.locator('.clip--audio')).toHaveCount(1);
  await expect(targetRow.getByTestId(/^clip-/)).toHaveCount(1);
  await expect(page.getByTestId('stage-audio')).toHaveCount(2);

  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press('Space');
});

test('imports, edits and renders a film', async ({ page }) => {
  await page.goto(baseUrlWithToken);
  expect(serious(await new AxeBuilder({ page }).analyze())).toEqual([]);

  const start = page.locator('.start');
  await start.getByLabel('Aspect ratio').selectOption('9:16');
  await start.getByRole('button', { name: 'New film' }).click();
  await expect(page.locator('.editor')).toBeVisible();
  await expect(page.locator('.dock--stage .dock__meta')).toContainText('1080 × 1920 · 25 fps');
  await expect(page.getByRole('heading', { name: 'Project info' })).toBeVisible();
  await expect(page.getByText('SDR · Rec. 709')).toBeVisible();

  await page.getByTestId('media-input').setInputFiles(TONE);
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
  await page.getByRole('button', { name: /add .* to timeline/i }).click();
  const fit = page.getByRole('dialog', { name: 'Mintdit Studio' });
  await expect(fit).toBeVisible();
  await fit.getByRole('button', { name: /1080 × 1920 · 25 fps/ }).click();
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
