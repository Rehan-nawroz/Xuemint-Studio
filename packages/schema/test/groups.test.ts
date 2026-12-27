import { describe, expect, it } from 'vitest';
import {
  GROUP_KEYFRAME_PROPERTIES,
  MAX_GROUPS,
  SCHEMA_VERSION,
  groupHasEffect,
  groupMembers,
  groupOf,
  groupOpacityAt,
  groupProblem,
  groupSpan,
  groupTableProblem,
  groupTransformAt,
  parseProject,
} from '../src/index.js';

const asset = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };
const still = { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false };
const audio = { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true };

const clip = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  start: 0,
  duration: 2,
  ...extra,
});

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_groups',
    name: 'Groups test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [],
    assets: [asset, still, audio],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });

describe('A25 layer groups schema', () => {
  it('defaults groups to [] and groupId to null, and parses a group with members and defaults', () => {
    const plain = parseProject(doc({ tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v' })])] }));
    expect(plain.groups).toEqual([]);
    expect(plain.tracks[0]!.clips[0]!.groupId).toBeNull();

    const parsed = parseProject(
      doc({
        groups: [{ id: 'grp_rig', name: 'Rig' }],
        tracks: [
          videoTrack('trk_a', [
            clip('clp_a', { assetId: 'ast_v', groupId: 'grp_rig' }),
            clip('clp_null', { nullObject: true, groupId: 'grp_rig' }),
            clip('clp_comp', { compId: 'cmp_a', groupId: 'grp_rig' }),
          ]),
        ],
        compositions: [{ id: 'cmp_a', name: 'Comp', tracks: [videoTrack('trk_c', [clip('clp_in', { assetId: 'ast_i' })])] }],
      }),
    );
    const group = parsed.groups[0]!;
    expect(group.id).toBe('grp_rig');
    expect(group.name).toBe('Rig');
    expect(group.collapsed).toBe(false);
    expect(group.x).toBe(0.5);
    expect(group.y).toBe(0.5);
    expect(group.scale).toBe(1);
    expect(group.rotation).toBe(0);
    expect(group.opacity).toBe(1);
    expect(group.motion).toBe('none');
    expect(group.motionStrength).toBe(1);
    expect(group.look).toBe('none');
    expect(group.lookStrength).toBe(1);
    expect(group.invert).toBe(0);
    expect(group.selective).toBeNull();
    expect(group.effects).toEqual([]);
    expect(group.keyframes).toEqual({});
    expect(parsed.tracks[0]!.clips.map((c) => c.groupId)).toEqual(['grp_rig', 'grp_rig', 'grp_rig']);
    expect(groupHasEffect(group)).toBe(false);
  });

  it('finds groups, members and the group span, and evaluates keyframes and motion on the group span', () => {
    const parsed = parseProject(
      doc({
        groups: [
          {
            id: 'grp_rig',
            name: 'Rig',
            x: 0.2,
            y: 0.5,
            keyframes: {
              x: [{ at: 0, value: 0.2 }, { at: 2, value: 0.6 }],
              opacity: [{ at: 0, value: 1 }, { at: 2, value: 0.2 }],
            },
          },
          { id: 'grp_pan', motion: 'pan-right', motionStrength: 1 },
        ],
        tracks: [
          videoTrack('trk_a', [
            clip('clp_a', { assetId: 'ast_v', start: 1, duration: 2, groupId: 'grp_rig' }),
            clip('clp_b', { assetId: 'ast_i', start: 0.5, duration: 1, groupId: 'grp_rig' }),
            clip('clp_c', { assetId: 'ast_v', start: 0, duration: 2, groupId: 'grp_pan' }),
          ]),
        ],
      }),
    );
    expect(groupOf(parsed, 'grp_rig')?.name).toBe('Rig');
    expect(groupOf(parsed, 'grp_missing')).toBeUndefined();
    expect(groupOf(parsed, null)).toBeUndefined();
    expect(groupMembers(parsed.tracks, 'grp_rig').map((c) => c.id)).toEqual(['clp_b', 'clp_a']);
    const span = groupSpan(parsed.tracks, 'grp_rig');
    expect(span).toEqual({ start: 0.5, end: 3, duration: 2.5 });
    expect(groupSpan(parsed.tracks, 'grp_missing')).toEqual({ start: 0, end: 0, duration: 0 });
    const rig = groupOf(parsed, 'grp_rig')!;
    /* Keyframes ride on the group's own span: at film 0.5 s local is 0 (x 0.2), at 2.5 s local is 2 (x 0.6). */
    expect(groupTransformAt(rig, span, 0.5).x).toBeCloseTo(0.2, 6);
    expect(groupTransformAt(rig, span, 1.5).x).toBeCloseTo(0.4, 6);
    expect(groupTransformAt(rig, span, 2.5).x).toBeCloseTo(0.6, 6);
    expect(groupTransformAt(rig, span, 3).x).toBeCloseTo(0.6, 6);
    expect(groupOpacityAt(rig, span, 0.5)).toBeCloseTo(1, 6);
    expect(groupOpacityAt(rig, span, 1.5)).toBeCloseTo(0.6, 6);
    expect(groupOpacityAt(rig, span, 2.5)).toBeCloseTo(0.2, 6);
    /* pan-right shifts the group by 0.06 at the end of its span. */
    const pan = groupOf(parsed, 'grp_pan')!;
    const panSpan = groupSpan(parsed.tracks, 'grp_pan');
    expect(groupTransformAt(pan, panSpan, 0).x).toBeCloseTo(0.5, 6);
    expect(groupTransformAt(pan, panSpan, 2).x).toBeCloseTo(0.56, 6);
    expect(groupHasEffect(rig)).toBe(true);
  });

  it('refuses unknown groups, text clips, adjustment layers, comp-internal clips and non-video tracks', () => {
    const bad = (overrides: Record<string, unknown>) => () => parseProject(doc(overrides));
    expect(bad({ tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v', groupId: 'grp_missing' })])] })).toThrow(/Layer group grp_missing was not found/);
    expect(
      bad({
        groups: [{ id: 'grp_a' }],
        tracks: [{ id: 'trk_cap', kind: 'caption', clips: [clip('clp_t', { text: { value: 'Hi' }, groupId: 'grp_a' })] }],
      }),
    ).toThrow(/text layer/);
    expect(
      bad({
        groups: [{ id: 'grp_a' }],
        tracks: [videoTrack('trk_a', [clip('clp_adj', { adjustment: true, groupId: 'grp_a' })])],
      }),
    ).toThrow(/adjustment layer/);
    expect(
      bad({
        groups: [{ id: 'grp_a' }],
        tracks: [videoTrack('trk_a', [clip('clp_empty', { groupId: 'grp_a' })])],
      }),
    ).toThrow(/has no transform to group/);
    expect(
      bad({
        groups: [{ id: 'grp_a' }],
        tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v' })])],
        compositions: [{ id: 'cmp_a', tracks: [videoTrack('trk_c', [clip('clp_in', { assetId: 'ast_i', groupId: 'grp_a' })])] }],
      }),
    ).toThrow(/inside a composition/);
    expect(
      bad({
        groups: [{ id: 'grp_a' }],
        tracks: [{ id: 'trk_audio', kind: 'audio', clips: [clip('clp_au', { assetId: 'ast_a', groupId: 'grp_a' })] }],
      }),
    ).toThrow(/video track/);
  });

  it('refuses duplicate group ids, too many groups and out-of-range or unsorted group keyframes', () => {
    expect(() => parseProject(doc({ groups: [{ id: 'grp_a' }, { id: 'grp_a' }] }))).toThrow(/used more than once/);
    const many = Array.from({ length: MAX_GROUPS + 1 }, (_, i) => ({ id: `grp_${i}` }));
    expect(() => parseProject(doc({ groups: many }))).toThrow(/at most 32 layer groups/);
    expect(() => parseProject(doc({ groups: [{ id: 'grp_a', keyframes: { x: [{ at: 1, value: 0.5 }, { at: 1, value: 0.6 }] } }] }))).toThrow(/strictly ascending/);
    expect(() => parseProject(doc({ groups: [{ id: 'grp_a', keyframes: { scale: [{ at: 0, value: 50 }] } }] }))).toThrow(/outside 0.05..10/);
    expect(() => parseProject(doc({ groups: [{ id: 'grp_a', keyframes: { opacity: [{ at: 0, value: 2 }] } }] }))).toThrow(/outside 0..1/);
    expect(GROUP_KEYFRAME_PROPERTIES).toEqual(['scale', 'x', 'y', 'rotation', 'opacity']);
  });

  it('validates group membership through groupProblem and the group table through groupTableProblem', () => {
    const parsed = parseProject(
      doc({
        groups: [{ id: 'grp_a' }],
        tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v', groupId: 'grp_a' })])],
      }),
    );
    const member = parsed.tracks[0]!.clips[0]!;
    expect(groupProblem(parsed, member, 'video')).toBeNull();
    expect(groupProblem(parsed, { ...member, groupId: null }, 'video')).toBeNull();
    expect(groupProblem(parsed, { ...member, groupId: 'grp_x' }, 'video')).toMatch(/was not found/);
    expect(groupProblem(parsed, member, 'audio')).toMatch(/video tracks/);
    expect(groupProblem(parsed, { ...member, text: { value: 'x' } }, 'video')).toMatch(/text layer/);
    expect(groupProblem(parsed, { ...member, adjustment: true }, 'video')).toMatch(/adjustment layer/);
    expect(groupTableProblem(parsed.groups)).toBeNull();
    expect(groupTableProblem([{ ...parsed.groups[0]!, id: 'grp_a' }, { ...parsed.groups[0]!, id: 'grp_a' }])).toMatch(/unique/);
  });
});
