import { describe, expect, it } from 'vitest';
import { parseProject, resolveTextStyle, type Project, type TextAnimator } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

const fade: TextAnimator = {
  property: 'opacity',
  from: 0,
  to: 1,
  selector: { type: 'chars', start: 0, end: 50, offset: 0, advanced: false },
};

const rise: TextAnimator = {
  property: 'y',
  from: 40,
  to: 0,
  selector: { type: 'words', start: 0, end: 100, offset: 0, advanced: true },
};

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_a29core1',
    name: 'A29',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [{ id: 'trk_c1', kind: 'caption', clips: [] }],
  });
}

describe('text animators through core ops', () => {
  it('adds a text clip with animators and round-trips them through clip.setText', () => {
    const added = applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.add', args: { trackId: 'trk_c1', start: 0, duration: 1, text: { value: 'Hi there', animators: [fade] } } }],
    }).project;
    const clip = added.tracks[0]!.clips[0]!;
    expect(clip.text!.animators).toEqual([fade]);
    expect(resolveTextStyle(added.tracks[0]!, clip).animators).toEqual([fade]);

    const edited = applyBatch(added, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi there', animators: [fade, rise] } }],
    }).project;
    expect(edited.tracks[0]!.clips[0]!.text!.animators).toEqual([fade, rise]);

    /* Omitting animators keeps the ones already on the clip. */
    const kept = applyBatch(edited, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Changed', bold: true } }],
    }).project;
    expect(kept.tracks[0]!.clips[0]!.text!.animators).toEqual([fade, rise]);

    /* An explicit empty list clears them. */
    const cleared = applyBatch(edited, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi there', animators: [] } }],
    }).project;
    expect(cleared.tracks[0]!.clips[0]!.text!.animators).toEqual([]);

    /* resetStyle drops back to the defaults. */
    const reset = applyBatch(edited, {
      author: A,
      ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Fresh', resetStyle: true } }],
    }).project;
    expect(reset.tracks[0]!.clips[0]!.text!.animators).toEqual([]);
  });

  it('rejects an animator outside its property range', () => {
    const added = applyBatch(fixture(), {
      author: A,
      ops: [{ op: 'clip.add', args: { trackId: 'trk_c1', start: 0, duration: 1, text: { value: 'Hi' } } }],
    }).project;
    const clip = added.tracks[0]!.clips[0]!;
    expect(() =>
      applyBatch(added, {
        author: A,
        ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', animators: [{ ...fade, to: 4 }] } }],
      }),
    ).toThrow(/opacity to must be 0\.\.1/);
    expect(() =>
      applyBatch(added, {
        author: A,
        ops: [{ op: 'clip.setText', args: { clipId: clip.id, value: 'Hi', animators: [{ ...fade, selector: { ...fade.selector, start: 80, end: 20 } }] } }],
      }),
    ).toThrow(/start must not be greater than end/);
  });

  it('merges animators from one side and reports a conflict when both change them', () => {
    const doc = (): Project =>
      parseProject({
        schemaVersion: 4,
        id: 'prj_a29merge1',
        name: 'A29',
        width: 320,
        height: 180,
        fps: 10,
        background: '#0F1F1B',
        revision: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
        tracks: [{ id: 'trk_c1', kind: 'caption', clips: [{ id: 'clp_t', start: 0, duration: 2, text: { value: 'Hello', animators: [fade] } }] }],
      });
    const ours = doc();
    ours.tracks[0]!.clips[0]!.text = { ...ours.tracks[0]!.clips[0]!.text!, animators: [fade, rise] };
    const theirs = doc();
    theirs.tracks[0]!.clips[0]!.text = { ...theirs.tracks[0]!.clips[0]!.text!, bold: true };
    const merged = mergeProjects(doc(), ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[0]!.clips[0]!.text).toMatchObject({ bold: true, animators: [fade, rise] });

    const other = doc();
    other.tracks[0]!.clips[0]!.text = { ...other.tracks[0]!.clips[0]!.text!, animators: [rise] };
    const clash = mergeProjects(doc(), ours, other);
    expect(clash.conflicts).toEqual([{ path: 'tracks/trk_c1/clips/clp_t/text/animators', kind: 'both-modified', winner: 'ours' }]);
    expect(clash.project.tracks[0]!.clips[0]!.text!.animators).toEqual([fade, rise]);
  });
});
