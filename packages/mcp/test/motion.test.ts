import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '@xuemint/core';
import { parseProject, serializeProject, XuemintError } from '@xuemint/schema';
import type { MotionBridge, MotionRenderResult, MotionWorkspace } from '@xuemint/motion';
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

/**
 * A bridge that answers the four calls without a browser: it writes a file where the renderer
 * would, so the import and the timeline step can be tested on their own.
 */
function stubBridge(): MotionBridge & { rendered: string[] } {
  const rendered: string[] = [];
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
    async scaffold(motionDir) {
      return workspace(motionDir);
    },
    async writeComposition(motionDir) {
      return workspace(motionDir);
    },
    async listCompositions(motionDir) {
      return workspace(motionDir);
    },
    async renderComposition(motionDir, options): Promise<MotionRenderResult> {
      rendered.push(options.composition);
      const outPath = options.outPath ?? join(motionDir, 'out', `${options.composition}.mp4`);
      await mkdir(join(outPath, '..'), { recursive: true });
      await writeFile(outPath, 'not a real mp4');
      return { outPath, composition: options.composition, width: 320, height: 180, fps: 10, frames: 50, duration: 5 };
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
  it('offers five tools, and only the list is a read', () => {
    const tools = motionTools(deps(stubBridge()));
    expect(tools.map((tool) => tool.name)).toEqual(['motion_init', 'motion_write', 'motion_list', 'motion_stage', 'motion_render']);
    expect(tools.filter((tool) => tool.annotations.readOnlyHint === true).map((tool) => tool.name)).toEqual(['motion_list']);
    expect(tools.every((tool) => tool.annotations.destructiveHint !== true)).toBe(true);
    expect(tools.find((tool) => tool.name === 'motion_stage')?.annotations.idempotentHint).toBe(true);
  });

  it('joins the same tool list as everything else', async () => {
    const tools = await buildTools(deps(stubBridge()));
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('motion_render');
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

  it('lists without changing the revision', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_list', { project: dir });
    expect(result.revision).toBe(0);
  });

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

  it('answers a missing asset with a coded failure and names what is available', async () => {
    const result = await call(stubBridge(), 'motion_stage', { project: dir, assetId: 'ast_missing' });
    expect(result).toMatchObject({ ok: false, code: 'ASSET_NOT_FOUND' });
    if (!result.ok) {
      expect(result.message).toContain('ast_missing');
      expect(result.message).toContain('ast_a');
    }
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

  it('renders, imports the mp4 as an asset, and drops it at the end of the video track', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title' });

    expect(bridge.rendered).toEqual(['title']);
    const output = data(result);
    expect(output).toMatchObject({ trackId: 'trk_v1', start: 4 });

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

  it('imports without placing when place is false', async () => {
    const bridge = stubBridge();
    const result = await call(bridge, 'motion_render', { project: dir, composition: 'title', place: false });

    expect(data(result)).not.toHaveProperty('trackId');
    const store = await ProjectStore.open(dir, { probe: stubProbe });
    try {
      expect(store.read().tracks[0]!.clips).toHaveLength(1);
    } finally {
      await store.close();
    }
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