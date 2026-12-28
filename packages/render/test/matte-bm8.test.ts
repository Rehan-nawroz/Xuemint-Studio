import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refineMaskGraphCut, runMatteHelper, type SubjectFrame } from '../src/index.js';

/** A 32x24 frame: dark background with noise, a bright red square in the middle. */
function syntheticFrame(): { frame: SubjectFrame; truth: Uint8Array } {
  const W = 32;
  const H = 24;
  const data = new Uint8Array(W * H * 4);
  const truth = new Uint8Array(W * H);
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const inside = x >= 10 && x < 22 && y >= 6 && y < 18;
      if (inside) {
        truth[i] = 1;
        data[i * 4] = 210 + Math.round(rand() * 20);
        data[i * 4 + 1] = 30 + Math.round(rand() * 15);
        data[i * 4 + 2] = 30 + Math.round(rand() * 15);
      } else {
        data[i * 4] = 20 + Math.round(rand() * 25);
        data[i * 4 + 1] = 30 + Math.round(rand() * 25);
        data[i * 4 + 2] = 40 + Math.round(rand() * 25);
      }
      data[i * 4 + 3] = 255;
    }
  }
  return { frame: { width: W, height: H, data }, truth };
}

function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === 1 && b[i] === 1) inter += 1;
    if (a[i] === 1 || b[i] === 1) union += 1;
  }
  return union === 0 ? 1 : inter / union;
}

describe('BM8 graph-cut mask refinement', () => {
  it('repairs a noisy mask against the colour model', () => {
    const { frame, truth } = syntheticFrame();
    const noisy = new Uint8Array(truth);
    // Punch holes in the subject and speckle the background.
    for (let y = 8; y < 12; y += 1) for (let x = 12; x < 16; x += 1) noisy[y * 32 + x] = 0;
    for (let i = 0; i < 20; i += 1) noisy[i] = 1;
    const before = iou(noisy, truth);
    const refined = refineMaskGraphCut(frame, noisy);
    const after = iou(refined, truth);
    expect(after).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(0.9);
  });

  it('keeps a clean mask unchanged and handles empty masks', () => {
    const { frame, truth } = syntheticFrame();
    const refined = refineMaskGraphCut(frame, truth);
    expect(iou(refined, truth)).toBeGreaterThan(0.95);
    const empty = new Uint8Array(truth.length);
    expect(refineMaskGraphCut(frame, empty)).toEqual(empty);
  });
});

describe('BM8 external matte helper protocol', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-matte-'));
  });
  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('sends the frame as JSON and reads a base64 mask back', async () => {
    const script = join(dir, 'helper.mjs');
    await writeFile(
      script,
      `let input = ''; process.stdin.on('data', (c) => { input += c; }); process.stdin.on('end', () => {
        const req = JSON.parse(input.trim());
        const bytes = Buffer.from(req.rgba, 'base64');
        const mask = Buffer.alloc(req.width * req.height);
        for (let i = 0; i < mask.length; i += 1) mask[i] = bytes[i * 4] > 100 ? 255 : 0;
        process.stdout.write(JSON.stringify({ mask: mask.toString('base64') }) + '\\n');
      });\n`,
    );
    const { frame, truth } = syntheticFrame();
    const mask = await runMatteHelper(process.execPath, [script], frame, 0.5);
    expect(mask.length).toBe(truth.length);
    expect(iou(mask, truth)).toBe(1);
  });

  it('reports a helper that fails or returns the wrong size', async () => {
    const bad = join(dir, 'bad.mjs');
    await writeFile(bad, `process.stdout.write(JSON.stringify({ mask: Buffer.alloc(3).toString('base64') }) + '\\n');\n`);
    const { frame } = syntheticFrame();
    await expect(runMatteHelper(process.execPath, [bad], frame, 0)).rejects.toMatchObject({ code: 'RENDER_FAILED' });
    await expect(runMatteHelper(process.execPath, ['-e', 'process.exit(2)'], frame, 0)).rejects.toMatchObject({
      code: 'RENDER_FAILED',
    });
  });
});
