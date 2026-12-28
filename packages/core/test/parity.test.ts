import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetProbe, Project } from '@xuemint/schema';
import { ProjectStore, createProjectAt, runControlCommand, type Author } from '../src/index.js';

const AUTHOR: Author = { kind: 'agent', name: 'parity' };

const stubProbe = async (_file: string): Promise<AssetProbe> => ({
  kind: 'video',
  duration: 4,
  width: 320,
  height: 180,
  fps: 30,
  hasAudio: false,
});

function normalize(project: Project): unknown {
  return project.tracks.map((track) => ({
    kind: track.kind,
    name: track.name,
    clips: track.clips.map((clip) => ({
      start: clip.start,
      duration: clip.duration,
      assetId: clip.assetId,
      text: clip.text?.value ?? null,
      shape: clip.shape === null ? null : clip.shape.shapes.length,
    })),
  }));
}

let root: string;
let directStore: ProjectStore;
let controlStore: ProjectStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-parity-'));
  const directDir = join(root, 'direct');
  const controlDir = join(root, 'control');
  await createProjectAt(directDir, { name: 'Parity', width: 320, height: 180, fps: 10 });
  await createProjectAt(controlDir, { name: 'Parity', width: 320, height: 180, fps: 10 });
  directStore = await ProjectStore.open(directDir, { probe: stubProbe });
  controlStore = await ProjectStore.open(controlDir, { probe: stubProbe });
});

afterEach(async () => {
  await directStore.close();
  await controlStore.close();
  await rm(root, { recursive: true, force: true });
});

describe('BM15 surface parity harness', () => {
  it('applies the same edit through direct ops and control commands with identical results', async () => {
    const directTrack = await directStore.apply({
      ops: [{ op: 'track.add', args: { kind: 'video', name: 'B-roll' } }],
      author: AUTHOR,
    });
    const directTrackId = directTrack.project.tracks.find((track) => track.name === 'B-roll')!.id;
    const directClip = await directStore.apply({
      ops: [{ op: 'clip.add', args: { trackId: directTrackId, start: 0.5, duration: 2 } }],
      author: AUTHOR,
    });

    const controlTrack = await runControlCommand(controlStore, 'track.add', { kind: 'video', name: 'B-roll' }, AUTHOR);
    const controlTrackId = controlTrack.project.tracks.find((track) => track.name === 'B-roll')!.id;
    const controlClip = await runControlCommand(controlStore, 'clip.add', { trackId: controlTrackId, start: 0.5, duration: 2 }, AUTHOR);

    expect(normalize(controlClip.project)).toEqual(normalize(directClip.project));
    expect(controlClip.project.revision).toBe(directClip.project.revision);
    expect(controlClip.ops).toBe(1);

    const undone = await runControlCommand(controlStore, 'project.undo', {}, AUTHOR);
    expect(normalize(undone.project)).toEqual(normalize(directTrack.project));
    const redone = await runControlCommand(controlStore, 'project.redo', {}, AUTHOR);
    expect(normalize(redone.project)).toEqual(normalize(directClip.project));
  });

  it('reports the same state through project.state and direct reads', async () => {
    await runControlCommand(controlStore, 'track.add', { kind: 'video', name: 'B-roll' }, AUTHOR);
    const state = await runControlCommand(controlStore, 'project.state', {}, AUTHOR);
    const project = controlStore.read();
    const snapshot = state.result as { revision: number; tracks: Array<{ id: string; kind: string; name: string; clips: unknown[] }> };
    expect(snapshot.revision).toBe(project.revision);
    expect(snapshot.tracks.map((track) => ({ id: track.id, kind: track.kind, name: track.name }))).toEqual(
      project.tracks.map((track) => ({ id: track.id, kind: track.kind, name: track.name })),
    );
  });
});
