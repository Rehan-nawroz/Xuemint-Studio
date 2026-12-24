import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { resolveFfmpeg } from '@xuemint/render';
import { parseProject, serializeProject, XuemintError } from '@xuemint/schema';
import type { MotionBridge, MotionRenderResult, MotionWorkspace, MotionStillResult } from '@xuemint/motion';
import { motionTools } from '../src/motion.js';
import { buildTools, type ToolDeps, type ToolResult } from '../src/tools.js';

const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180 });

let root: string;
let dir: string;

const document = (revision = 0) =>
  parseProject({
    schemaVersion: 1,
    id: 'prj_test',
    name: 'Test film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 4, in: 0, speed: 1, volume: 1, text: null },
        ],
      },
    ],
    assets: [{ id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180 }],
    revision,
    updatedAt: new Date(0).toISOString(),
  });

async function writeProject(path: string): Promise<void> {
  await mkdir(join(path, 'assets'), { recursive: true });
  await writeFile(join(path, 'assets', 'ast_a.mp4'), 'not real media');
  await writeFile(join(path, 'project.json'), serializeProject(document()));
}

/** A tiny real mp4, so film_inspect has something to decode and measure. */
async function makeClip(path: string): Promise<void> {
  const { ffmpeg } = await resolveFfmpeg();
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-pix_fmt', 'yuv420p', path];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', (chunk: Buffer) => {
      error += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(error))));
  });
}

/**
 * A bridge that answers every call without a browser: it writes files where the renderer would,
 * so the import, timeline and staging steps can be tested on their own and the call shapes recorded.
 */
function stubBridge(): MotionBridge & {
  rendered: string[];
  edits: Array<{ id: string; count: number }>;
  removed: Array<{ id: string; deleteScene?: boolean }>;
  stills: Array<{ composition: string; frames?: number[]; times?: number[] }>;
} {
  const rendered: string[] = [];
  const edits: Array<{ id: string; count: number }> = [];
  const removed: Array<{ id: string; deleteScene?: boolean }> = [];
  const stills: Array<{ composition: string; frames?: number[]; times?: number[] }> = [];
  const workspace = (motionDir: string): MotionWorkspace => ({
    dir: motionDir,
    compositions: [
      {
        id: 'title',
        src: 'scenes/Title.tsx',
        export: 'TitleScene',
        width: 320,
        height: 180,
        fps: 10,
        durationInFrames: 50,
        seconds: 5,
        scene: 'present',
      },
    ],
  });
  return {
    rendered,
    edits,
    removed,
    stills,
    async scaffold(motionDir) {
      return workspace(motionDir);
    },
    async writeComposition(motionDir) {
      return workspace(motionDir);
    },
    async editComposition(motionDir, options) {
      edits.push({ id: options.id, count: options.edits.length });
      return workspace(motionDir);
    },
    async removeComposition(motionDir, options) {
      removed.push({ id: options.id, ...(options.deleteScene === undefined ? {} : { deleteScene: options.deleteScene }) });
      return { dir: motionDir, compositions: [] };
    },
    async listCompositions(motionDir) {
      return workspace(motionDir);
    },
    async renderComposition(motionDir, options): Promise<MotionRenderResult> {
      rendered.push(options.composition);
      const outPath = options.outPath ?? join(motionDir, 'out', `${options.composition}.mp4`);
      await mkdir(join(outPath, '..'), { recursive: true });
      await writeFile(outPath, 'not a real mp4');
      const scale = options.scale ?? 1;
      return {
        outPath,
        composition: options.composition,
        width: Math.round(320 * scale),
        height: Math.round(180 * scale),
        compositionWidth: 320,
        compositionHeight: 180,
        scale,
        fps: 10,
        frames: 50,
        duration: 5,
      };
    },
    async renderStills(motionDir, options): Promise<MotionStillResult> {
      stills.push({
        composition: options.composition,
        ...(options.frames === undefined ? {} : { frames: options.frames }),
        ...(options.times === undefined ? {} : { times: options.times }),
      });
      const outDir = options.outDir ?? join(motionDir, 'out', 'stills');
      await mkdir(outDir, { recursive: true });
      const frames = [...(options.frames ?? []), ...(options.times ?? []).map((time) => Math.round(time * 10))];
      const ext = options.format === 'jpeg' ? 'jpg' : (options.format ?? 'png');
      const list = [];
      for (const frame of frames) {
        const outPath = join(outDir, `${options.composition}-f${String(frame).padStart(4, '0')}.${ext}`);
        await writeFile(outPath, 'fake image bytes');
        list.push({ frame, time: frame / 10, outPath, width: 320, height: 180 });
      }
      return { composition: options.composition, format: options.format ?? 'png', width: 320, height: 180, scale: options.scale ?? 1, stills: list };
    },
  };
}

function deps(bridge: MotionBridge): ToolDeps {
  return {
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: async () => ({ outPath: '', duration: 0, frames: 0 }),
    motion: bridge,
  };
}

async function call(bridge: MotionBridge, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const tool = motionTools(deps(bridge)).find((candidate) => candidate.name === name)!;
  return tool.run(args);
}

function data(result: ToolResult): Record<string, unknown> {
  if (!result.ok) throw new Error(`tool failed: ${result.code} ${result.message}`);
  return result.data as Record<string, unknown>;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-motion-tools-'));
  dir = join(root, 'project');
  await mkdir(dir, { recursive: true });
  await writeProject(dir);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('motion tools', () => {
  it('offers nine tools, and only the read tools are reads', () => {
    const tools = motionTools(deps(stubBridge()));
    expect(tools.map((tool) => tool.name)).toEqual([
      'motion_init',
      'motion_write',
      'motion_list',
      'motion_remove',
      'motion_stage',
      'motion_still',
      'motion_score',
      'motion_render',
      'film_inspect',
    ]);
    expect(
      tools
        .filter((tool) => tool.annotations.readOnlyHint === true)
        .map((tool) => tool.name)
        .sort(),
    ).toEqual(['film_inspect', 'motion_list', 'motion_still']);
    expect(tools.find((tool) => tool.name === 'motion_stage')?.annotations.idempotentHint).toBe(true);
    expect(tools.find((tool) => tool.name === 'motion_remove')?.annotations.destructiveHint).toBe(true);
  });

  it('joins the same tool list as everything else', async () => {
    const tools = await buildTools(deps(stubBridge()));
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('motion_render');
    expect(names).toContain('motion_score');
    expect(names).toContain('film_inspect');
    expect(names).toContain('project_apply');
  });

  it('scaffolds and reports the workspace with its real length in seconds', async () => {
    const result = await call(stubBridge(), 'motion_init', { project: dir });
    const workspace = data(result).workspace as MotionWorkspace;
    expect(workspace.compositions[0]).toMatchObject({ id: 'title', seconds: 5 });
    expect(typeof data(result).timeline).toBe('string');
  });

  it('writes a composition and answers with the manifest it now has', async () => {
    const result = await call(stubBridge(), 'motion_write', {
      project: dir,
      composition: 'title',
      code: 'export const TitleScene = () => null;',
    });
    expect((data(result).workspace as MotionWorkspace).compositions[0]!.id).toBe('title');
  });

  it('patches an existing composition through edits without resending the file', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_write', {
      project: dir,
      composition: 'title',
      edits: [
        { find: 'Old title', replace: 'New title' },
        { find: 'a', replace: 'b', all: true },
      ],
    });
    expect(result.ok).toBe(true);
    expect(bridge.edits).toEqual([{ id: 'title', count: 2 }]);
  });

  it('refuses code and edits together, or neither, as a coded failure', async () => {
    const both = await call(stubBridge(), 'motion_write', {
      project: dir,
      composition: 'title',
      code: 'export const TitleScene = () => null;',
      edits: [{ find: 'a', replace: 'b' }],
    });
    expect(both).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const neither = await call(stubBridge(), 'motion_write', { project: dir, composition: 'title' });
    expect(neither).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('removes a composition from the manifest and passes deleteScene through', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_remove', { project: dir, composition: 'draft', deleteScene: true });
    expect(result.ok).toBe(true);
    expect((data(result).workspace as MotionWorkspace).compositions).toEqual([]);
    expect(bridge.removed).toEqual([{ id: 'draft', deleteScene: true }]);
  });

  it('lists without changing the revision', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_list', { project: dir });
    expect(result.revision).toBe(0);
  });

  it('renders stills for frames and timestamps and reports project-relative paths', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_still', {
      project: dir,
      composition: 'title',
      times: [0.5, 2],
      frames: [0],
      format: 'jpeg',
    });
    expect(result.ok).toBe(true);
    const output = data(result) as {
      format: string;
      stills: Array<{ frame: number; time: number; file: string; width: number; height: number }>;
    };
    expect(output.format).toBe('jpeg');
    expect(output.stills.map((still) => still.frame)).toEqual([0, 5, 20]);
    expect(output.stills[0]!.file).toMatch(/^motion\/out\/stills\/title-f0000\.jpg$/);
    await expect(stat(join(dir, output.stills[0]!.file))).resolves.toMatchObject({ size: expect.any(Number) });
    expect(bridge.stills).toEqual([{ composition: 'title', frames: [0], times: [0.5, 2] }]);
  });

  it('refuses a still request with no frames or times and a still outDir that escapes the project', async () => {
    const empty = await call(stubBridge(), 'motion_still', { project: dir, composition: 'title' });
    expect(empty).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const escape = await call(stubBridge(), 'motion_still', { project: dir, composition: 'title', frames: [0], outDir: '../outside' });
    expect(escape).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });
});

describe('motion_stage asset staging', () => {
  it('stages a project asset into the motion public clips folder with the source extension', async () => {
    const result = await call(stubBridge(), 'motion_stage', {
      project: dir,
      assetId: 'ast_a',
      name: 'recorded-search',
    });

    expect(result.revision).toBe(0);
    expect(data(result)).toMatchObject({
      publicPath: 'clips/recorded-search.mp4',
      assetId: 'ast_a',
      kind: 'video',
      seconds: 10,
    });
    const staged = await readFile(join(dir, 'motion', 'public', 'clips', 'recorded-search.mp4'), 'utf8');
    expect(staged).toBe('not real media');
  });

  it('derives the staged file name from the asset id when no name is given and is safe to repeat', async () => {
    const bridge = stubBridge();
    const first = await call(bridge, 'motion_stage', { project: dir, assetId: 'ast_a' });
    const second = await call(bridge, 'motion_stage', { project: dir, assetId: 'ast_a' });

    expect(data(first).publicPath).toBe('clips/ast_a.mp4');
    expect(data(second).publicPath).toBe('clips/ast_a.mp4');
    const staged = await readFile(join(dir, 'motion', 'public', 'clips', 'ast_a.mp4'), 'utf8');
    expect(staged).toBe('not real media');
  });

  it('sanitises a staged name and keeps the source extension exactly once', async () => {
    const result = await call(stubBridge(), 'motion_stage', {
      project: dir,
      assetId: 'ast_a',
      name: '../..//My Clip!.mp4',
    });

    expect(data(result).publicPath).toBe('clips/My-Clip-.mp4');
    const staged = await readFile(join(dir, 'motion', 'public', 'clips', 'My-Clip-.mp4'), 'utf8');
    expect(staged).toBe('not real media');
  });

  it('stages any file by path with a destination name and folder, including subfolders in the name', async () => {
    const brand = join(root, 'brand-kit');
    await mkdir(brand, { recursive: true });
    await writeFile(join(brand, 'logo.png'), 'png bytes');
    await writeFile(join(dir, 'song.wav'), 'wav bytes');

    const byAbsolute = await call(stubBridge(), 'motion_stage', { project: dir, path: join(brand, 'logo.png'), name: 'brand/logo' });
    expect(data(byAbsolute)).toMatchObject({ publicPath: 'brand/logo.png', folder: 'brand', name: 'logo.png', kind: 'image' });
    await expect(readFile(join(dir, 'motion', 'public', 'brand', 'logo.png'), 'utf8')).resolves.toBe('png bytes');

    const byRelative = await call(stubBridge(), 'motion_stage', { project: dir, path: 'song.wav', name: 'song.wav', folder: 'audio' });
    expect(data(byRelative)).toMatchObject({ publicPath: 'audio/song.wav', kind: 'audio' });
    await expect(readFile(join(dir, 'motion', 'public', 'audio', 'song.wav'), 'utf8')).resolves.toBe('wav bytes');
    expect(byRelative.revision).toBe(0);
  });

  it('resolves a relative path against the working directory when it is not inside the project', async () => {
    const workspace = join(root, 'workspace');
    await mkdir(join(workspace, 'design'), { recursive: true });
    await writeFile(join(workspace, 'design', 'mark.svg'), '<svg/>');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(workspace);
    try {
      const result = await call(stubBridge(), 'motion_stage', {
        project: dir,
        path: 'design/mark.svg',
        name: 'brand/mark.svg',
      });
      expect(data(result)).toMatchObject({ publicPath: 'brand/mark.svg', kind: 'image' });
      await expect(readFile(join(dir, 'motion', 'public', 'brand', 'mark.svg'), 'utf8')).resolves.toBe('<svg/>');
    } finally {
      cwd.mockRestore();
    }
  });

  it('names every checked location when a relative path exists in neither place', async () => {
    const workspace = join(root, 'workspace');
    await mkdir(workspace, { recursive: true });
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(workspace);
    try {
      const result = await call(stubBridge(), 'motion_stage', { project: dir, path: 'missing/thing.png' });
      expect(result).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
      if (!result.ok) {
        expect(result.message).toContain(join(dir, 'missing', 'thing.png'));
        expect(result.message).toContain(join(workspace, 'missing', 'thing.png'));
      }
    } finally {
      cwd.mockRestore();
    }
  });

  it('keeps a staged destination inside motion/public even with hostile folder or name values', async () => {
    const result = await call(stubBridge(), 'motion_stage', {
      project: dir,
      assetId: 'ast_a',
      name: '../../escape.mp4',
      folder: '../..',
    });
    const output = data(result) as { publicPath: string };
    expect(output.publicPath).toBe('clips/escape.mp4');
    await expect(stat(join(dir, 'motion', 'public', 'clips', 'escape.mp4'))).resolves.toMatchObject({ size: expect.any(Number) });
  });

  it('refuses secret and credential files by path', async () => {
    await writeFile(join(dir, '.env'), 'SECRET=1');
    await writeFile(join(dir, 'id_rsa'), 'key');
    await writeFile(join(dir, 'server.pem'), 'cert');
    await mkdir(join(dir, '.ssh'), { recursive: true });
    await writeFile(join(dir, '.ssh', 'config'), 'host');
    for (const path of ['.env', '.env.local', 'id_rsa', 'server.pem', '.ssh/config']) {
      const result = await call(stubBridge(), 'motion_stage', { project: dir, path });
      expect(result, path).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    }
  });

  it('answers a missing path or asset with a coded failure', async () => {
    const missingPath = await call(stubBridge(), 'motion_stage', { project: dir, path: 'nope/nothing.png' });
    expect(missingPath).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
    const missingAsset = await call(stubBridge(), 'motion_stage', { project: dir, assetId: 'ast_missing' });
    expect(missingAsset).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
    if (!missingAsset.ok) {
      expect(missingAsset.message).toContain('ast_missing');
      expect(missingAsset.message).toContain('ast_a');
    }
    const both = await call(stubBridge(), 'motion_stage', { project: dir, assetId: 'ast_a', path: 'assets/ast_a.mp4' });
    expect(both).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const neither = await call(stubBridge(), 'motion_stage', { project: dir });
    expect(neither).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('refuses an asset whose path leaves the project', async () => {
    await writeFile(
      join(dir, 'project.json'),
      serializeProject({
        ...document(),
        assets: [{ id: 'ast_out', kind: 'video', path: '../outside.mp4', duration: 10, width: 320, height: 180 }],
      }),
    );
    const result = await call(stubBridge(), 'motion_stage', { project: dir, assetId: 'ast_out' });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });
});

describe('motion_render', () => {
  it('renders, imports the mp4 as an asset, and drops it at the end of the video track', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title' });

    expect(bridge.rendered).toEqual(['title']);
    const output = data(result);
    expect(output).toMatchObject({ trackId: 'trk_v1', start: 4, placed: true });

    const store = await ProjectStore.open(dir, { probe: stubProbe });
    try {
      const project = store.read();
      const clip = project.tracks[0]!.clips.find((candidate) => candidate.start === 4);
      expect(clip).toMatchObject({ duration: 5 });
      expect(project.assets.length).toBe(2);
    } finally {
      await store.close();
    }
  });

  it('reports the actual output size when scaled, next to the composition size', async () => {
    const result = await call(stubBridge(), 'motion_render', { project: dir, composition: 'title', scale: 0.5 });
    expect(data(result).rendered).toMatchObject({
      width: 160,
      height: 90,
      compositionWidth: 320,
      compositionHeight: 180,
      scale: 0.5,
      file: 'motion/out/title.mp4',
    });
  });

  it('renders only with place: false — no import, no timeline change, revision unchanged', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title', place: false });

    expect(result.ok).toBe(true);
    expect(result.revision).toBe(0);
    const output = data(result);
    expect(output).not.toHaveProperty('trackId');
    expect(output).not.toHaveProperty('assetId');
    expect(output).toMatchObject({ placed: false });

    const store = await ProjectStore.open(dir, { probe: stubProbe });
    try {
      const project = store.read();
      expect(project.tracks[0]!.clips).toHaveLength(1);
      expect(project.assets).toHaveLength(1);
      expect(project.revision).toBe(0);
    } finally {
      await store.close();
    }
  });

  it('imports without placing when place is false and importAsset is true', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title', place: false, importAsset: true });

    const output = data(result);
    expect(output).toMatchObject({ placed: false });
    expect(output).not.toHaveProperty('trackId');
    expect(typeof output.assetId).toBe('string');
    expect(result.revision).toBe(1);

    const store = await ProjectStore.open(dir, { probe: stubProbe });
    try {
      const project = store.read();
      expect(project.tracks[0]!.clips).toHaveLength(1);
      expect(project.assets).toHaveLength(2);
    } finally {
      await store.close();
    }
  });

  it('refuses a placed render that opts out of importing', async () => {
    const result = await call(stubBridge(), 'motion_render', { project: dir, composition: 'title', importAsset: false });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('sends per-render props to the renderer and keeps the manifest defaults alone', async () => {
    const bridge = stubBridge();
    let seen: Record<string, unknown> | undefined;
    const spying: MotionBridge = {
      ...bridge,
      async renderComposition(motionDir, options) {
        seen = options.inputProps;
        return bridge.renderComposition(motionDir, options);
      },
    };
    await call(spying, 'motion_render', { project: dir, composition: 'title', props: { title: 'Tonight' } });
    expect(seen).toEqual({ title: 'Tonight' });
  });

  it('does not call its own import stale: the revision the caller read still holds', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title', baseRevision: 0 });

    expect(result.ok).toBe(true);
    /* The import is one revision and the clip another; neither is someone else's change. */
    expect(result.revision).toBe(2);
  });

  it('still refuses a caller that read an older revision', async () => {
    const bridge = stubBridge();
    await call(bridge, 'motion_render', { project: dir, composition: 'title', baseRevision: 0 });

    const stale = await call(bridge, 'motion_render', { project: dir, composition: 'title', baseRevision: 0 });
    expect(stale).toMatchObject({ ok: false, code: 'STALE_REVISION' });
  });

  it('passes a bridge failure through as a coded answer rather than throwing', async () => {
    const throwing: MotionBridge = {
      ...stubBridge(),
      async renderComposition() {
        throw new XuemintError('INVALID_ARGS', 'No composition named "nope". Available: title.', {});
      },
    };
    const result = await call(throwing, 'motion_render', { project: dir, composition: 'nope' });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('refuses a track that is not in the project', async () => {
    const result = await call(stubBridge(), 'motion_render', { project: dir, composition: 'title', trackId: 'trk_missing' });
    expect(result).toMatchObject({ ok: false, code: 'TRACK_NOT_FOUND' });
  });
});

describe('motion_score and film_inspect', () => {
  it('synthesizes a score, imports the WAV, and stages it under motion/public/audio', async () => {
    const result = await call(stubBridge(), 'motion_score', {
      project: dir,
      duration: 3,
      bpm: 116,
      key: 'D',
      mood: 'kinetic-groove',
      cues: [{ at: 0.5, kind: 'drop' }, { at: 2.0, kind: 'chime' }],
      name: 'promo-score.wav',
    });
    expect(result.ok).toBe(true);
    const output = data(result) as Record<string, unknown>;
    expect(output.assetId).toMatch(/^ast_/);
    expect(output.publicPath).toBe('audio/promo-score.wav');
    expect(output.cueCount).toBe(2);
    expect(Number(output.peakDbfs)).toBeLessThanOrEqual(-1.2);
    await expect(stat(join(dir, 'motion', 'public', 'audio', 'promo-score.wav'))).resolves.toMatchObject({ size: expect.any(Number) });
  });

  it('inspects a rendered video, measures frames, writes a contact sheet, and flags missing audio', async () => {
    await mkdir(join(dir, 'out'), { recursive: true });
    const clipPath = join(dir, 'out', 'sample.mp4');
    await makeClip(clipPath);

    const result = await call(stubBridge(), 'film_inspect', { project: dir, file: 'out/sample.mp4', times: [0.04, 0.5, 0.9] });
    expect(result.ok).toBe(true);
    const output = data(result) as {
      decodeOk: boolean;
      width: number;
      height: number;
      audio: { present: boolean };
      frames: Array<{ looksBlank: boolean; contrast: number }>;
      warnings: string[];
      sheetPath: string | null;
    };
    expect(output.decodeOk).toBe(true);
    expect(output.width).toBe(320);
    expect(output.height).toBe(180);
    expect(output.audio.present).toBe(false);
    expect(output.frames[0]?.looksBlank).toBe(false);
    expect(output.warnings.some((w) => w.includes('No audio stream'))).toBe(true);
    expect(output.sheetPath).toBe('out/inspect-sheet.png');
    await expect(stat(join(dir, 'out', 'inspect-sheet.png'))).resolves.toMatchObject({ size: expect.any(Number) });
  }, 20000);

  it('writes the film_inspect contact sheet to sheetPath and refuses escapes', async () => {
    await mkdir(join(dir, 'out'), { recursive: true });
    await makeClip(join(dir, 'out', 'sample.mp4'));

    const custom = await call(stubBridge(), 'film_inspect', {
      project: dir,
      file: 'out/sample.mp4',
      times: [0.04, 0.5, 0.9],
      sheetPath: 'out/sheets/custom-sheet.png',
    });
    expect(custom.ok).toBe(true);
    expect((data(custom) as { sheetPath: string | null }).sheetPath).toBe('out/sheets/custom-sheet.png');
    await expect(stat(join(dir, 'out', 'sheets', 'custom-sheet.png'))).resolves.toMatchObject({ size: expect.any(Number) });
    await expect(stat(join(dir, 'out', 'inspect-sheet.png'))).rejects.toThrow();

    const escape = await call(stubBridge(), 'film_inspect', {
      project: dir,
      file: 'out/sample.mp4',
      sheetPath: '../escape.png',
    });
    expect(escape).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const off = await call(stubBridge(), 'film_inspect', { project: dir, file: 'out/sample.mp4', sheet: false });
    expect(off.ok).toBe(true);
    expect((data(off) as { sheetPath: string | null }).sheetPath).toBeNull();
  }, 30000);

  it('refuses film_inspect paths that escape the project or name a missing file', async () => {
    const escape = await call(stubBridge(), 'film_inspect', { project: dir, file: '../outside.mp4' });
    expect(escape).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const missing = await call(stubBridge(), 'film_inspect', { project: dir, file: 'out/nope.mp4' });
    expect(missing).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
  });
});
