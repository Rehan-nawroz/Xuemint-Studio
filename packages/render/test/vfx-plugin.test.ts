import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project, type VfxContribution } from '@xuemint/schema';
import {
  assertPluginVfx,
  compile,
  compileKernel,
  emitPluginVfxStack,
  exportStill,
  renderCacheKey,
  renderProject,
  resetEncoderCache,
  resolveFfmpeg,
  substituteVfxGraph,
  type FfmpegPaths,
  type VfxPluginRegistry,
} from '../src/index.js';

function run(bin: string, args: string[]): Promise<{ stdout: Buffer; stderr: Buffer }> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function rgbPixel(file: string, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1',
    '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

const gainVfx: VfxContribution = {
  id: 'red-gain',
  title: 'Red gain',
  description: 'Scales the red channel.',
  category: 'stylize',
  kind: 'ffmpeg',
  params: { gain: { type: 'number', default: 1.5, minimum: 0, maximum: 4 } },
  graph: "{in}format=gbrp,lutrgb=r='clip(val*{gain},0,255)':g='val':b='val',format=rgba{out}",
};

const addRedVfx: VfxContribution = {
  id: 'add-red',
  title: 'Add red',
  description: 'Adds red light to every pixel.',
  category: 'stylize',
  kind: 'kernel',
  params: { amount: { type: 'number', default: 1, minimum: 0, maximum: 2 } },
  source: 'return [clamp(r + p.amount * 100, 0, 255), g, b, a];',
};

const registry: VfxPluginRegistry = {
  'acme.fx/red-gain': gainVfx,
  'acme.fx/add-red': addRedVfx,
};

let paths: FfmpegPaths;
let dir: string;

function makeProject(extra: Partial<Project> = {}): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_vfx1',
    name: 'VFX',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_grey', kind: 'video', path: 'assets/grey.mp4', duration: 1, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_grey', assetId: 'ast_grey', start: 0, duration: 1 }] }],
    ...extra,
  });
}

function withPluginEffects(pluginEffects: Array<{ plugin: string; effect: string; strength?: number; params?: Record<string, number | string | boolean> }>): Project {
  const base = makeProject();
  return parseProject({
    ...base,
    tracks: [
      {
        ...base.tracks[0]!,
        clips: [{ ...base.tracks[0]!.clips[0]!, pluginEffects }],
      },
    ],
  });
}

beforeAll(async () => {
  paths = await resolveFfmpeg();
  resetEncoderCache();
  dir = await mkdtemp(join(tmpdir(), 'xuemint-vfx-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(paths.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x404040:s=320x180:r=10:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    join(dir, 'assets', 'grey.mp4'),
  ]);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('VFX plug-in host', () => {
  it('substitutes graph placeholders and refuses unsafe parameter strings', () => {
    const graph = substituteVfxGraph(gainVfx.graph!, { in: '[p1v]', out: '[out]', tag: 't_', clipStart: 2, params: { gain: 2 } });
    expect(graph).toBe("[p1v]format=gbrp,lutrgb=r='clip(val*2,0,255)':g='val':b='val',format=rgba[out]");
    expect(substituteVfxGraph('{in}hue=b=\'0.5*sin((t-{clipStart})*3)\'{out}', { in: '[a]', out: '[b]', tag: 't_', clipStart: 1.5, params: {} })).toBe(
      "[a]hue=b='0.5*sin((t-1.5)*3)'[b]",
    );
    expect(() => substituteVfxGraph('{in}drawtext=text={label}{out}', { in: '[a]', out: '[b]', tag: 't_', clipStart: 0, params: { label: 'a;b' } })).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGS' }),
    );
    expect(() => substituteVfxGraph('{in}scale={size}{out}', { in: '[a]', out: '[b]', tag: 't_', clipStart: 0, params: {} })).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGS' }),
    );
  });

  it('emits ffmpeg plugin segments after the built-in VFX stack and skips kernel effects', () => {
    const segments: string[] = [];
    const out = emitPluginVfxStack(
      [
        { plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 2 } },
        { plugin: 'acme.fx', effect: 'add-red', strength: 1, params: {} },
      ],
      registry,
      '[p1v]',
      'p1',
      0,
      segments,
    );
    expect(out).toBe('[vfxp_p1_0]');
    expect(segments).toEqual(["[p1v]format=gbrp,lutrgb=r='clip(val*2,0,255)':g='val':b='val',format=rgba[vfxp_p1_0]"]);
    const empty: string[] = [];
    expect(emitPluginVfxStack([{ plugin: 'acme.fx', effect: 'add-red', strength: 1, params: {} }], registry, '[p1v]', 'p1', 0, empty)).toBe('[p1v]');
    expect(empty).toEqual([]);
  });

  it('compiles a sandboxed kernel and runs it over a frame', () => {
    const kernel = compileKernel(addRedVfx.source!);
    const frame = new Uint8ClampedArray([64, 64, 64, 255, 200, 10, 20, 128]);
    kernel.run(frame, 2, 1, 0, { amount: 1 });
    expect([...frame]).toEqual([164, 64, 64, 255, 255, 10, 20, 128]);
    expect(() => compileKernel('return [process.env.X, g, b, a];')).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
    const broken = compileKernel('return [nope(), g, b, a];');
    expect(() => broken.run(new Uint8ClampedArray([1, 2, 3, 4]), 1, 1, 0, {})).toThrowError(expect.objectContaining({ code: 'RENDER_FAILED' }));
  });

  it('refuses missing plugins, invalid parameters and kernel effects on non-media clips', () => {
    const missing = withPluginEffects([{ plugin: 'acme.fx', effect: 'ghost' }]);
    expect(() => assertPluginVfx(missing, registry)).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
    expect(() => assertPluginVfx(missing, registry)).toThrowError(/not installed or not enabled/);
    const badParam = withPluginEffects([{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 99 } }]);
    expect(() => assertPluginVfx(badParam, registry)).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
    expect(() => assertPluginVfx(badParam, registry)).toThrowError(/must be at most 4/);
    const text = parseProject({
      ...makeProject(),
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [{ id: 'clp_t', start: 0, duration: 1, text: { value: 'Hi' }, pluginEffects: [{ plugin: 'acme.fx', effect: 'add-red' }] }],
        },
      ],
    });
    expect(() => assertPluginVfx(text, registry)).toThrowError(/applies to video and image clips/);
    expect(() => assertPluginVfx(withPluginEffects([{ plugin: 'acme.fx', effect: 'red-gain' }]), registry)).not.toThrow();
  });

  it('compiles the ffmpeg fragment into the clip graph', () => {
    const project = withPluginEffects([{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }]);
    const graph = compile(project, { projectDir: dir, vfxPlugins: registry });
    expect(graph.filterComplex).toContain("lutrgb=r='clip(val*2,0,255)'");
    const plain = compile(makeProject(), { projectDir: dir, vfxPlugins: registry });
    expect(plain.filterComplex).not.toContain('lutrgb');
  });

  it('renders an ffmpeg fragment effect and a kernel effect into stills and films', async () => {
    const plain = makeProject();
    const plainStill = join(dir, 'plain.png');
    await exportStill(plain, { projectDir: dir, outPath: plainStill, at: 0.5 });
    expect(await rgbPixel(plainStill, 160, 90)).toEqual([64, 64, 64]);

    const fragment = withPluginEffects([{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }]);
    const fragmentStill = join(dir, 'fragment.png');
    await exportStill(fragment, { projectDir: dir, outPath: fragmentStill, at: 0.5, vfxPlugins: registry });
    const [fr, fg, fb] = await rgbPixel(fragmentStill, 160, 90);
    expect(fr).toBeGreaterThan(120);
    expect(fr).toBeLessThan(136);
    expect(fg).toBeLessThan(72);
    expect(fb).toBeLessThan(72);

    const kernel = withPluginEffects([{ plugin: 'acme.fx', effect: 'add-red', params: { amount: 1 } }]);
    const kernelStill = join(dir, 'kernel.png');
    await exportStill(kernel, { projectDir: dir, outPath: kernelStill, at: 0.5, vfxPlugins: registry });
    const [kr, kg, kb] = await rgbPixel(kernelStill, 160, 90);
    expect(kr).toBeGreaterThan(156);
    expect(kr).toBeLessThan(172);
    expect(kg).toBeLessThan(72);
    expect(kb).toBeLessThan(72);

    const both = withPluginEffects([
      { plugin: 'acme.fx', effect: 'add-red', params: { amount: 1 } },
      { plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } },
    ]);
    const filmOut = join(dir, 'both.mp4');
    const rendered = await renderProject(both, { projectDir: dir, outPath: filmOut, vfxPlugins: registry });
    expect(rendered.frames).toBe(10);
    const frame = join(dir, 'both-frame.png');
    await run(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', filmOut, '-frames:v', '1', frame]);
    const [br, bg, bb] = await rgbPixel(frame, 160, 90);
    expect(br).toBeGreaterThan(200);
    expect(bg).toBeLessThan(72);
    expect(bb).toBeLessThan(72);

    await expect(renderProject(both, { projectDir: dir, outPath: join(dir, 'missing.mp4') })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  }, 120_000);

  it('changes the render cache key when a plugin contribution changes', async () => {
    const project = withPluginEffects([{ plugin: 'acme.fx', effect: 'red-gain', params: { gain: 2 } }]);
    const input = { format: 'h264' as const, alpha: false, sampleRate: 48000, encoder: 'libx264', proxies: false };
    const first = await renderCacheKey(project, dir, { ...input, vfx: registry });
    const same = await renderCacheKey(project, dir, { ...input, vfx: registry });
    expect(same).toBe(first);
    const updated = await renderCacheKey(project, dir, {
      ...input,
      vfx: { ...registry, 'acme.fx/red-gain': { ...gainVfx, graph: "{in}format=gbrp,lutrgb=r='clip(val*{gain}*0.5,0,255)':g='val':b='val',format=rgba{out}" } },
    });
    expect(updated).not.toBe(first);
  });
});
