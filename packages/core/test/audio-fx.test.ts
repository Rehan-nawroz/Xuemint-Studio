import { expect, it } from 'vitest';
import { XuemintError, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, mergeProjects, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_music', kind: 'audio', path: 'assets/ast_music.wav', duration: 10, width: null, height: null },
    ],
    tracks: [
      { id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_music', kind: 'audio', clips: [{ id: 'clp_music', assetId: 'ast_music', start: 0, duration: 2, in: 0 }] },
      { id: 'trk_cap', kind: 'caption', clips: [{ id: 'clp_t', assetId: null, start: 0, duration: 2, in: 0, text: { value: 'Hi' } }] },
    ],
  });
}

function apply(project: Project, op: string, args: Record<string, unknown>): Project {
  return applyBatch(project, { author: A, ops: [{ op, args }] }).project;
}

function failure(project: Project, op: string, args: Record<string, unknown>): XuemintError {
  try {
    apply(project, op, args);
  } catch (error) {
    expect(error).toBeInstanceOf(XuemintError);
    return error as XuemintError;
  }
  throw new Error('expected the operation to fail');
}

it('takes reverb, compressor and multiband on clip.add and fills their defaults', () => {
  const project = apply(fixture(), 'clip.add', {
    id: 'clp_bed',
    trackId: 'trk_music',
    assetId: 'ast_music',
    start: 2,
    duration: 2,
    reverb: { send: 0.5, decay: 2.4, predelay: 30 },
    compressor: { threshold: -20, ratio: 6, attack: 10, release: 120, makeup: 3 },
    multiband: { lowHz: 150, highHz: 5000, low: { threshold: -22, ratio: 4, makeup: 1 }, mid: { ratio: 2 }, high: { ratio: 1 } },
  });
  const clip = project.tracks[1]!.clips.find((candidate) => candidate.id === 'clp_bed')!;
  expect(clip.reverb).toEqual({ send: 0.5, decay: 2.4, predelay: 30 });
  expect(clip.compressor).toEqual({ threshold: -20, ratio: 6, attack: 10, release: 120, makeup: 3 });
  expect(clip.multiband).toEqual({
    lowHz: 150,
    highHz: 5000,
    low: { threshold: -22, ratio: 4, makeup: 1 },
    mid: { threshold: -18, ratio: 2, makeup: 0 },
    high: { threshold: -18, ratio: 1, makeup: 0 },
  });
  const filled = apply(fixture(), 'clip.add', { id: 'clp_def', trackId: 'trk_music', assetId: 'ast_music', start: 2, duration: 2, reverb: {}, compressor: {}, multiband: {} });
  const def = filled.tracks[1]!.clips.find((candidate) => candidate.id === 'clp_def')!;
  expect(def.reverb).toEqual({ send: 0.35, decay: 1.8, predelay: 20 });
  expect(def.compressor).toEqual({ threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 });
  expect(def.multiband).toMatchObject({ lowHz: 200, highHz: 4000, low: { ratio: 3 }, mid: { ratio: 3 }, high: { ratio: 3 } });
});

it('updates and clears reverb, compressor and multiband through clip.update', () => {
  let project = apply(fixture(), 'clip.update', { clipId: 'clp_music', reverb: { send: 0.6 }, compressor: { ratio: 5 }, multiband: { lowHz: 300, highHz: 3000 } });
  let clip = project.tracks[1]!.clips[0]!;
  expect(clip.reverb).toEqual({ send: 0.6, decay: 1.8, predelay: 20 });
  expect(clip.compressor).toEqual({ threshold: -18, ratio: 5, attack: 20, release: 250, makeup: 0 });
  expect(clip.multiband).toMatchObject({ lowHz: 300, highHz: 3000 });
  project = apply(project, 'clip.update', { clipId: 'clp_music', reverb: null, compressor: null, multiband: null });
  clip = project.tracks[1]!.clips[0]!;
  expect(clip.reverb).toBeNull();
  expect(clip.compressor).toBeNull();
  expect(clip.multiband).toBeNull();
});

it('refuses sound FX on text clips and adjustment layers', () => {
  const text = failure(fixture(), 'clip.update', { clipId: 'clp_t', reverb: { send: 0.4 } });
  expect(text.code).toBe('INVALID_ARGS');
  expect(text.message).toMatch(/text layers have no sound/);
  const comp = failure(fixture(), 'clip.update', { clipId: 'clp_t', compressor: { ratio: 4 } });
  expect(comp.message).toMatch(/text layers have no sound/);
  const mb = failure(fixture(), 'clip.update', { clipId: 'clp_t', multiband: { lowHz: 200, highHz: 4000 } });
  expect(mb.message).toMatch(/text layers have no sound/);
  const adjust = failure(fixture(), 'clip.add', { id: 'clp_adj', trackId: 'trk_v1', start: 0, duration: 2, adjustment: true, reverb: { send: 0.5 } });
  expect(adjust.message).toMatch(/adjustment layer has no sound/);
});

it('merges reverb, compressor and multiband as scalars', () => {
  const base = fixture();
  const ours = apply(base, 'clip.update', { clipId: 'clp_music', reverb: { send: 0.5, decay: 2, predelay: 10 } });
  const theirs = apply(base, 'clip.update', { clipId: 'clp_music', compressor: { threshold: -24, ratio: 8, attack: 5, release: 80, makeup: 2 } });
  const merged = mergeProjects(base, ours, theirs);
  expect(merged.conflicts).toEqual([]);
  const clip = merged.project.tracks[1]!.clips[0]!;
  expect(clip.reverb).toEqual({ send: 0.5, decay: 2, predelay: 10 });
  expect(clip.compressor).toEqual({ threshold: -24, ratio: 8, attack: 5, release: 80, makeup: 2 });
  const conflict = mergeProjects(base, ours, apply(base, 'clip.update', { clipId: 'clp_music', reverb: { send: 0.9, decay: 2, predelay: 10 } }));
  expect(conflict.conflicts.some((entry) => entry.path.endsWith('/reverb'))).toBe(true);
});
