import { expect, it } from 'vitest';
import { parseProject, type Project, type Transition } from '@xuemint/schema';
import { applyBatch, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

type FixtureOptions = { secondStart?: number; transition?: Transition | null };

/** clp_a 0-2 s and clp_b 2-4 s on one video track, with a one-second dissolve into clp_b. */
function fixture(options: FixtureOptions = {}): Project {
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
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 },
          {
            id: 'clp_b',
            assetId: 'ast_1',
            start: options.secondStart ?? 2,
            duration: 2,
            in: 0,
            transition: options.transition === undefined ? { kind: 'dissolve', duration: 1 } : options.transition,
          },
        ],
      },
    ],
  });
}

function run(input: Project, ops: OpInvocation[]): Project {
  return applyBatch(input, { author: A, ops }).project;
}

function clipOf(project: Project, id: string) {
  return project.tracks[0]!.clips.find((clip) => clip.id === id)!;
}

it('stores colour, crop, flips and a transition through clip.update', () => {
  const out = run(fixture({ transition: null }), [
    {
      op: 'clip.update',
      args: {
        clipId: 'clp_b',
        look: 'warm',
        lookStrength: 0.6,
        brightness: 0.1,
        contrast: 0.2,
        saturation: -0.3,
        temperature: 0.4,
        crop: { left: 0.1, top: 0.2, right: 0.1, bottom: 0 },
        flipH: true,
        flipV: true,
        transition: { kind: 'slide', duration: 0.8 },
      },
    },
  ]);
  expect(clipOf(out, 'clp_b')).toMatchObject({
    look: 'warm',
    lookStrength: 0.6,
    brightness: 0.1,
    contrast: 0.2,
    saturation: -0.3,
    temperature: 0.4,
    crop: { left: 0.1, top: 0.2, right: 0.1, bottom: 0 },
    flipH: true,
    flipV: true,
    transition: { kind: 'slide', duration: 0.8 },
  });
});

it('refuses a transition on the first clip', () => {
  expect(() =>
    run(fixture({ transition: null }), [
      { op: 'clip.update', args: { clipId: 'clp_a', transition: { kind: 'fade', duration: 0.5 } } },
    ]),
  ).toThrowError(expect.objectContaining({ code: 'TRANSITION_NEEDS_CUT' }));
});

it('refuses a transition across a gap', () => {
  expect(() =>
    run(fixture({ secondStart: 2.5 }), [
      { op: 'clip.update', args: { clipId: 'clp_b', transition: { kind: 'fade', duration: 0.5 } } },
    ]),
  ).toThrowError(expect.objectContaining({ code: 'TRANSITION_NEEDS_CUT' }));
});

it('refuses a transition longer than either clip at the cut', () => {
  expect(() =>
    run(fixture({ transition: null }), [
      { op: 'clip.update', args: { clipId: 'clp_b', transition: { kind: 'dissolve', duration: 2.5 } } },
    ]),
  ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
});

it('clears the transition on the clip that moves away from its cut', () => {
  const out = run(fixture(), [{ op: 'clip.move', args: { clipId: 'clp_b', start: 5 } }]);
  expect(clipOf(out, 'clp_b').transition).toBeNull();
});

it('clears the following transition when the clip on the left moves away', () => {
  const out = run(fixture(), [{ op: 'clip.move', args: { clipId: 'clp_a', start: 4 } }]);
  expect(clipOf(out, 'clp_b').transition).toBeNull();
});

it('clears a transition when trimming the incoming clip from the head', () => {
  const out = run(fixture({ transition: { kind: 'slide', duration: 1 } }), [
    { op: 'clip.trim', args: { clipId: 'clp_b', start: 2.5 } },
  ]);
  expect(clipOf(out, 'clp_b').transition).toBeNull();
});

it('clamps a transition when trimming the incoming clip shorter', () => {
  const out = run(fixture({ transition: { kind: 'fade', duration: 1.5 } }), [
    { op: 'clip.trim', args: { clipId: 'clp_b', duration: 0.5 } },
  ]);
  expect(clipOf(out, 'clp_b').transition).toEqual({ kind: 'fade', duration: 0.5 });
});

it('clamps the following transition when a split shortens its left clip', () => {
  const out = run(fixture({ transition: { kind: 'dissolve', duration: 1.5 } }), [
    { op: 'clip.split', args: { clipId: 'clp_a', at: 1 } },
  ]);
  expect(clipOf(out, 'clp_b').transition).toEqual({ kind: 'dissolve', duration: 1 });
});

it('keeps a clamped transition on the first half of a split and clears the second half', () => {
  const out = run(fixture({ transition: { kind: 'slide', duration: 1.5 } }), [
    { op: 'clip.split', args: { clipId: 'clp_b', at: 2.5 } },
  ]);
  const halves = out.tracks[0]!.clips.filter((clip) => clip.start >= 2);
  expect(halves[0]).toMatchObject({ start: 2, duration: 0.5, transition: { kind: 'slide', duration: 0.5 } });
  expect(halves[1]).toMatchObject({ start: 2.5, duration: 1.5, transition: null });
});

it('keeps a copied transition when the copy still touches a picture clip', () => {
  const out = run(fixture(), [{ op: 'clip.duplicate', args: { clipId: 'clp_b' } }]);
  const copy = out.tracks[0]!.clips.find((clip) => clip.id !== 'clp_a' && clip.id !== 'clp_b')!;
  expect(copy).toMatchObject({ start: 4, transition: { kind: 'dissolve', duration: 1 } });
});

it('clears a copied transition when the copy lands away from a cut', () => {
  const out = run(fixture(), [{ op: 'clip.duplicate', args: { clipId: 'clp_b', start: 5 } }]);
  const copy = out.tracks[0]!.clips.find((clip) => clip.id !== 'clp_a' && clip.id !== 'clp_b')!;
  expect(copy.transition).toBeNull();
});

it('auto-fills a clip by cropping its source to the frame aspect and resetting scale', () => {
  const portrait = parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'image', path: 'assets/ast_1.png', duration: null, width: 180, height: 320 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0, scale: 1.4 }] }],
  });
  const out = run(portrait, [{ op: 'clip.update', args: { clipId: 'clp_a', autoFill: true } }]);
  const clip = clipOf(out, 'clp_a');
  expect(clip.scale).toBe(1);
  expect(clip.crop).toEqual({ left: 0, top: 0.3418, right: 0, bottom: 0.3418 });
});

it('refuses auto-fill when the clip has no picture dimensions', () => {
  const silent = parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'audio', path: 'assets/ast_1.wav', duration: 10, width: null, height: null, hasAudio: true }],
    tracks: [{ id: 'trk_v1', kind: 'audio', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 }] }],
  });
  expect(() => run(silent, [{ op: 'clip.update', args: { clipId: 'clp_a', autoFill: true } }])).toThrowError(
    expect.objectContaining({ code: 'INVALID_ARGS' }),
  );
});
