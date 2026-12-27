import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_shape1234',
    name: 'Shape demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: false }],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
    ],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

const rectShape = (color = '#FF0000') => ({
  shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.5, h: 0.5 }, fill: { color } }],
});

describe('shape clip ops', () => {
  it('clip.add creates a shape clip and clip.setShape replaces its layer', () => {
    const added = run(fixture(), [
      { op: 'clip.add', args: { id: 'clp_shape', trackId: 'trk_v1', start: 0, duration: 2, shape: rectShape() } },
    ]);
    const clip = added.tracks[0]!.clips[0]!;
    expect(clip.assetId).toBeNull();
    expect(clip.text).toBeNull();
    expect(clip.shape?.shapes).toHaveLength(1);
    expect(clip.shape?.shapes[0]!.kind).toBe('rect');
    expect(clip.shape?.shapes[0]!.fill.color).toBe('#ff0000');

    const updated = run(added, [
      {
        op: 'clip.setShape',
        args: {
          clipId: 'clp_shape',
          shape: {
            shapes: [
              { kind: 'ellipse', center: { x: 0.5, y: 0.5 }, size: { w: 0.4, h: 0.4 }, fill: { color: '#00FF00' }, stroke: { enabled: true, color: '#FFFFFF', width: 0.02 } },
              { kind: 'path', nodes: [{ x: 0.1, y: 0.5, out: { x: 0.2, y: -0.3 } }, { x: 0.9, y: 0.5 }], closed: false, fill: { enabled: false }, stroke: { enabled: true, width: 0.01 } },
            ],
          },
        },
      },
    ]);
    const next = updated.tracks[0]!.clips[0]!;
    expect(next.shape?.shapes.map((item) => item.kind)).toEqual(['ellipse', 'path']);
    expect(next.shape?.shapes[0]!.stroke.enabled).toBe(true);
    expect(next.id).toBe('clp_shape');
    expect(next.duration).toBe(2);
  });

  it('refuses invalid shape clips and edits', () => {
    const project = run(fixture(), [
      { op: 'clip.add', args: { id: 'clp_shape', trackId: 'trk_v1', start: 0, duration: 2, shape: rectShape() } },
      { op: 'clip.add', args: { id: 'clp_video', trackId: 'trk_v1', assetId: 'ast_v', start: 2, duration: 2 } },
    ]);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_v1', start: 4, duration: 2, shape: { shapes: [] } } }])).toThrow(/Invalid clip|at least 1/);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_v1', start: 4, duration: 2, assetId: 'ast_v', shape: rectShape() } }])).toThrow(/no media asset/);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_a1', start: 0, duration: 2, shape: rectShape() } }])).toThrow(/only sit on a video track/);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_v1', start: 4, duration: 2, shape: rectShape(), text: { value: 'Hi' } } }])).toThrow(/either a text layer or a shape layer/);
    expect(() => run(project, [{ op: 'clip.setShape', args: { clipId: 'clp_video', shape: rectShape() } }])).toThrow(/NOT_SHAPE_CLIP|no shape layer/);
    expect(() => run(project, [{ op: 'clip.setShape', args: { clipId: 'clp_shape', shape: { shapes: [{ kind: 'rect' }] } } }])).toThrow(/Invalid shape layer|needs center/);
    expect(() =>
      run(project, [
        {
          op: 'clip.setShape',
          args: {
            clipId: 'clp_shape',
            shape: { shapes: [{ kind: 'path', nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }], keys: [{ at: 5, nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] }] },
          },
        },
      ]),
    ).toThrow(/past the clip's end/);
  });

  it('duplicates a shape clip and merges shape changes across revisions', () => {
    const base = run(fixture(), [
      { op: 'clip.add', args: { id: 'clp_shape', trackId: 'trk_v1', start: 0, duration: 2, shape: rectShape() } },
    ]);
    const duplicated = run(base, [{ op: 'clip.duplicate', args: { clipId: 'clp_shape' } }]);
    expect(duplicated.tracks[0]!.clips).toHaveLength(2);
    expect(duplicated.tracks[0]!.clips[1]!.shape?.shapes[0]!.kind).toBe('rect');

    const ours = run(base, [{ op: 'clip.setShape', args: { clipId: 'clp_shape', shape: rectShape('#00FF00') } }]);
    const theirs = run(base, [{ op: 'clip.setShape', args: { clipId: 'clp_shape', shape: rectShape('#0000FF') } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([{ path: 'tracks/trk_v1/clips/clp_shape/shape', kind: 'both-modified', winner: 'ours' }]);
    expect(merged.project.tracks[0]!.clips[0]!.shape?.shapes[0]!.fill.color).toBe('#00ff00');
    const oneSided = mergeProjects(base, ours, base);
    expect(oneSided.conflicts).toEqual([]);
    expect(oneSided.project.tracks[0]!.clips[0]!.shape?.shapes[0]!.fill.color).toBe('#00ff00');
  });
});
