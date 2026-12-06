import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clampBounds, readBounds, writeBounds } from '../src/window-state.js';

const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('window bounds', () => {
  it('pulls a window back onto a display after a monitor disappears', () => {
    expect(clampBounds({ x: 4000, y: 100, width: 1200, height: 800 }, displays))
      .toEqual({ x: 720, y: 100, width: 1200, height: 800 });
  });

  it('keeps a window that already fits', () => {
    expect(clampBounds({ x: 120, y: 80, width: 1200, height: 800 }, displays))
      .toEqual({ x: 120, y: 80, width: 1200, height: 800 });
  });

  it('shrinks a window larger than the display and pins it to the corner', () => {
    expect(clampBounds({ x: -500, y: -200, width: 3000, height: 2000 }, displays))
      .toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it('returns the bounds unchanged when no display is known', () => {
    expect(clampBounds({ x: 10, y: 20, width: 800, height: 600 }, []))
      .toEqual({ x: 10, y: 20, width: 800, height: 600 });
  });
});

describe('window state file', () => {
  it('round-trips bounds and ignores a malformed file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xuemint-window '));
    temporary.push(dir);
    const file = join(dir, 'window-state.json');
    const bounds = { x: 40, y: 30, width: 1280, height: 800 };

    writeBounds(file, bounds);
    expect(readBounds(file)).toEqual(bounds);

    await writeFile(file, '{ not json', 'utf8');
    expect(readBounds(file)).toBeNull();
  });
});
