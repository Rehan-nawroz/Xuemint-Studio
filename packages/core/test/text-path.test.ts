import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_PATH, parseProject, type Project, type TextPath } from '@xuemint/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_a32core1',
    name: 'A32',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [{ id: 'trk_c1', kind: 'caption', clips: [] }],
  });
}

const path: TextPath = [
  { x: 0.1, y: 0.7, out: { x: 0.3, y: 0.2 } },
  { x: 0.9, y: 0.7, in: { x: 0.7, y: 0.2 } },
];

describe('text path through core ops', () => {
  it('adds a text clip with a path and round-trips it through clip.setText', () => {
    const added = applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.add', args: { trackId: 'trk_c1', start: 0, duration: 1, text: { value: 'Hi', path } } }],
    }).project;
    const clip = added.tracks[0]!.clips[0]!;
    expect(clip.text!.path).toEqual(path);

    const edited = applyBatch(added, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', path: DEFAULT_TEXT_PATH } }],
    }).project;
    expect(edited.tracks[0]!.clips[0]!.text!.path).toEqual(DEFAULT_TEXT_PATH);

    const cleared = applyBatch(edited, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', path: null } }],
    }).project;
    expect(cleared.tracks[0]!.clips[0]!.text!.path).toBeNull();

    const reset = applyBatch(edited, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', resetStyle: true } }],
    }).project;
    expect(reset.tracks[0]!.clips[0]!.text!.path).toBeUndefined();
  });

  it('rejects an invalid path in clip.setText', () => {
    const added = applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.add', args: { trackId: 'trk_c1', start: 0, duration: 1, text: { value: 'Hi' } } }],
    }).project;
    const clip = added.tracks[0]!.clips[0]!;
    expect(() =>
      applyBatch(added, {
        author: A,
        ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', path: [{ x: 0.5, y: 0.5 }] } }],
      }),
    ).toThrow(/invalid arguments|at least 2/);
  });
});
