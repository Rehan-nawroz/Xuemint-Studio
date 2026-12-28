import { CaptionStyleSchema, parseProject, type Clip, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
/* The package entry point, because importing it is what registers the operations. */
import { applyBatch, mergeProjects } from '../src/index.js';

const A = { kind: 'agent', name: 'claude' } as const;

function makeDoc(): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 },
          { id: 'clp_b', assetId: 'ast_2', start: 4, duration: 2, in: 0 },
        ],
      },
    ],
  });
}

function edited(changes: Partial<Clip>, clipId = 'clp_a'): Project {
  const doc = makeDoc();
  doc.tracks[0]!.clips = doc.tracks[0]!.clips.map((clip) => (clip.id === clipId ? { ...clip, ...changes } : clip));
  return doc;
}

function dropped(clipId = 'clp_a'): Project {
  const doc = makeDoc();
  doc.tracks[0]!.clips = doc.tracks[0]!.clips.filter((clip) => clip.id !== clipId);
  return doc;
}

describe('mergeProjects', () => {
  it('keeps changes from both sides when they touch different clips', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), edited({ start: 8 }, 'clp_b'), edited({ start: 2 }));
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]!.clips.map((clip) => clip.start)).toEqual([2, 8]);
  });

  it('reports a clip both sides moved and keeps ours', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), edited({ start: 2 }), edited({ start: 3 }));
    expect(conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_a/start', kind: 'both-modified', winner: 'ours' }]);
    expect(project.tracks[0]!.clips[0]!.start).toBe(2);
  });

  it('merges two fields of one clip when each side touched a different one', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), edited({ start: 2 }), edited({ volume: 0.3 }));
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]!.clips[0]).toMatchObject({ start: 2, volume: 0.3 });
  });

  it('reports a scalar both sides changed and keeps ours', () => {
    const ours = { ...makeDoc(), fps: 12 };
    const theirs = { ...makeDoc(), fps: 15 };
    const { project, conflicts } = mergeProjects(makeDoc(), ours, theirs);
    expect(conflicts).toEqual([{ path: 'fps', kind: 'both-modified', winner: 'ours' }]);
    expect(project.fps).toBe(12);
  });

  it('takes a field only one side changed without a conflict', () => {
    const theirs = { ...makeDoc(), name: 'Renamed' };
    const { project, conflicts } = mergeProjects(makeDoc(), makeDoc(), theirs);
    expect(conflicts).toEqual([]);
    expect(project.name).toBe('Renamed');
  });

  it('merges the transparent background flag as a scalar', () => {
    const theirs = { ...makeDoc(), transparentBackground: true };
    const one = mergeProjects(makeDoc(), makeDoc(), theirs);
    expect(one.conflicts).toEqual([]);
    expect(one.project.transparentBackground).toBe(true);
    const ours = { ...makeDoc(), transparentBackground: true };
    const both = mergeProjects(makeDoc(), ours, { ...makeDoc(), transparentBackground: false });
    expect(both.conflicts).toEqual([]);
    expect(both.project.transparentBackground).toBe(true);
    const cleared = mergeProjects({ ...makeDoc(), transparentBackground: true }, { ...makeDoc(), transparentBackground: false }, { ...makeDoc(), transparentBackground: true });
    expect(cleared.conflicts).toEqual([]);
    expect(cleared.project.transparentBackground).toBe(false);
  });

  it('merges the proxies flag as a scalar', () => {
    const one = mergeProjects(makeDoc(), makeDoc(), { ...makeDoc(), proxies: true });
    expect(one.conflicts).toEqual([]);
    expect(one.project.proxies).toBe(true);
    const cleared = mergeProjects({ ...makeDoc(), proxies: true }, { ...makeDoc(), proxies: false }, { ...makeDoc(), proxies: true });
    expect(cleared.conflicts).toEqual([]);
    expect(cleared.project.proxies).toBe(false);
  });

  it('merges plugin effects as an optional field', () => {
    const ref = { plugin: 'acme.fx', effect: 'glow', strength: 1, params: { sigma: 8 } };
    const one = mergeProjects(makeDoc(), makeDoc(), edited({ pluginEffects: [ref] }));
    expect(one.conflicts).toEqual([]);
    expect(one.project.tracks[0]!.clips[0]!.pluginEffects).toEqual([ref]);
    const both = mergeProjects(makeDoc(), edited({ pluginEffects: [ref] }), edited({ pluginEffects: [] }));
    expect(both.conflicts).toEqual([]);
    expect(both.project.tracks[0]!.clips[0]!.pluginEffects).toEqual([ref]);
  });

  it('merges shutter-angle motion blur as scalars', () => {
    const one = mergeProjects(makeDoc(), makeDoc(), edited({ shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 }));
    expect(one.conflicts).toEqual([]);
    expect(one.project.tracks[0]!.clips[0]).toMatchObject({ shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 });
    const both = mergeProjects(makeDoc(), edited({ shutterAngle: 180 }), edited({ shutterAngle: 90 }));
    expect(both.conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_a/shutterAngle', kind: 'both-modified', winner: 'ours' }]);
    expect(both.project.tracks[0]!.clips[0]!.shutterAngle).toBe(180);
  });

  it('merges managed colour field by field', () => {
    const base = makeDoc();
    const theirs = { ...makeDoc(), color: { ...base.color, workingSpace: 'acescg' as const } };
    const one = mergeProjects(base, base, theirs);
    expect(one.conflicts).toEqual([]);
    expect(one.project.color.workingSpace).toBe('acescg');
    expect(one.project.color.output).toBe('srgb');
    const ours = { ...makeDoc(), color: { ...base.color, output: 'hdr10' as const, hdr: { ...base.color.hdr, maxCll: 4000 } } };
    const both = mergeProjects(base, ours, theirs);
    expect(both.conflicts).toEqual([]);
    expect(both.project.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10' });
    expect(both.project.color.hdr.maxCll).toBe(4000);
    const clash = mergeProjects(base, { ...makeDoc(), color: { ...base.color, float: true } }, { ...makeDoc(), color: { ...base.color, float: false, workingSpace: 'p3' as const } });
    expect(clash.project.color).toMatchObject({ float: true, workingSpace: 'p3' });
    expect(clash.conflicts).toEqual([]);
    const conflict = mergeProjects(base, { ...makeDoc(), color: { ...base.color, output: 'rec709' as const } }, { ...makeDoc(), color: { ...base.color, output: 'p3' as const } });
    expect(conflict.conflicts).toEqual([{ path: 'color/output', kind: 'both-modified', winner: 'ours' }]);
    expect(conflict.project.color.output).toBe('rec709');
  });

  it('keeps a clip the agent deleted while the person edited it, and says so', () => {
    const base = parseProject({ ...makeDoc(), tracks: [{ id: 'trk_v1', kind: 'video', clips: [makeDoc().tracks[0]!.clips[0]!] }] });
    const ours = { ...base, tracks: [{ ...base.tracks[0]!, clips: [{ ...base.tracks[0]!.clips[0]!, volume: 0.5 }] }] };
    const theirs = { ...base, tracks: [{ ...base.tracks[0]!, clips: [] }] };
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_a', kind: 'modified-deleted', winner: 'ours' }]);
    expect(project.tracks[0]!.clips).toHaveLength(1);
  });

  it('drops a clip the agent deleted when the person left it alone', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), makeDoc(), dropped('clp_b'));
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_a']);
  });

  it('keeps a deletion the person made even if the agent edited the clip', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), dropped('clp_b'), edited({ start: 9 }, 'clp_b'));
    expect(conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_b', kind: 'modified-deleted', winner: 'ours' }]);
    expect(project.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_a']);
  });

  it('merges placement and fades field by field', () => {
    const { project, conflicts } = mergeProjects(makeDoc(), edited({ x: 0.25 }), edited({ fadeIn: 0.5 }));
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]!.clips[0]).toMatchObject({ x: 0.25, fadeIn: 0.5 });
  });

  it('merges track flags and a caption style when each side set a different one', () => {
    const ours = makeDoc();
    ours.tracks[0]!.hidden = true;
    const theirs = makeDoc();
    theirs.tracks[0]!.caption = CaptionStyleSchema.parse({ box: true, position: 'top' });
    const { project, conflicts } = mergeProjects(makeDoc(), ours, theirs);
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]).toMatchObject({ hidden: true, caption: { box: true, position: 'top' } });
  });

  it('merges separate text look fields from each side', () => {
    const textDoc = (): Project =>
      parseProject({
        schemaVersion: 3,
        id: 'prj_abc12345',
        name: 'Demo',
        width: 320,
        height: 180,
        fps: 10,
        background: '#0F1F1B',
        revision: 0,
        updatedAt: '2026-01-01T00:00:00.000Z',
        assets: [],
        tracks: [
          {
            id: 'trk_c1',
            kind: 'caption',
            clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 2, text: { value: 'Hello' } }],
          },
        ],
      });
    const ours = textDoc();
    ours.tracks[0]!.clips[0]!.text = { ...ours.tracks[0]!.clips[0]!.text!, bold: true, x: 0.2 };
    const theirs = textDoc();
    theirs.tracks[0]!.clips[0]!.text = {
      ...theirs.tracks[0]!.clips[0]!.text!,
      italic: true,
      y: 0.8,
      animation: 'rise',
    };
    const { project, conflicts } = mergeProjects(textDoc(), ours, theirs);
    expect(conflicts).toEqual([]);
    expect(project.tracks[0]!.clips[0]!.text).toMatchObject({
      value: 'Hello',
      bold: true,
      italic: true,
      x: 0.2,
      y: 0.8,
      animation: 'rise',
    });
  });

  it('appends a track the agent added after the ones the person has', () => {
    const theirs = {
      ...makeDoc(),
      tracks: [
        ...makeDoc().tracks,
        { id: 'trk_v2', kind: 'caption' as const, clips: [], name: '', locked: false, hidden: false, muted: false, caption: null },
      ],
    };
    const { project, conflicts } = mergeProjects(makeDoc(), makeDoc(), theirs);
    expect(conflicts).toEqual([]);
    expect(project.tracks.map((track) => track.id)).toEqual(['trk_v1', 'trk_v2']);
  });

  it('keeps ours order when both sides moved clips around', () => {
    const ours = makeDoc();
    ours.tracks[0]!.clips.reverse();
    const { project } = mergeProjects(makeDoc(), ours, edited({ start: 9 }, 'clp_b'));
    expect(project.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_b', 'clp_a']);
  });
});

describe('project.replace', () => {
  it('refuses to replace with no base document to merge against', () => {
    expect(() =>
      applyBatch({ ...makeDoc(), revision: 9 }, { author: A, ops: [{ op: 'project.replace', args: { project: makeDoc() } }] }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ARGS' }));
  });

  it('applies project.replace through applyBatch as one revision', () => {
    const nextDoc = { ...makeDoc(), name: 'Renamed' };
    const out = applyBatch(makeDoc(), { baseRevision: 0, author: A, ops: [{ op: 'project.replace', args: { project: nextDoc } }] });
    expect(out.project.revision).toBe(1);
    expect(out.project.updatedAt).not.toBe(nextDoc.updatedAt);
    expect(out.project.name).toBe('Renamed');
  });

  it('merges an explicitly supplied base instead of overwriting the person work', () => {
    const base = makeDoc();
    const ours = edited({ start: 2 });
    const theirs = edited({ start: 3 });
    const out = applyBatch(ours, { base, author: A, ops: [{ op: 'project.replace', args: { project: theirs } }] });
    expect(out.project.tracks[0]!.clips[0]!.start).toBe(2);
  });

  it('takes the payload when the batch was built on the current document', () => {
    /* Through the store the base is the document it read, so nothing counts as changed behind it. */
    const out = applyBatch(makeDoc(), {
      baseRevision: 0,
      author: A,
      ops: [{ op: 'project.replace', args: { project: edited({ start: 3 }) } }],
    });
    expect(out.project.tracks[0]!.clips[0]!.start).toBe(3);
  });

  it('rejects a payload that is not a project', () => {
    expect(() =>
      applyBatch(makeDoc(), { baseRevision: 0, author: A, ops: [{ op: 'project.replace', args: { project: { hello: 1 } } }] }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_PROJECT' }));
  });
});