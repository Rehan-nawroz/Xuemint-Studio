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
  root = await mkdtemp(join(tmpdir(), 'xuemint-control-'));
  dir = join(root, 'film');
  await createProjectAt(dir, { name: 'Demo', width: 320, height: 180, fps: 10 });
  store = await ProjectStore.open(dir, { probe: stubProbe });
});

afterEach(async () => {
  await store.close();
  await rm(root, { recursive: true, force: true });
});

describe('BM14 control command catalog', () => {
  it('lists the stable command catalog and filters by words and read-only', () => {
    const all = listControlCommands();
    expect(all.length).toBeGreaterThanOrEqual(29);
    const ids = all.map((command) => command.id);
    for (const id of ['project.status', 'project.state', 'project.undo', 'clip.add', 'clip.setText', 'preset.apply', 'registry.install', 'audio.fx', 'marker.add']) {
      expect(ids).toContain(id);
    }
    const clip = listControlCommands({ q: 'clip' }).map((command) => command.id);
    expect(clip).toContain('clip.add');
    expect(clip).toContain('clip.move');
    expect(listControlCommands({ q: 'clip.move' }).map((command) => command.id)).toEqual(['clip.move']);
    const readers = listControlCommands({ readOnly: true }).map((command) => command.id);
    expect(readers).toEqual(['project.status', 'project.state']);
  });

  it('describes a command with a JSON Schema for its params', () => {
    const described = describeControlCommand('clip.add');
    expect(described?.command.id).toBe('clip.add');
    const schema = described!.schema as { type: string; properties: Record<string, { type: string }>; required: string[] };
    expect(schema.type).toBe('object');
    expect(schema.properties.trackId?.type).toBe('string');
    expect(schema.properties.start?.type).toBe('number');
    expect(schema.required).toEqual(['trackId', 'start', 'duration']);
    expect(describeControlCommand('no.such.command')).toBeUndefined();
  });

  it('runs queries, edits, undo and redo through the store', async () => {
    const status = await runControlCommand(store, 'project.status');
    expect(status.result).toMatchObject({ name: 'Demo', width: 320, height: 180, fps: 10, tracks: 0, clips: 0, revision: 0 });

    const added = await runControlCommand(store, 'track.add', { kind: 'video', name: 'B-roll' });
    expect(added.ops).toBe(1);
    expect(added.project.revision).toBe(1);
    const track = added.project.tracks.find((candidate) => candidate.name === 'B-roll');
    expect(track?.kind).toBe('video');

    const clip = await runControlCommand(store, 'clip.add', { trackId: track!.id, start: 0.5, duration: 2 });
    expect(clip.ops).toBe(1);
    const placed = clip.project.tracks.find((candidate) => candidate.id === track!.id)!.clips[0]!;
    expect(placed.start).toBe(0.5);
    expect(placed.duration).toBe(2);

    const state = await runControlCommand(store, 'project.state');
    const stateTracks = (state.result as { tracks: Array<{ id: string; clips: Array<{ id: string }> }> }).tracks;
    expect(stateTracks.find((candidate) => candidate.id === track!.id)?.clips[0]?.id).toBe(placed.id);

    const undone = await runControlCommand(store, 'project.undo');
    expect(undone.project.revision).toBe(3);
    expect(undone.project.tracks.find((candidate) => candidate.id === track!.id)!.clips).toHaveLength(0);
    const redone = await runControlCommand(store, 'project.redo');
    expect(redone.project.revision).toBe(4);
    expect(redone.project.tracks.find((candidate) => candidate.id === track!.id)!.clips).toHaveLength(1);
  });

  it('rejects unknown commands and missing required params', async () => {
    await expect(runControlCommand(store, 'no.such.command')).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(runControlCommand(store, 'clip.add', { trackId: 'trk_missing' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});
