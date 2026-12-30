import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { gpuComposeGraph, gpuCompositingProblem, probeGpu, renderGpu, renderProject, resolveFfmpeg, type GpuCapabilities } from '../src/index.js';

const W = 64;
const H = 36;

function run(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${bin} ${args.join(' ')} failed: ${stderr.toString('utf8')}`));
      else resolve(stdout);
    });
  });
}

function project(extra: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: 4,
    revision: 0,
    updatedAt: new Date(0).toISOString(),
    id: 'prj_gpu',
    name: 'GPU',
    width: W,
    height: H,
    fps: 10,
    background: '#FF0000',
    assets: [
      { id: 'ast_red', kind: 'image', path: 'assets/red.png', duration: 2, width: W, height: H },
      { id: 'ast_blue', kind: 'image', path: 'assets/blue.png', duration: 2, width: W, height: H },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_red', assetId: 'ast_red', start: 0, duration: 1, in: 0 }],
      },
      {
        id: 'trk_v2',
        kind: 'video',
        clips: [{ id: 'clp_blue', assetId: 'ast_blue', start: 0, duration: 1, in: 0, x: 0.375, y: 0.375, scale: 0.5 }],
      },
    ],
    ...extra,
  });
}

function rgb(buf: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [buf[i]!, buf[i + 1]!, buf[i + 2]!];
}

let dir: string;
let ffmpeg: string;
let caps: GpuCapabilities;
let previousEncoder: string | undefined;

beforeAll(async () => {
  const paths = await resolveFfmpeg();
  ffmpeg = paths.ffmpeg;
  caps = await probeGpu(ffmpeg);
  dir = await mkdtemp(join(tmpdir(), 'xuemint gpu '));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', 'red.png')]);
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=blue:s=${W}x${H}`, '-frames:v', '1', join(dir, 'assets', 'blue.png')]);
  previousEncoder = process.env.XUEMINT_ENCODER;
  process.env.XUEMINT_ENCODER = 'libx264';
});

afterAll(async () => {
  if (previousEncoder === undefined) delete process.env.XUEMINT_ENCODER;
  else process.env.XUEMINT_ENCODER = previousEncoder;
  await rm(dir, { recursive: true, force: true });
});

describe('BM6 GPU acceleration: Vulkan compositing layer', () => {
  it('probes the ffmpeg build for Vulkan compositing filters and encoders', async () => {
    const probed = await probeGpu(ffmpeg);
    expect(probed.hwaccels.length).toBeGreaterThan(0);
    expect(probed.encoders).toContain('libx264');
    expect(probed.vulkan).toBe(probed.hwaccels.includes('vulkan'));
    expect(probed.overlayVulkan).toBe(probed.filters.includes('overlay_vulkan'));
    expect(probed.blendVulkan).toBe(probed.filters.includes('blend_vulkan'));
    expect(probed.compositing).toBe(probed.vulkan && probed.overlayVulkan && probed.blendVulkan);
    expect(probed).toEqual(caps);
  });

  it('accepts flat video/image stacks and refuses features the GPU layer does not cover', () => {
    expect(gpuCompositingProblem(project())).toBeNull();
    expect(gpuCompositingProblem(project({ camera: { enabled: true, rotateY: 20 } }))).toContain('3D');
    const withText = project({
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 1, text: { value: 'Hi' } }] },
      ],
    });
    expect(gpuCompositingProblem(withText)).toContain('Text');
    const withAudio = project();
    withAudio.tracks.push({ id: 'trk_a1', kind: 'audio', clips: [{ id: 'clp_a', assetId: 'ast_red', start: 0, duration: 1 }] } as never);
    expect(gpuCompositingProblem(withAudio)).toContain('Audio');
    const rotated = project();
    rotated.tracks[1]!.clips[0]!.rotation = 15;
    expect(gpuCompositingProblem(rotated)).toContain('Rotation');
    const blended = project();
    blended.tracks[1]!.clips[0]!.blend = 'multiply';
    expect(gpuCompositingProblem(blended)).toContain('blend');
  });

  it('builds a Vulkan filter graph with upload, overlay and blend stages', () => {
    const graph = gpuComposeGraph(project(), { projectDir: dir });
    expect(graph.layers).toBe(2);
    expect(graph.filter).toContain('color=c=0xFF0000');
    expect(graph.filter).toContain('hwupload');
    expect(graph.filter).toContain('overlay_vulkan=x=0:y=0');
    expect(graph.filter).toContain('pad=64:36:8:5:color=black@0');
    expect(graph.filter).toContain('hwdownload,format=rgba[vout]');
    const blended = project();
    blended.tracks[1]!.clips[0]!.x = 0.5;
    blended.tracks[1]!.clips[0]!.y = 0.5;
    blended.tracks[1]!.clips[0]!.scale = 1;
    blended.tracks[1]!.clips[0]!.blend = 'multiply';
    blended.tracks[1]!.clips[0]!.opacity = 0.5;
    const blendGraph = gpuComposeGraph(blended, { projectDir: dir });
    expect(blendGraph.filter).toContain('blend_vulkan=all_mode=multiply:all_opacity=0.5');
  });

  it('composites layers on the GPU and encodes the film', async (ctx) => {
    if (!caps.compositing) {
      ctx.skip();
      return;
    }
    const outPath = join(dir, 'out', 'gpu.mp4');
    const result = await renderGpu(project(), { projectDir: dir, outPath, ffmpegPath: ffmpeg });
    expect(result.layers).toBe(2);
    expect(result.frames).toBe(10);
    const frame = await run(ffmpeg, ['-i', outPath, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
    expect(frame.length).toBe(W * H * 3);
    const inside = rgb(frame, 10, 6);
    expect(inside[2]).toBeGreaterThan(inside[0] + 60);
    const outside = rgb(frame, 60, 30);
    expect(outside[0]).toBeGreaterThan(outside[2] + 60);
  });

  it('renders through renderProject with gpu: true and falls back to the CPU graph for text', async () => {
    const outPath = join(dir, 'out', 'gpu-render.mp4');
    const rendered = await renderProject(project(), { projectDir: dir, outPath, ffmpegPath: ffmpeg, gpu: true });
    expect(rendered.frames).toBe(10);
    const frame = await run(ffmpeg, ['-i', outPath, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', 'pipe:1']);
    expect(rgb(frame, 10, 6)[2]).toBeGreaterThan(rgb(frame, 10, 6)[0] + 60);
    const withText = project({
      tracks: [
        { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 1, text: { value: 'Hi' } }] },
      ],
    });
    const fallbackPath = join(dir, 'out', 'gpu-fallback.mp4');
    const fallback = await renderProject(withText, { projectDir: dir, outPath: fallbackPath, ffmpegPath: ffmpeg, gpu: true });
    expect(fallback.frames).toBe(10);
  });
});
