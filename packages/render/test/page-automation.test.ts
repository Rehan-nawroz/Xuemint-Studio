import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PageSession, findChrome } from '../src/index.js';

const PAGE = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Automation Fixture</title></head>
<body>
  <button data-automation-id="btn.counter" aria-label="Increment">+</button>
  <span data-automation-id="out.count">0</span>
  <input data-automation-id="field.name" />
  <div data-automation-id="pad" tabindex="0">pad</div>
  <span data-automation-id="out.key">-</span>
  <div data-automation-id="hidden" style="display:none">hidden</div>
  <script>
    let count = 0;
    const out = document.querySelector('[data-automation-id="out.count"]');
    document.querySelector('[data-automation-id="btn.counter"]').addEventListener('click', () => {
      count += 1;
      out.textContent = String(count);
    });
    const pad = document.querySelector('[data-automation-id="pad"]');
    const keyOut = document.querySelector('[data-automation-id="out.key"]');
    pad.addEventListener('keydown', (event) => {
      keyOut.textContent = event.key + (event.metaKey ? '+meta' : '') + (event.ctrlKey ? '+ctrl' : '') + (event.shiftKey ? '+shift' : '');
    });
  </script>
</body>
</html>`;

const chrome = findChrome();
const suite = chrome === null ? describe.skip : describe;

suite('page automation (rank 7)', () => {
  let dir = '';
  let page: PageSession;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-page-test-'));
    const file = join(dir, 'index.html');
    await writeFile(file, PAGE, 'utf8');
    page = new PageSession({ url: pathToFileURL(file).href, width: 800, height: 600, waitMs: 200 });
    await page.start();
  });

  afterAll(async () => {
    await page.close();
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('inspects the page and lists visible automation ids', async () => {
    const inspected = await page.inspect();
    expect(inspected.title).toBe('Automation Fixture');
    expect(inspected.width).toBe(800);
    expect(inspected.height).toBe(600);
    expect(inspected.elements).toBe(5);
    const all = await page.elements();
    const ids = all.map((element) => element.id).sort();
    expect(ids).toEqual(['btn.counter', 'field.name', 'out.count', 'out.key', 'pad']);
    const button = (await page.elements('btn.')).find((element) => element.id === 'btn.counter')!;
    expect(button.label).toBe('Increment');
    expect(button.tag).toBe('button');
    expect(button.rect.width).toBeGreaterThan(0);
    expect(button.rect.height).toBeGreaterThan(0);
    expect(await page.elements('nope.')).toEqual([]);
  });

  it('clicks by automation id and by coordinates', async () => {
    await page.click({ id: 'btn.counter' });
    await page.click({ id: 'btn.counter', count: 1 });
    const readCount = async () =>
      page.evaluate<number>(`Number(document.querySelector('[data-automation-id="out.count"]').textContent)`);
    expect(await readCount()).toBe(2);
    const rect = (await page.elements('btn.')).find((element) => element.id === 'btn.counter')!.rect;
    await page.click({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    expect(await readCount()).toBe(3);
    await expect(page.click({ id: 'missing.id' })).rejects.toThrow(/No element with automation id/);
    await expect(page.click({ id: 'hidden' })).rejects.toThrow(/not visible/);
  });

  it('types into the focused field and sends key combos', async () => {
    await page.click({ id: 'field.name' });
    await page.type('Ada');
    const inspected = await page.inspect();
    expect(inspected.activeAutomationId).toBe('field.name');
    expect(inspected.activeTag).toBe('input');
    expect(await page.evaluate<string>(`document.querySelector('[data-automation-id="field.name"]').value`)).toBe('Ada');
    await page.click({ id: 'pad' });
    await page.key('a');
    const readKey = () => page.evaluate<string>(`document.querySelector('[data-automation-id="out.key"]').textContent`);
    expect(await readKey()).toBe('a');
    await page.key('Cmd+Z');
    expect(await readKey()).toBe('z+meta');
    await page.key('Escape');
    expect(await readKey()).toBe('Escape');
    await expect(page.key('Cmd+Nope')).rejects.toThrow(/Unknown key/);
    await expect(page.key('Hyper+A')).rejects.toThrow(/Unknown modifier/);
  });

  it('captures full-page and element screenshots', async () => {
    const out = join(dir, 'full.png');
    const full = await page.screenshot({ out });
    expect(full.out).toBe(out);
    expect(full.width).toBe(800);
    expect(full.height).toBe(600);
    const bytes = await readFile(out);
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(bytes.readUInt32BE(16)).toBe(800);
    expect(bytes.readUInt32BE(20)).toBe(600);
    const info = await stat(out);
    expect(info.size).toBeGreaterThan(100);

    const button = (await page.elements('btn.')).find((element) => element.id === 'btn.counter')!;
    const crop = await page.screenshot({ id: 'btn.counter' });
    expect(crop.out).toBeUndefined();
    expect(crop.png).toBeDefined();
    expect(Math.abs(crop.width - Math.round(button.rect.width))).toBeLessThanOrEqual(1);
    expect(Math.abs(crop.height - Math.round(button.rect.height))).toBeLessThanOrEqual(1);
    expect(Buffer.from(crop.png!, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    await expect(page.screenshot({ id: 'missing.id' })).rejects.toThrow(/No element with automation id/);
  });
});
