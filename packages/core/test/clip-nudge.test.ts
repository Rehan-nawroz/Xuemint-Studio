import { expect, it } from 'vitest';
import { parseProject, type Clip, type Project } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(extra: Clip[] = []): Project {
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
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_2', kind: 'video', path: 'assets/ast_2.mp4', duration: 10, width: 320, height: 180 },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 },
          { id: 'clp_b', assetId: 'ast_2', start: 2, duration: 2 },
          ...extra,
        ],
      },
    ],
  });
}

function clips(project: Project): Clip[] {
  return project.tracks[0]!.clips;
}

it('slips the source without moving the clip', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.slip', args: { clipId: 'clp_a', by: 1 } }] });
  const clip = clips(out.project).find((candidate) => candidate.id === 'clp_a')!;
  expect(clip).toMatchObject({ start: 0, duration: 2, in: 1 });
});

it('refuses a slip past the source', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'clip.slip', args: { clipId: 'clp_a', by: 9 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_DURATION' }));
});

it('slides a clip and its touching neighbours', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.slide', args: { clipId: 'clp_a', by: 0.5 } }] });
  const [first, second] = clips(out.project);
  expect(first).toMatchObject({ id: 'clp_a', start: 0.5, duration: 2 });
  expect(second).toMatchObject({ id: 'clp_b', start: 2.5, duration: 1.5, in: 0.5 });
});

it('slides a clip even when a later clip sits in its slot, leaving that clip alone', () => {
  const project = fixture([{ id: 'clp_c', assetId: 'ast_1', start: 3.5, duration: 1 }]);
  const out = applyBatch(project, { author: A, ops: [{ op: 'clip.slide', args: { clipId: 'clp_b', by: 0.5 } }] });
  const [first, second, third] = clips(out.project);
  expect(first).toMatchObject({ id: 'clp_a', start: 0, duration: 2.5 });
  expect(second).toMatchObject({ id: 'clp_b', start: 2.5, duration: 2 });
  /* clp_c never touched clp_b's original cut at 4 s, so it is not dragged along. */
  expect(third).toMatchObject({ id: 'clp_c', start: 3.5, duration: 1 });
});

it('refuses a slide on a locked track', () => {
  const project = fixture();
  project.tracks[0]!.locked = true;
  expect(() =>
    applyBatch(project, { author: A, ops: [{ op: 'clip.slide', args: { clipId: 'clp_a', by: 0.5 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'TRACK_LOCKED' }));
});

it('rolls the cut after a clip', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'clip.roll', args: { clipId: 'clp_a', by: 0.5 } }] });
  const [first, second] = clips(out.project);
  expect(first).toMatchObject({ id: 'clp_a', start: 0, duration: 2.5 });
  expect(second).toMatchObject({ id: 'clp_b', start: 2.5, duration: 1.5, in: 0.5 });
});

it('refuses a roll that would erase a side', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'clip.roll', args: { clipId: 'clp_a', by: -2 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_DURATION' }));
});

it('refuses a roll against a gap', () => {
  const project = fixture([{ id: 'clp_c', assetId: 'ast_1', start: 5, duration: 1 }]);
  expect(() =>
    applyBatch(project, { author: A, ops: [{ op: 'clip.roll', args: { clipId: 'clp_c', by: 0.5 } }] }),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});
