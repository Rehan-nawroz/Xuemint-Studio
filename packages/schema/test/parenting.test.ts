import { describe, expect, it } from 'vitest';
import {
  MAX_PARENT_DEPTH,
  SCHEMA_VERSION,
  canBeParentLayer,
  childrenOf,
  composeParentTransform,
  parentChain,
  parentDepth,
  parentIdsOf,
  parentProblem,
  parseProject,
  resolveParentTransform,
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
    id: 'prj_parent',
    name: 'Parenting test',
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

describe('A24 parenting schema', () => {
  it('defaults parentId to null and nullObject to false, and parses a null object and a parented clip', () => {
    const plain = parseProject(doc({ tracks: [videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v' })])] }));
    expect(plain.tracks[0]!.clips[0]!.parentId).toBeNull();
    expect(plain.tracks[0]!.clips[0]!.nullObject).toBe(false);

    const parsed = parseProject(
      doc({
        tracks: [
          videoTrack('trk_a', [
            clip('clp_null', { nullObject: true, x: 0.4, y: 0.6, scale: 1.5, rotation: 30 }),
            clip('clp_child', { assetId: 'ast_v', parentId: 'clp_null', x: 0.7 }),
            clip('clp_grand', { assetId: 'ast_i', parentId: 'clp_child' }),
          ]),
        ],
      }),
    );
    const clips = parsed.tracks[0]!.clips;
    expect(clips[0]!.nullObject).toBe(true);
    expect(clips[0]!.assetId).toBeNull();
    expect(clips[1]!.parentId).toBe('clp_null');
    expect(clips[2]!.parentId).toBe('clp_child');
    expect(parentChain(clips, clips[2]!)).toEqual([clips[1], clips[0]]);
    expect(parentDepth(clips, clips[2]!)).toBe(2);
    expect(parentIdsOf(parsed.tracks)).toEqual(new Set(['clp_null', 'clp_child']));
    expect(childrenOf(parsed.tracks, 'clp_null').map((c) => c.id)).toEqual(['clp_child']);
    expect(canBeParentLayer(clips[0]!)).toBe(true);
    expect(canBeParentLayer(clips[1]!)).toBe(true);
  });

  it('refuses self, missing, non-video, text, adjustment and cyclic parents', () => {
    const bad = (clips: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) =>
      parseProject(doc({ tracks: [videoTrack('trk_a', clips)], ...extra }));
    expect(() => bad([clip('clp_a', { assetId: 'ast_v', parentId: 'clp_a' })])).toThrow(/cannot be its own parent/);
    expect(() => bad([clip('clp_a', { assetId: 'ast_v', parentId: 'clp_missing' })])).toThrow(/not found/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            { id: 'trk_audio', kind: 'audio', clips: [clip('clp_snd', { assetId: 'ast_a' })] },
            videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v', parentId: 'clp_snd' })]),
          ],
        }),
      ),
    ).toThrow(/must be on a video track/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [clip('clp_txt', { text: { value: 'Hi' } }), clip('clp_a', { assetId: 'ast_v', parentId: 'clp_txt' })]),
          ],
        }),
      ),
    ).toThrow(/text layers cannot be parents/);
    expect(() =>
      bad([
        clip('clp_adj', { adjustment: true }),
        clip('clp_a', { assetId: 'ast_v', parentId: 'clp_adj' }),
      ]),
    ).toThrow(/adjustment layers have no transform/);
    expect(() =>
      bad([
        clip('clp_a', { assetId: 'ast_v', parentId: 'clp_b' }),
        clip('clp_b', { assetId: 'ast_i', parentId: 'clp_a' }),
      ]),
    ).toThrow(/cycle/);
    expect(() => bad([clip('clp_a', { assetId: 'ast_v', parentId: 'clp_b' }), clip('clp_b', { assetId: 'ast_i', parentId: 'clp_b' })])).toThrow(
      /cannot be its own parent/,
    );
  });

  it('caps parent chains at MAX_PARENT_DEPTH', () => {
    const chain = (count: number) => {
      const clips: Array<Record<string, unknown>> = [clip('clp_0', { nullObject: true })];
      for (let i = 1; i < count; i += 1) clips.push(clip(`clp_${i}`, { assetId: 'ast_v', parentId: `clp_${i - 1}` }));
      return clips;
    };
    const ok = parseProject(doc({ tracks: [videoTrack('trk_a', chain(MAX_PARENT_DEPTH + 1))] }));
    expect(parentDepth(ok.tracks[0]!.clips, ok.tracks[0]!.clips[MAX_PARENT_DEPTH]!)).toBe(MAX_PARENT_DEPTH);
    expect(() => parseProject(doc({ tracks: [videoTrack('trk_a', chain(MAX_PARENT_DEPTH + 2))] }))).toThrow(/deeper than 8 levels/);
  });

  it('refuses media, text, picture-only fields and sound on a null object', () => {
    const bad = (extra: Record<string, unknown>) => parseProject(doc({ tracks: [videoTrack('trk_a', [clip('clp_n', { nullObject: true, ...extra })])] }));
    expect(() => bad({ assetId: 'ast_v' })).toThrow(/has no media/);
    expect(() => bad({ text: { value: 'Hi' } })).toThrow(/has no text/);
    expect(() => bad({ adjustment: true })).toThrow(/either an adjustment layer or a null object/);
    expect(() => bad({ matte: { clipId: 'clp_x' } })).toThrow(/mattes are for picture clips/);
    expect(() => bad({ transition: { kind: 'dissolve', duration: 0.5 } })).toThrow(/transitions attach to picture clips/);
    expect(() => bad({ speed: 2 })).toThrow(/speed stays 1/);
    expect(() => bad({ volume: 0.5 })).toThrow(/sound controls are for media clips/);
    expect(() => bad({ fadeIn: 0.5 })).toThrow(/fades are for media clips/);
    expect(() => bad({ effects: [{ id: 'rgb-split', strength: 1 }] })).toThrow(/visual effects are for picture clips/);
    expect(() => bad({ brightness: 0.2 })).toThrow(/colour grading is for picture clips/);
    expect(() => bad({ motionEdge: 'mirror' })).toThrow(/edge fill is for picture clips/);
    expect(() => bad({ keyframes: { speed: [{ at: 0, value: 1 }] } })).toThrow(/speed keyframes are for media clips/);
    expect(() => bad({ keyframes: { volume: [{ at: 0, value: 1 }] } })).toThrow(/volume keyframes are for media clips/);
    const ok = parseProject(
      doc({
        tracks: [
          videoTrack('trk_a', [
            clip('clp_n', {
              nullObject: true,
              x: 0.25,
              y: 0.75,
              scale: 2,
              rotation: 45,
              motion: 'pan-right',
              keyframes: { x: [{ at: 0, value: 0.2 }, { at: 2, value: 0.8 }], rotation: [{ at: 0, value: 0 }, { at: 2, value: 90 }] },
            }),
          ]),
        ],
      }),
    );
    expect(ok.tracks[0]!.clips[0]!.nullObject).toBe(true);
    expect(ok.tracks[0]!.clips[0]!.keyframes.x).toHaveLength(2);
  });

  it('refuses null objects and parented clips off video tracks, and parentId on text and adjustment clips', () => {
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [clip('clp_n', { nullObject: true })]),
            { id: 'trk_cap', kind: 'caption', clips: [clip('clp_txt', { text: { value: 'Hi' } })] },
          ],
        }),
      ),
    ).not.toThrow();
    expect(() =>
      parseProject(
        doc({ tracks: [{ id: 'trk_cap', kind: 'caption', clips: [clip('clp_n', { nullObject: true })] }] }),
      ),
    ).toThrow(/null object and can only sit on a video track/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            { id: 'trk_audio', kind: 'audio', clips: [clip('clp_snd', { assetId: 'ast_a', parentId: 'clp_x' })] },
            videoTrack('trk_a', [clip('clp_x', { nullObject: true })]),
          ],
        }),
      ),
    ).toThrow(/has a parent and can only sit on a video track/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [clip('clp_x', { nullObject: true })]),
            { id: 'trk_cap', kind: 'caption', clips: [clip('clp_txt', { text: { value: 'Hi' }, parentId: 'clp_x' })] },
          ],
        }),
      ),
    ).toThrow(/text layers keep their own animation/);
    expect(() =>
      parseProject(
        doc({
          tracks: [
            videoTrack('trk_a', [clip('clp_x', { nullObject: true }), clip('clp_adj', { adjustment: true, parentId: 'clp_x' })]),
          ],
        }),
      ),
    ).toThrow(/adjustment layer has no transform of its own/);
  });

  it('validates parents inside a composition against that composition only', () => {
    const comp = {
      id: 'cmp_1',
      name: 'Rig',
      tracks: [
        videoTrack('trk_c', [
          clip('clp_null', { nullObject: true }),
          clip('clp_child', { assetId: 'ast_v', parentId: 'clp_null' }),
        ]),
      ],
    };
    const ok = parseProject(doc({ tracks: [videoTrack('trk_root', [clip('clp_root', { assetId: 'ast_v' })])], compositions: [comp] }));
    expect(ok.compositions[0]!.tracks[0]!.clips[1]!.parentId).toBe('clp_null');
    expect(() =>
      parseProject(
        doc({
          tracks: [videoTrack('trk_root', [clip('clp_root', { assetId: 'ast_v' })])],
          compositions: [{ ...comp, tracks: [videoTrack('trk_c', [clip('clp_child', { assetId: 'ast_v', parentId: 'clp_root' })])] }],
        }),
      ),
    ).toThrow(/not found on this timeline/);
  });

  it('composes parent transforms around the parent centre in pixel space and multiplies scale / adds rotation', () => {
    const child = { x: 0.6, y: 0.5, scale: 0.5, rotation: 10 };
    const parent = { x: 0.5, y: 0.5, scale: 2, rotation: 0 };
    const scaled = composeParentTransform(child, parent, 16 / 9);
    expect(scaled.x).toBeCloseTo(0.7, 9);
    expect(scaled.y).toBeCloseTo(0.5, 9);
    expect(scaled.scale).toBeCloseTo(1, 9);
    expect(scaled.rotation).toBeCloseTo(10, 9);

    const turned = composeParentTransform(child, { x: 0.5, y: 0.5, scale: 1, rotation: 90 }, 16 / 9);
    expect(turned.x).toBeCloseTo(0.5, 9);
    expect(turned.y).toBeCloseTo(0.5 + 0.1 * (16 / 9), 9);
    expect(turned.rotation).toBeCloseTo(100, 9);

    /* A parent at rest drags the child to its position: the child's centre is in parent space. */
    const dragged = composeParentTransform({ x: 0.5, y: 0.5, scale: 1, rotation: 0 }, { x: 0.3, y: 0.5, scale: 1, rotation: 0 }, 16 / 9);
    expect(dragged.x).toBeCloseTo(0.3, 9);
    expect(dragged.y).toBeCloseTo(0.5, 9);

    const root = { x: 0.5, y: 0.5, scale: 2, rotation: 0 };
    const mid = { x: 0.6, y: 0.5, scale: 1, rotation: 0 };
    const own = { x: 0.6, y: 0.5, scale: 1, rotation: 0 };
    const world = resolveParentTransform(own, [mid, root], 16 / 9);
    /* mid maps the child 0.1 right of the anchor to 0.7; root scales that offset to 0.9. */
    expect(world.x).toBeCloseTo(0.9, 9);
    expect(world.scale).toBeCloseTo(2, 9);
    expect(resolveParentTransform(own, [], 16 / 9)).toEqual(own);
  });

  it('reports parent problems directly for core callers', () => {
    const tracks = [
      videoTrack('trk_a', [
        clip('clp_null', { nullObject: true }),
        clip('clp_a', { assetId: 'ast_v', parentId: 'clp_null' }),
        clip('clp_b', { assetId: 'ast_v', parentId: 'clp_a' }),
      ]),
    ];
    const clips = tracks[0]!.clips;
    expect(parentProblem(tracks, clips[0]!)).toBeNull();
    expect(parentProblem(tracks, clips[1]!)).toBeNull();
    expect(parentProblem(tracks, { ...clips[0]!, parentId: 'clp_b' })).toMatch(/cycle/);
    expect(parentProblem(tracks, { ...clips[0]!, parentId: 'clp_missing' })).toMatch(/not found/);
  });
});
