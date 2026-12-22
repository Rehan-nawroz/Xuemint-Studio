import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { compile, exportStill, resolveFfmpeg, type FfmpegPaths } from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

type RGB = [number, number, number];

/* A solid-colour PPM test card. */
function solidPpm(r: number, g: number, b: number, w = 64, h = 36): Buffer {
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i += 1) {
    pixels[i * 3] = r;
    pixels[i * 3 + 1] = g;
    pixels[i * 3 + 2] = b;
  }
  return Buffer.concat([header, pixels]);
}

/* Left half one colour, right half another. */
function splitPpm(left: RGB, right: RGB, w = 64, h = 36): Buffer {
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const c = x < w / 2 ? left : right;
      const i = (y * w + x) * 3;
      pixels[i] = c[0];
      pixels[i + 1] = c[1];
      pixels[i + 2] = c[2];
    }
  }
  return Buffer.concat([header, pixels]);
}

/* A bright square on black, for glow. */
function squarePpm(w = 64, h = 36): Buffer {
  const header = Buffer.from(`P6\n${w} ${h}\n255\n`, 'ascii');
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 12; y < 24; y += 1) {
    for (let x = 24; x < 40; x += 1) {
      const i = (y * w + x) * 3;
      pixels[i] = 235;
      pixels[i + 1] = 235;
      pixels[i + 2] = 235;
    }
  }
  return Buffer.concat([header, pixels]);
}

const ASSETS: Record<string, string> = {
  grey: 'assets/grey.ppm',
  dark: 'assets/dark.ppm',
  warm: 'assets/warm.ppm',
  split: 'assets/split.ppm',
  square: 'assets/square.ppm',
};

function projectWith(clip: Record<string, unknown>, extra: Record<string, unknown> = {}): Project {
  const assetKey = typeof clip.assetKey === 'string' ? clip.assetKey : 'grey';
  const { assetKey: _ignored, ...clipFields } = clip;
  return parseProject({
    schemaVersion: 3,
    id: 'prj_grade001',
    name: 'Grade',
    width: 64,
    height: 36,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_grade', kind: 'image', path: ASSETS[assetKey]!, duration: null, width: 64, height: 36 },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_p', assetId: 'ast_grade', start: 0, duration: 1, in: 0, ...clipFields }] },
    ],
    ...extra,
  });
}

async function frame(ffmpeg: string, file: string): Promise<Buffer> {
  const { stdout } = await run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-frames:v',
    '1',
    '-vf',
    'format=rgba',
    '-f',
    'rawvideo',
    'pipe:1',
  ]);
  return stdout;
}

function pixel(data: Buffer, x: number, y: number, w = 64): RGB {
  const i = (y * w + x) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

function near(actual: RGB, expected: RGB, tolerance: number): boolean {
  return actual.every((value, channel) => Math.abs(value - expected[channel]!) <= tolerance);
}

const INVERT_CUBE = [
  'TITLE "Invert"',
  'LUT_3D_SIZE 2',
  'DOMAIN_MIN 0 0 0',
  'DOMAIN_MAX 1 1 1',
  '1 1 1',
  '0 1 1',
  '1 0 1',
  '0 0 1',
  '1 1 0',
  '0 1 0',
  '1 0 0',
  '0 0 0',
].join('\n');

let paths: FfmpegPaths;
let dir: string;

beforeAll(async () => {
  paths = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-grade-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'grey.ppm'), solidPpm(100, 100, 100));
  await writeFile(join(dir, 'assets', 'dark.ppm'), solidPpm(40, 40, 40));
  await writeFile(join(dir, 'assets', 'warm.ppm'), solidPpm(220, 40, 40));
  await writeFile(join(dir, 'assets', 'split.ppm'), splitPpm([20, 20, 20], [235, 235, 235]));
  await writeFile(join(dir, 'assets', 'square.ppm'), squarePpm());
  await mkdir(join(dir, 'luts'), { recursive: true });
  await writeFile(join(dir, 'luts', 'invert.cube'), INVERT_CUBE);
});

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function stillFor(project: Project, name: string): Promise<Buffer> {
  const still = await exportStill(project, { projectDir: dir, at: 0.5, outPath: join(dir, `${name}.png`) });
  return frame(paths.ffmpeg, still.outPath);
}

it('leaves a neutral grade out of the graph and generates no cube files', () => {
  const graph = compile(projectWith({}), { projectDir: dir });
  expect(graph.filterComplex).not.toContain('lut3d=');
  expect(graph.cubes).toEqual([]);
});

it('writes one cube per distinct grade table and lists it for the renderer', () => {
  const graph = compile(
    projectWith(
      { grade: { exposure: 1 } },
      {
        tracks: [
          {
            id: 'trk_v1',
            kind: 'video',
            clips: [
              { id: 'clp_a', assetId: 'ast_grade', start: 0, duration: 1, in: 0, grade: { exposure: 1 } },
              { id: 'clp_b', assetId: 'ast_grade', start: 1, duration: 1, in: 0, grade: { exposure: 1 } },
              { id: 'clp_c', assetId: 'ast_grade', start: 2, duration: 1, in: 0, grade: { exposure: -1 } },
            ],
          },
        ],
      },
    ),
    { projectDir: dir },
  );
  /* Two identical grades share one table; the third clip gets its own. */
  expect(graph.cubes).toHaveLength(2);
  expect(graph.cubes.every((cube) => cube.path.includes(join('.xuemint', 'luts')))).toBe(true);
  expect(graph.cubes[0]!.text).toContain('LUT_3D_SIZE 33');
  expect(graph.filterComplex.match(/lut3d=file=/g)).toHaveLength(3);
  expect(graph.filterComplex).not.toContain('interp=nearest');
});

it('applies exposure in linear light through the real ffmpeg lut3d', async () => {
  const base = await stillFor(projectWith({}), 'exposure-base');
  expect(near(pixel(base, 32, 18), [100, 100, 100], 3)).toBe(true);

  const brighter = await stillFor(projectWith({ grade: { exposure: 1 } }), 'exposure-up');
  const up = pixel(brighter, 32, 18);
  /* +1 EV doubles linear light: sRGB 100 (linear 0.1275) -> about 138. */
  expect(up[0]).toBeGreaterThan(130);
  expect(up[0]).toBeLessThan(148);
  expect(Math.abs(up[1]! - up[0]!)).toBeLessThanOrEqual(2);
  expect(Math.abs(up[2]! - up[0]!)).toBeLessThanOrEqual(2);

  const darker = await stillFor(projectWith({ grade: { exposure: -1 } }), 'exposure-down');
  const down = pixel(darker, 32, 18);
  /* -1 EV halves linear light: sRGB 100 -> about 71. */
  expect(down[0]).toBeGreaterThan(62);
  expect(down[0]).toBeLessThan(80);
}, 30000);

it('applies tonal ranges, levels and curves', async () => {
  /* Lifting shadows on dark grey brightens, while highlights leave dark pixels close to alone. */
  const shadowLift = pixel(await stillFor(projectWith({ assetKey: 'dark', grade: { shadows: 0.6 } }), 'shadows'), 32, 18);
  expect(shadowLift[0]).toBeGreaterThan(50);
  const highlightOnly = pixel(
    await stillFor(projectWith({ assetKey: 'dark', grade: { highlights: 0.8 } }), 'highlights-dark'),
    32,
    18,
  );
  expect(highlightOnly[0]).toBeLessThan(50);

  /* Levels: a grey below inBlack is crushed to outBlack. */
  const crushed = pixel(
    await stillFor(projectWith({ grade: { levels: { inBlack: 0.5, inWhite: 0.9, gamma: 1, outBlack: 0, outWhite: 1 } } }), 'levels'),
    32,
    18,
  );
  expect(crushed[0]).toBeLessThan(8);
  expect(near(crushed, [0, 0, 0], 8)).toBe(true);

  /* A master curve that pulls the midpoint down darkens grey. */
  const curved = pixel(
    await stillFor(
      projectWith({
        grade: {
          curves: {
            master: [
              { x: 0, y: 0 },
              { x: 0.5, y: 0.2 },
              { x: 1, y: 1 },
            ],
          },
        },
      }),
      'curve-master',
    ),
    32,
    18,
  );
  expect(curved[0]).toBeLessThan(85);
  expect(near(curved, [curved[0]!, curved[0]!, curved[0]!], 4)).toBe(true);
}, 30000);

it('applies lift/gamma/gain wheels per channel', async () => {
  const gained = pixel(
    await stillFor(projectWith({ grade: { wheels: { gain: { r: 0.3, g: 0, b: 0 } } } }), 'wheel-gain'),
    32,
    18,
  );
  /* Gain scales each channel: red rises, green and blue stay. */
  expect(gained[0]).toBeGreaterThan(120);
  expect(Math.abs(gained[1]! - 100)).toBeLessThanOrEqual(4);
  expect(Math.abs(gained[2]! - 100)).toBeLessThanOrEqual(4);

  const lifted = pixel(
    await stillFor(projectWith({ assetKey: 'dark', grade: { wheels: { lift: { r: 0, g: 0, b: 0.3 } } } }), 'wheel-lift'),
    32,
    18,
  );
  /* Lift is an offset: blue rises by 0.15 on dark grey. */
  expect(lifted[2]).toBeGreaterThan(70);
  expect(lifted[0]).toBeLessThan(50);

  const gamma = pixel(
    await stillFor(projectWith({ assetKey: 'dark', grade: { wheels: { gamma: { g: 0.5 } } } }), 'wheel-gamma'),
    32,
    18,
  );
  expect(gamma[1]).toBeGreaterThan(60);
  expect(gamma[0]).toBeLessThan(50);
}, 30000);

it('applies an eight-band HSL secondary to the matching hue only', async () => {
  const base = pixel(await stillFor(projectWith({ assetKey: 'warm' }), 'hsl-base'), 32, 18);
  expect(base[0]).toBeGreaterThan(200);
  expect(base[1]).toBeLessThan(60);

  const muted = pixel(
    await stillFor(projectWith({ assetKey: 'warm', grade: { hsl: { red: { saturation: -1 } } } }), 'hsl-red-sat'),
    32,
    18,
  );
  /* Desaturating the red band pulls the warm patch toward grey. */
  expect(Math.max(...muted) - Math.min(...muted)).toBeLessThan(40);

  /* Changing the blue band leaves a red patch alone. */
  const otherBand = pixel(
    await stillFor(projectWith({ assetKey: 'warm', grade: { hsl: { blue: { hue: 0.6, saturation: -1 } } } }), 'hsl-blue'),
    32,
    18,
  );
  expect(near(otherBand, base, 4)).toBe(true);
}, 30000);

it('applies split toning to shadows without washing out the rest', async () => {
  const toned = pixel(
    await stillFor(
      projectWith({ assetKey: 'dark', grade: { split: { shadows: '#0040ff', highlights: '#ffffff', amount: 1, balance: 0 } } }),
      'split-shadows',
    ),
    32,
    18,
  );
  /* Shadow tint multiplies: blue picks up the tint, red and green stay. */
  expect(toned[2]).toBeGreaterThan(toned[0]! + 15);
  expect(toned[0]).toBeLessThan(70);
}, 30000);

it('applies an imported .cube LUT at its intensity and cleans up generated cube files', async () => {
  const lut = { id: 'lut_inv', name: 'Invert', path: 'luts/invert.cube', size: 2, sha256: 'a'.repeat(64) };
  const full = pixel(
    await stillFor(
      projectWith({ grade: { lut: { id: 'lut_inv', intensity: 1 } } }, { luts: [lut] }),
      'lut-full',
    ),
    32,
    18,
  );
  /* Inverting grey 100 gives about 152 after 2^3 table interpolation. */
  expect(full[0]).toBeGreaterThan(140);
  expect(full[0]).toBeLessThan(165);
  expect(near(full, [full[0]!, full[0]!, full[0]!], 4)).toBe(true);

  const half = pixel(
    await stillFor(
      projectWith({ grade: { lut: { id: 'lut_inv', intensity: 0.5 } } }, { luts: [lut] }),
      'lut-half',
    ),
    32,
    18,
  );
  expect(half[0]).toBeGreaterThan(full[0]! - 40);
  expect(half[0]).toBeLessThan(full[0]! - 5);
  expect(half[0]).toBeGreaterThan(110);

  /* The renderer's generated `.xuemint/luts/*.cube` files are removed after the still. */
  expect(await readdir(join(dir, '.xuemint', 'luts'))).toEqual([]);
}, 30000);

it('applies vignette, grain, sharpen, blur and glow as spatial effects', async () => {
  const vignette = await stillFor(
    projectWith({ grade: { effects: { vignette: 0.7, grain: 0, glow: 0, glowRadius: 12, sharpen: 0, blur: 0 } } }),
    'vignette',
  );
  const centre = pixel(vignette, 32, 18);
  const corner = pixel(vignette, 1, 1);
  expect(centre[0]).toBeGreaterThan(95);
  expect(corner[0]).toBeLessThan(45);

  const grain = await stillFor(
    projectWith({ grade: { effects: { vignette: 0, grain: 0.8, glow: 0, glowRadius: 12, sharpen: 0, blur: 0 } } }),
    'grain',
  );
  const values: number[] = [];
  for (let y = 0; y < 36; y += 1) for (let x = 0; x < 64; x += 1) values.push(pixel(grain, x, y)[0]!);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  expect(variance).toBeGreaterThan(100);
  expect(mean).toBeGreaterThan(85);
  expect(mean).toBeLessThan(115);

  /* Blur softens the sharp edge; sharpen pushes overshoot around it. */
  const sharpBase = await stillFor(projectWith({ assetKey: 'split' }), 'edge-base');
  expect(pixel(sharpBase, 31, 18)[0]).toBeLessThan(30);
  expect(pixel(sharpBase, 32, 18)[0]).toBeGreaterThan(225);

  const blurred = await stillFor(
    projectWith({ assetKey: 'split', grade: { effects: { vignette: 0, grain: 0, glow: 0, glowRadius: 12, sharpen: 0, blur: 0.5 } } }),
    'edge-blur',
  );
  expect(pixel(blurred, 31, 18)[0]).toBeGreaterThan(35);
  expect(pixel(blurred, 32, 18)[0]).toBeLessThan(220);

  const sharpened = await stillFor(
    projectWith({ assetKey: 'split', grade: { effects: { vignette: 0, grain: 0, glow: 0, glowRadius: 12, sharpen: 1, blur: 0 } } }),
    'edge-sharpen',
  );
  /* Overshoot darkens the left side of the edge and brightens the right side. */
  expect(pixel(sharpened, 31, 18)[0]).toBeLessThan(pixel(sharpBase, 31, 18)[0]!);
  expect(pixel(sharpened, 32, 18)[0]).toBeGreaterThan(pixel(sharpBase, 32, 18)[0]!);

  const plainGlow = await stillFor(projectWith({ assetKey: 'square' }), 'square-base');
  expect(pixel(plainGlow, 20, 18)[0]).toBeLessThan(10);
  const glowing = await stillFor(
    projectWith({ assetKey: 'square', grade: { effects: { vignette: 0, grain: 0, glow: 0.8, glowRadius: 24, sharpen: 0, blur: 0 } } }),
    'glow',
  );
  /* The screened blur lifts the black next to the bright square. */
  expect(pixel(glowing, 20, 18)[0]).toBeGreaterThan(25);
  expect(pixel(glowing, 20, 18)[0]).toBeLessThan(200);
}, 30000);

it('carries the advanced grade into the blend branch', async () => {
  const blended = projectWith(
    { blend: 'screen', grade: { exposure: 1 } },
    {
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            { id: 'clp_bg', assetId: 'ast_grade', start: 0, duration: 1, in: 0 },
            { id: 'clp_fg', assetId: 'ast_grade', start: 0, duration: 1, in: 0, blend: 'screen', grade: { exposure: 1 } },
          ],
        },
      ],
    },
  );
  const graph = compile(blended, { projectDir: dir });
  const blendSegment = graph.filterComplex.split(';').find((segment) => segment.includes('blend=all_mode=screen'));
  expect(blendSegment).toBeDefined();
  expect(graph.filterComplex).toContain('lut3d=');
  const data = await stillFor(blended, 'blend-grade');
  /* Grey 100 screened with its +1 EV version (about 138) lands near 184. */
  const out = pixel(data, 32, 18);
  expect(out[0]).toBeGreaterThan(172);
  expect(out[0]).toBeLessThan(198);
  expect(near(out, [out[0]!, out[1]!, out[2]!], 6)).toBe(true);
}, 30000);
