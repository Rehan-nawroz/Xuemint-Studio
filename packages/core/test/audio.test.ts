import { describe, expect, it } from 'vitest';
import { AUDIO_ANALYSIS_MAX, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_audio1234',
    name: 'Audio demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_s', kind: 'video', path: 'assets/s.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
      { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false },
      { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [] },
      { id: 'trk_v2', kind: 'video', clips: [] },
      { id: 'trk_a1', kind: 'audio', clips: [] },
    ],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

function rig(): Project {
  return run(fixture(), [
    { op: 'clip.add', args: { id: 'clp_a', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_b', trackId: 'trk_v2', assetId: 'ast_i', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_s', trackId: 'trk_a1', assetId: 'ast_a', start: 0, duration: 4 } },
    { op: 'clip.add', args: { id: 'clp_silent', trackId: 'trk_v2', assetId: 'ast_s', start: 0, duration: 2 } },
  ]);
}

const analysis = {
  assetId: 'ast_a',
  bpm: 120,
  beatInterval: 0.5,
  beats: [1.5, 0.5, 2.5],
  onsets: [1.0, 0.25],
  energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5] },
};

describe('audio analysis ops', () => {
  it('audio.analyze stores, sorts and replaces an analysis; audio.remove drops it', () => {
    let project = run(rig(), [{ op: 'audio.analyze', args: analysis }]);
    expect(project.audio).toHaveLength(1);
    expect(project.audio[0]).toEqual({
      assetId: 'ast_a',
      bpm: 120,
      beatInterval: 0.5,
      beats: [0.5, 1.5, 2.5],
      onsets: [0.25, 1.0],
      energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5] },
    });

    project = run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_a', beats: [0.25] } }]);
    expect(project.audio).toHaveLength(1);
    expect(project.audio[0]).toEqual({ assetId: 'ast_a', bpm: null, beatInterval: null, beats: [0.25], onsets: [], energy: null });

    project = run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_v', beats: [0.5] } }]);
    expect(project.audio.map((entry) => entry.assetId)).toEqual(['ast_a', 'ast_v']);

    project = run(project, [{ op: 'audio.remove', args: { assetId: 'ast_v' } }]);
    expect(project.audio.map((entry) => entry.assetId)).toEqual(['ast_a']);
    expect(() => run(project, [{ op: 'audio.remove', args: { assetId: 'ast_v' } }])).toThrow(/no stored audio analysis/);
  });

  it('refuses analysing an image or silent video, a missing asset, invalid energy and too many analyses', () => {
    const project = rig();
    expect(() => run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_i' } }])).toThrow(/has no sound to analyse/);
    expect(() => run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_s' } }])).toThrow(/has no sound to analyse/);
    expect(() => run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_missing' } }])).toThrow(/No asset ast_missing/);
    expect(() => run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_a', energy: { start: 0, hop: 0.05, values: [1.5] } } }])).toThrow(/invalid arguments|Invalid audio analysis/i);
    expect(() => run(project, [{ op: 'audio.analyze', args: { assetId: 'ast_a', beats: [0.5], nope: 1 } }])).toThrow(/nope|unrecognized|invalid/i);
    let full = project;
    for (let index = 0; index < AUDIO_ANALYSIS_MAX; index += 1) {
      full = { ...full, audio: [...full.audio, { assetId: `ast_${index}`, bpm: null, beatInterval: null, beats: [], onsets: [], energy: null }] };
    }
    expect(() => run(full, [{ op: 'audio.analyze', args: { assetId: 'ast_a' } }])).toThrow(/maximum of 32 audio analyses/);
  });

  it('requires a stored analysis for audio links and refuses removing an analysis an audio link reads', () => {
    let project = rig();
    const linkOp = {
      op: 'link.add',
      args: {
        id: 'lnk_pulse',
        target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
        source: { kind: 'audio', clipId: 'clp_s', feature: 'beat', decay: 0.2 },
        map: { scale: 0.1, offset: 1 },
      },
    };
    expect(() => run(project, [linkOp])).toThrow(/has no audio analysis yet/);
    expect(() => run(project, [{ op: 'link.add', args: { ...linkOp.args, source: { kind: 'audio', clipId: 'clp_silent' } } }])).toThrow(/has no sound to analyse/);

    project = run(project, [{ op: 'audio.analyze', args: analysis }, linkOp]);
    expect(project.links).toHaveLength(1);
    expect(project.links[0]!.source).toEqual({ kind: 'audio', clipId: 'clp_s', feature: 'beat', attack: 0, decay: 0.2, delay: 0 });
    expect(() => run(project, [{ op: 'audio.remove', args: { assetId: 'ast_a' } }])).toThrow(/has no audio analysis yet/);

    project = run(project, [{ op: 'link.remove', args: { linkId: 'lnk_pulse' } }, { op: 'audio.remove', args: { assetId: 'ast_a' } }]);
    expect(project.audio).toEqual([]);
  });

  it('clears audio links and the analysis when their clip or asset goes away', () => {
    let project = run(rig(), [
      { op: 'audio.analyze', args: analysis },
      { op: 'link.add', args: { id: 'lnk_pulse', target: { kind: 'clip', clipId: 'clp_a', property: 'scale' }, source: { kind: 'audio', clipId: 'clp_s', feature: 'beat' } } },
      { op: 'link.add', args: { id: 'lnk_ramp', target: { kind: 'clip', clipId: 'clp_b', property: 'opacity' }, source: { kind: 'ramp' } } },
    ]);
    const removedSource = run(project, [{ op: 'clip.remove', args: { clipId: 'clp_s' } }]);
    expect(removedSource.links.map((link) => link.id)).toEqual(['lnk_ramp']);
    expect(removedSource.audio).toHaveLength(1);

    expect(() => run(project, [{ op: 'asset.remove', args: { assetId: 'ast_a' } }])).toThrow(/used by 1 clip/);
    const forced = run(project, [{ op: 'asset.remove', args: { assetId: 'ast_a', force: true } }]);
    expect(forced.assets.some((asset) => asset.id === 'ast_a')).toBe(false);
    expect(forced.audio).toEqual([]);
    expect(forced.links.map((link) => link.id)).toEqual(['lnk_ramp']);
  });

  it('merges audio analyses three-way', () => {
    const base = run(rig(), [{ op: 'audio.analyze', args: { assetId: 'ast_a', beats: [0.5] } }]);
    const ours = run(base, [{ op: 'audio.analyze', args: { assetId: 'ast_a', beats: [0.5, 1.5] } }]);
    const theirs = run(base, [{ op: 'audio.analyze', args: { assetId: 'ast_v', beats: [0.25] } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.project.audio.map((entry) => entry.assetId)).toEqual(['ast_a', 'ast_v']);
    expect(merged.project.audio.find((entry) => entry.assetId === 'ast_a')!.beats).toEqual([0.5, 1.5]);
    expect(merged.conflicts).toEqual([]);

    const both = run(base, [{ op: 'audio.analyze', args: { assetId: 'ast_a', beats: [0.75] } }]);
    const conflict = mergeProjects(base, ours, both);
    expect(conflict.project.audio.find((entry) => entry.assetId === 'ast_a')!.beats).toEqual([0.5, 1.5]);
    expect(conflict.conflicts.some((entry) => entry.path.startsWith('audio/'))).toBe(true);
  });
});
