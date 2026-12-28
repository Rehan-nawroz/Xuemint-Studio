import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, captionImportOps, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 20, width: 1920, height: 1080 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_0', assetId: 'ast_1', start: 0, duration: 2 },
          {
            id: 'clp_1',
            assetId: 'ast_1',
            start: 2,
            duration: 6,
            in: 1,
            transition: { kind: 'dissolve', duration: 0.5 },
            keyframes: {
              scale: [
                { at: 0, value: 1, ease: 'linear' },
                { at: 1, value: 1.2, ease: 'linear' },
                { at: 3, value: 1.5, ease: 'linear' },
                { at: 5, value: 1.1, ease: 'linear' },
              ],
            },
          },
          { id: 'clp_2', assetId: 'ast_1', start: 8, duration: 2 },
        ],
      },
    ],
  });
}

describe('BM11 caption import', () => {
  it('places cues on a new caption track with optional style and split', () => {
    const project = fixture();
    const imported = captionImportOps(
      project,
      [
        { start: 0.5, end: 2, text: 'Hello there' },
        { start: 2.5, end: 4, text: 'Second line' },
      ],
      { style: 'caption-clean' },
    );
    expect(imported.cues).toHaveLength(2);
    expect(imported.clipIds).toHaveLength(2);
    const out = applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: imported.ops }).project;
    const caption = out.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.id).toBe(imported.trackId);
    expect(caption.clips).toHaveLength(2);
    expect(caption.clips[0]).toMatchObject({ start: 0.5, duration: 1.5 });
    expect(caption.clips[0]!.text!.value).toBe('Hello there');
    expect(caption.clips[1]!.text!.value).toBe('Second line');
    expect(caption.caption?.fontFamily).toBe('Arial');
    expect(caption.caption?.outlineWidth).toBe(2);
  });

  it('replaces existing captions, offsets by at and splits long cues', () => {
    const project = fixture();
    const first = captionImportOps(project, [{ start: 0, end: 1, text: 'Old' }]);
    const withCaptions = applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: first.ops }).project;
    const second = captionImportOps(
      withCaptions,
      [{ start: 0, end: 5, text: 'This is a long caption line that needs splitting into shorter pieces' }],
      { replace: true, at: 1, maxChars: 24, maxDuration: 3 },
    );
    expect(second.cues.length).toBeGreaterThanOrEqual(2);
    expect(second.trackId).toBe(first.trackId);
    const out = applyBatch(withCaptions, { at: '2026-02-03T00:00:00.000Z', author: A, ops: second.ops }).project;
    const caption = out.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips).toHaveLength(second.cues.length);
    expect(caption.clips.every((clip) => clip.text!.value !== 'Old')).toBe(true);
    expect(caption.clips[0]!.start).toBe(1);
  });

  it('rejects unknown styles, non-caption tracks and empty cue lists', () => {
    const project = fixture();
    expect(() => captionImportOps(project, [{ start: 0, end: 1, text: 'x' }], { style: 'no-such-style' })).toThrow(/No caption preset/);
    expect(() => captionImportOps(project, [{ start: 0, end: 1, text: 'x' }], { trackId: 'trk_v1' })).toThrow(/caption track/);
    expect(() => captionImportOps(project, [])).toThrow(/No caption cues/);
  });
});

describe('BM11 clip.recut', () => {
  it('joins the kept stretches, slices keyframes and ripples later clips', () => {
    const project = fixture();
    const out = applyBatch(project, {
      at: '2026-02-02T00:00:00.000Z',
      author: A,
      ops: [{ op: 'clip.recut', args: { clipId: 'clp_1', ranges: [{ start: 0, end: 2 }, { start: 4, end: 6 }] } }],
    }).project;
    const track = out.tracks[0]!;
    expect(track.clips).toHaveLength(4);
    const first = track.clips.find((clip) => clip.id === 'clp_1')!;
    expect(first).toMatchObject({ start: 2, duration: 2, in: 1 });
    expect(first.transition).toEqual({ kind: 'dissolve', duration: 0.5 });
    expect(first.keyframes.scale?.map((key) => key.value)).toEqual([1, 1.2, 1.35]);
    expect(first.keyframes.scale?.map((key) => key.at)).toEqual([0, 1, 2]);
    const second = track.clips.find((clip) => clip.start === 4 && clip.id !== 'clp_2')!;
    expect(second).toMatchObject({ duration: 2, in: 5 });
    expect(second.transition).toBeNull();
    expect(second.keyframes.scale?.map((key) => key.value)).toEqual([1.3, 1.1]);
    expect(second.keyframes.scale?.map((key) => key.at)).toEqual([0, 1]);
    const later = track.clips.find((clip) => clip.id === 'clp_2')!;
    expect(later.start).toBe(6);
  });

  it('keeps later clips in place without ripple and validates ranges', () => {
    const project = fixture();
    const out = applyBatch(project, {
      at: '2026-02-02T00:00:00.000Z',
      author: A,
      ops: [{ op: 'clip.recut', args: { clipId: 'clp_1', ranges: [{ start: 1, end: 3 }], ripple: false } }],
    }).project;
    const track = out.tracks[0]!;
    expect(track.clips.find((clip) => clip.id === 'clp_1')).toMatchObject({ start: 2, duration: 2, in: 2 });
    expect(track.clips.find((clip) => clip.id === 'clp_2')!.start).toBe(8);
    expect(() =>
      applyBatch(project, {
        at: '2026-02-02T00:00:00.000Z',
        author: A,
        ops: [{ op: 'clip.recut', args: { clipId: 'clp_1', ranges: [{ start: 0, end: 4 }, { start: 3, end: 5 }] } }],
      }),
    ).toThrow(/must not overlap/);
    expect(() =>
      applyBatch(project, {
        at: '2026-02-02T00:00:00.000Z',
        author: A,
        ops: [{ op: 'clip.recut', args: { clipId: 'clp_1', ranges: [{ start: 0, end: 9 }] } }],
      }),
    ).toThrow(/past the clip end/);
  });
});
