import { describe, expect, it } from 'vitest';
import { DATA_SERIES_MAX, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_data1234',
    name: 'Data demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: false }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

function rig(): Project {
  return run(fixture(), [{ op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } }]);
}

const dataLink = (key: string): OpInvocation => ({
  op: 'link.add',
  args: {
    id: 'lnk_d',
    target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
    source: { kind: 'data', key, hold: 0.5, loop: true },
  },
});

describe('data series ops', () => {
  it('data.set stores, replaces and sorts series; data.remove drops one', () => {
    let project = run(rig(), [
      { op: 'data.set', args: { key: 'levels', values: [0.2, 0.8, 0.5] } },
      { op: 'data.set', args: { key: 'alpha', values: [1, 2] } },
    ]);
    expect(project.data.map((series) => series.key)).toEqual(['alpha', 'levels']);
    expect(project.data[1]!.values).toEqual([0.2, 0.8, 0.5]);

    project = run(project, [{ op: 'data.set', args: { key: 'levels', values: [0.1, 0.9] } }]);
    expect(project.data).toHaveLength(2);
    expect(project.data[1]!.values).toEqual([0.1, 0.9]);

    project = run(project, [{ op: 'data.remove', args: { key: 'alpha' } }]);
    expect(project.data.map((series) => series.key)).toEqual(['levels']);
    expect(() => run(project, [{ op: 'data.remove', args: { key: 'alpha' } }])).toThrow(/DATA_NOT_FOUND|not in this project/);
  });

  it('refuses invalid values, an oversized table and removing a series a link reads', () => {
    const project = rig();
    expect(() => run(project, [{ op: 'data.set', args: { key: 'bad', values: [] } }])).toThrow(/invalid arguments|Invalid data series|at least 1/i);
    expect(() => run(project, [{ op: 'data.set', args: { key: 'bad', values: ['x'] } }])).toThrow(/invalid arguments|Invalid data series|number/i);
    const many: OpInvocation[] = Array.from({ length: DATA_SERIES_MAX + 1 }, (_unused, index) => ({
      op: 'data.set',
      args: { key: `k${String(index).padStart(2, '0')}`, values: [index] },
    }));
    expect(() => run(project, many)).toThrow(/at most 32|maximum of 32/i);

    const linked = run(project, [{ op: 'data.set', args: { key: 'levels', values: [0.2, 0.8] } }, dataLink('levels')]);
    expect(() => run(linked, [{ op: 'data.remove', args: { key: 'levels' } }])).toThrow(/read by 1 link/);
    const unlinked = run(linked, [{ op: 'link.remove', args: { linkId: 'lnk_d' } }]);
    expect(run(unlinked, [{ op: 'data.remove', args: { key: 'levels' } }]).data).toHaveLength(0);
  });

  it('link.add accepts counter and data sources and refuses a missing data key', () => {
    const project = rig();
    expect(() => run(project, [dataLink('levels')])).toThrow(/not in the project data table/);
    const withData = run(project, [
      { op: 'data.set', args: { key: 'levels', values: [0.2, 0.8] } },
      dataLink('levels'),
      {
        op: 'link.add',
        args: {
          id: 'lnk_c',
          target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
          source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'linear' },
        },
      },
    ]);
    expect(withData.links.map((link) => link.source.kind)).toEqual(['data', 'counter']);
    expect(withData.links[1]!.source).toMatchObject({ kind: 'counter', step: 10, ease: 'linear' });
  });

  it('merges data series from both sides and reports a conflict when both change one', () => {
    const base = rig();
    const ours = run(base, [{ op: 'data.set', args: { key: 'a', values: [1, 2] } }]);
    const theirs = run(base, [{ op: 'data.set', args: { key: 'b', values: [3, 4] } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.data.map((series) => series.key)).toEqual(['a', 'b']);

    const other = run(base, [{ op: 'data.set', args: { key: 'a', values: [9] } }]);
    const clash = mergeProjects(base, ours, other);
    expect(clash.conflicts).toEqual([{ path: 'data/a', kind: 'both-modified', winner: 'ours' }]);
    expect(clash.project.data.find((series) => series.key === 'a')!.values).toEqual([1, 2]);
  });
});
