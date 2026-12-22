import { expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

const KEY = {
  target: '#0000FF',
  tolerance: 0.25,
  softness: 0.2,
  hue: -120,
  saturation: 0.2,
  amount: 1,
  region: { x: 0.5, y: 0.4, width: 0.2, height: 0.2, shape: 'ellipse', feather: 0.3 },
};

function fixture(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 }],
      },
    ],
  });
}

it('takes invert and a selective colour key on clip.add and normalises the target', () => {
  const project = applyBatch(fixture(), {
    author: A,
    ops: [
      {
        op: 'clip.add',
        args: { id: 'clp_k', trackId: 'trk_v1', assetId: 'ast_1', start: 2, duration: 2, invert: 0.4, selective: KEY },
      },
    ],
  }).project;
  const clip = project.tracks[0]!.clips[1]!;
  expect(clip.invert).toBe(0.4);
  expect(clip.selective).toMatchObject({ target: '#0000ff', hue: -120, saturation: 0.2, amount: 1 });
  expect(clip.selective?.region).toMatchObject({ shape: 'ellipse', feather: 0.3 });
});

it('updates, replaces and clears invert and the colour key through clip.update', () => {
  const once = applyBatch(fixture(), {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', invert: 0.5, selective: KEY } }],
  }).project;
  expect(once.tracks[0]!.clips[0]).toMatchObject({ invert: 0.5, selective: { target: '#0000ff' } });

  /* A partial key is refilled with defaults and replaces the whole object. */
  const replaced = applyBatch(once, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', selective: { target: '#ff0000', hue: 30 } } }],
  }).project;
  expect(replaced.tracks[0]!.clips[0]!.selective).toEqual({
    target: '#ff0000',
    tolerance: 0.3,
    softness: 0.25,
    hue: 30,
    saturation: 0,
    amount: 1,
    region: null,
  });

  const cleared = applyBatch(replaced, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', invert: 0, selective: null } }],
  }).project;
  expect(cleared.tracks[0]!.clips[0]).toMatchObject({ invert: 0, selective: null });
});

it('refuses a colour key on a text clip with the schema message', () => {
  const text = parseProject({
    ...fixture(),
    tracks: [
      {
        id: 'trk_c',
        kind: 'caption',
        clips: [
          {
            id: 'clp_t',
            assetId: null,
            start: 0,
            duration: 2,
            in: 0,
            text: { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' },
          },
        ],
      },
    ],
  });
  expect(() =>
    applyBatch(text, { author: A, ops: [{ op: 'clip.update', args: { clipId: 'clp_t', invert: 0.5 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('merges an invert and key change against a concurrent change to another field', () => {
  const base = fixture();
  const ours = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', invert: 0.5, selective: KEY } }],
  }).project;
  const theirs = applyBatch(base, {
    author: A,
    ops: [{ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } }],
  }).project;
  const { project, conflicts } = mergeProjects(base, ours, theirs);
  expect(conflicts).toEqual([]);
  expect(project.tracks[0]!.clips[0]).toMatchObject({ invert: 0.5, brightness: 0.2, selective: { target: '#0000ff' } });
});
