import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { exportStill, findChrome, prepareHtml, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function rgbAt(file: string, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run('ffmpeg', [
    '-v', 'error', '-i', file, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', 'pipe:1',
  ]);
  expect(stdout.length).toBeGreaterThanOrEqual(3);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

const PAGE = `<!doctype html><html><body style="margin:0;background:#000"><script>
window.__seek = (t) => { document.body.style.background = 'rgb(' + Math.round(t * 255) + ',0,0)'; return true; };
window.__seek(0);
</script></body></html>`;

function htmlProject(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_html001',
    name: 'HTML layer',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_page', kind: 'html', path: 'assets/page.html', duration: null, width: null, height: null, hasAudio: false },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          {
            id: 'clp_page',
            assetId: 'ast_page',
            start: 0,
            duration: 0.5,
            in: 0,
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
            opacity: 1,
            blend: 'normal',
            fadeIn: 0,
            fadeOut: 0,
            motion: 'none',
            effects: [],
            look: 'none',
            lookStrength: 1,
            brightness: 0,
            contrast: 0,
            saturation: 0,
            temperature: 0,
            invert: 0,
            crop: { left: 0, top: 0, right: 0, bottom: 0 },
            bars: { top: 0, bottom: 0, left: 0, right: 0, color: '#000000' },
            masks: [],
            mask: [],
            flipH: false,
            flipV: false,
            keyframes: {},
          },
        ],
      },
    ],
  });
}

const chrome = findChrome();
const suite = chrome === null ? describe.skip : describe;

suite('HTML/WebGL layers (BM1)', () => {
  let dir = '';
  let ffmpeg: FfmpegPaths;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-html-test-'));
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, 'assets', 'page.html'), PAGE, 'utf8');
    ffmpeg = await resolveFfmpeg();
  });

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it('finds a Chrome or Edge executable on this machine', () => {
    expect(chrome).not.toBeNull();
  });

  it('captures only the window frames and reuses the cache', async () => {
    const project = htmlProject();
    const window = { start: 0, duration: 0.3 };
    const first = await prepareHtml(project, { projectDir: dir, fps: 10, window });
    const file = first.files.clp_page;
    expect(file).toBeDefined();
    expect(file!.animated).toBe(true);
    expect(file!.firstFrame).toBe(0);
    const frames = (await readdir(join(dir, '.xuemint', 'html', 'clp_page'))).filter((name) => name.endsWith('.png'));
    expect(frames.sort()).toEqual(['frame-000001.png', 'frame-000002.png', 'frame-000003.png']);
    const [r0] = await rgbAt(join(dir, '.xuemint', 'html', 'clp_page', 'frame-000001.png'), 160, 90);
    const [r2] = await rgbAt(join(dir, '.xuemint', 'html', 'clp_page', 'frame-000003.png'), 160, 90);
    expect(r0).toBeLessThan(12);
    expect(r2).toBeGreaterThan(35);
    expect(r2).toBeLessThan(70);
    const frame = await stat(join(dir, '.xuemint', 'html', 'clp_page', 'frame-000001.png'));
    const again = await prepareHtml(project, { projectDir: dir, fps: 10, window });
    expect(again.files.clp_page?.firstFrame).toBe(0);
    const frameAgain = await stat(join(dir, '.xuemint', 'html', 'clp_page', 'frame-000001.png'));
    expect(frameAgain.mtimeMs).toBe(frame.mtimeMs);
  });

  it('renders an HTML clip in a still at the right frame', async () => {
    const project = htmlProject();
    const out = join(dir, 'still.png');
    await exportStill(project, { projectDir: dir, at: 0.2, outPath: out, ffmpegPath: ffmpeg.ffmpeg });
    const [red, green, blue] = await rgbAt(out, 160, 90);
    expect(red).toBeGreaterThan(35);
    expect(red).toBeLessThan(70);
    expect(green).toBeLessThan(12);
    expect(blue).toBeLessThan(12);
  });
});
