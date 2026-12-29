import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetProbe } from '@xuemint/schema';
import {
  ProjectStore,
  createProjectAt,
  describeControlCommand,
  listControlCommands,
  runControlCommand,
} from '../src/index.js';

const stubProbe = async (_file: string): Promise<AssetProbe> => ({
  kind: 'video',
  duration: 4,
  width: 320,
  height: 180,
  fps: 30,
  hasAudio: false,
});

let root: string;
let dir: string;
let store: ProjectStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-control-rank7-'));
  dir = join(root, 'film');
  await createProjectAt(dir, { name: 'Demo', width: 320, height: 180, fps: 10 });
  store = await ProjectStore.open(dir, { probe: stubProbe });
});

afterEach(async () => {
  await store.close();
  await rm(root, { recursive: true, force: true });
});

describe('task 55 rank 7 command catalog additions', () => {
  it('lists and describes the EffectCraft-style stable ids', () => {
    const ids = listControlCommands().map((command) => command.id);
    expect(ids).toContain('layer.newSolid');
    expect(ids).toContain('prop.set');
    expect(ids).toContain('keys.easyEase');
    const described = describeControlCommand('prop.set');
    expect(described?.command.id).toBe('prop.set');
    const schema = described!.schema as {
      properties: Record<string, { type?: string; description?: string }>;
      required: string[];
    };
    expect(schema.required).toEqual(['clipId', 'property', 'value']);
    expect(schema.properties.value?.description).toContain('[x, y]');
    expect(schema.properties.value?.type).toBeUndefined();
  });

  it('places a solid colour layer and returns its id', async () => {
    const created = await runControlCommand(store, 'layer.newSolid', { color: '#3366FF', at: 1, duration: 2.5 });
    expect(created.ops).toBe(2);
    const layer = created.result as { layer: string };
    expect(layer.layer).toMatch(/^clp_/);
    const track = created.project.tracks[0]!;
    expect(track.kind).toBe('video');
    const clip = track.clips[0]!;
    expect(clip.id).toBe(layer.layer);
    expect(clip.start).toBe(1);
    expect(clip.duration).toBe(2.5);
    expect(clip.shape?.shapes[0]?.kind).toBe('rect');
    expect(clip.shape?.shapes[0]?.fill?.color).toBe('#3366ff');

    const reused = await runControlCommand(store, 'layer.newSolid', { color: '#000000' });
    expect(reused.ops).toBe(1);
    expect(reused.project.tracks).toHaveLength(1);
    expect(reused.project.tracks[0]!.clips).toHaveLength(2);

    await expect(runControlCommand(store, 'layer.newSolid', { color: 'red' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'layer.newSolid', { trackId: 'trk_nope' })).rejects.toMatchObject({ code: 'TRACK_NOT_FOUND' });
  });

  it('sets transform properties through prop.set', async () => {
    const created = await runControlCommand(store, 'layer.newSolid', {});
    const clipId = (created.result as { layer: string }).layer;
    const moved = await runControlCommand(store, 'prop.set', { clipId, property: 'position', value: [0.25, 0.75] });
    expect(moved.result).toEqual({ clipId, property: 'position', value: [0.25, 0.75] });
    const scaled = await runControlCommand(store, 'prop.set', { clipId, property: 'scale', value: 1.5 });
    expect(scaled.result).toEqual({ clipId, property: 'scale', value: 1.5 });
    const opacity = await runControlCommand(store, 'prop.set', { clipId, property: 'opacity', value: 0.5 });
    const clip = opacity.project.tracks[0]!.clips[0]!;
    expect(clip.x).toBe(0.25);
    expect(clip.y).toBe(0.75);
    expect(clip.scale).toBe(1.5);
    expect(clip.opacity).toBe(0.5);

    await expect(runControlCommand(store, 'prop.set', { clipId, property: 'position', value: 1 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'prop.set', { clipId, property: 'nope', value: 1 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'prop.set', { clipId, property: 'opacity', value: 2 })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('eases keyframes through keys.easyEase, all or selected', async () => {
    const created = await runControlCommand(store, 'layer.newSolid', { duration: 3 });
    const clipId = (created.result as { layer: string }).layer;
    const keyed = await runControlCommand(store, 'clip.update', {
      clipId,
      patch: {
        keyframes: {
          x: [
            { at: 0, value: 0.2 },
            { at: 1, value: 0.5 },
            { at: 2, value: 0.8 },
          ],
        },
      },
    });
    expect(keyed.ops).toBe(1);

    const all = await runControlCommand(store, 'keys.easyEase', { clipId, property: 'x' });
    expect(all.result).toEqual({ clipId, property: 'x', ease: 'ease-in-out', keys: 3 });
    const eased = all.project.tracks[0]!.clips[0]!.keyframes.x!;
    expect(eased.map((key) => key.ease)).toEqual(['ease-in-out', 'ease-in-out', 'ease-in-out']);

    const only = await runControlCommand(store, 'keys.easyEase', { clipId, property: 'x', ease: 'ease-in', keys: [2] });
    expect(only.result).toEqual({ clipId, property: 'x', ease: 'ease-in', keys: 3 });
    expect(only.project.tracks[0]!.clips[0]!.keyframes.x!.map((key) => key.ease)).toEqual(['ease-in-out', 'ease-in', 'ease-in-out']);

    await expect(runControlCommand(store, 'keys.easyEase', { clipId, property: 'x', keys: [4] })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'keys.easyEase', { clipId, property: 'opacity' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'keys.easyEase', { clipId, property: 'x', ease: 'bouncy' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});
