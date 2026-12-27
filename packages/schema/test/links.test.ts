import { describe, expect, it } from 'vitest';
import {
  LINK_DEPTH,
  MAX_LINKS,
  SCHEMA_VERSION,
  describeLink,
  linkFor,
  linkHash01,
  linkTableProblem,
  linkTargetKey,
  linkValueAt,
  loopValue,
  oscillateValue,
  parseProject,
  rampValue,
  randomValue,
  wiggleValue,
  type Link,
} from '../src/index.js';

const asset = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };
const audio = { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true };

const clip = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  start: 0,
  duration: 4,
  ...extra,
});

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_links',
    name: 'Links test',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [],
    assets: [asset, audio],
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const videoTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'video', clips });
const audioTrack = (id: string, clips: Array<Record<string, unknown>>) => ({ id, kind: 'audio', clips });

const link = (id: string, target: Record<string, unknown>, source: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id,
  target,
  source,
  ...extra,
});

const baseTracks = () => [
  videoTrack('trk_a', [clip('clp_a', { assetId: 'ast_v' }), clip('clp_b', { assetId: 'ast_v', start: 1 })]),
  audioTrack('trk_s', [clip('clp_s', { assetId: 'ast_a' })]),
];

describe('A26 property links schema', () => {
  it('defaults links to [] and fills link, map, delay and generator defaults', () => {
    const plain = parseProject(doc({ tracks: baseTracks() }));
    expect(plain.links).toEqual([]);

    const parsed = parseProject(
      doc({
        tracks: baseTracks(),
        links: [
          link('lnk_w', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'wiggle' }),
          link('lnk_l', { kind: 'clip', clipId: 'clp_a', property: 'y' }, { kind: 'loop' }),
          link('lnk_o', { kind: 'clip', clipId: 'clp_a', property: 'rotation' }, { kind: 'oscillate' }),
          link('lnk_r', { kind: 'clip', clipId: 'clp_a', property: 'scale' }, { kind: 'ramp' }),
          link('lnk_n', { kind: 'clip', clipId: 'clp_a', property: 'opacity' }, { kind: 'random' }),
          link('lnk_c', { kind: 'clip', clipId: 'clp_b', property: 'x' }, { kind: 'clip', clipId: 'clp_a', property: 'x' }),
          link('lnk_g', { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, { kind: 'group', groupId: 'grp_rig', property: 'scale' }),
        ],
        groups: [{ id: 'grp_rig', name: 'Rig' }],
      }),
    );
    const [w, l, o, r, n, c, g] = parsed.links;
    expect(w).toEqual({
      id: 'lnk_w',
      target: { kind: 'clip', clipId: 'clp_a', property: 'x' },
      source: { kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 1, octaves: 1 },
      map: { scale: 1, offset: 0, clamp: true },
      enabled: true,
    });
    expect(l!.source).toEqual({ kind: 'loop', period: 2, from: 0, to: 1, ease: 'linear' });
    expect(o!.source).toEqual({ kind: 'oscillate', frequency: 1, amplitude: 0.05, phase: 0, waveform: 'sine' });
    expect(r!.source).toEqual({ kind: 'ramp', from: 0, to: 1, start: 0, end: 1, ease: 'linear' });
    expect(n!.source).toEqual({ kind: 'random', seed: 1, min: 0, max: 1, hold: 0 });
    expect(c!.source).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'x', delay: 0 });
    expect(g!.source).toEqual({ kind: 'group', groupId: 'grp_rig', property: 'scale', delay: 0 });
  });

  it('accepts every target and source property and rejects unknown ones', () => {
    const targets = [
      ['clip', 'x'],
      ['clip', 'y'],
      ['clip', 'scale'],
      ['clip', 'rotation'],
      ['clip', 'opacity'],
      ['clip', 'volume'],
    ] as const;
    for (const [kind, property] of targets) {
      const parsed = parseProject(
        doc({
          tracks: baseTracks(),
          links: [link('lnk_t', { kind, clipId: 'clp_a', property }, { kind: 'ramp', from: 0.5, to: 0.5 })],
        }),
      );
      expect(parsed.links[0]!.target).toEqual({ kind, clipId: 'clp_a', property });
    }
    for (const property of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) {
      const parsed = parseProject(
        doc({
          tracks: baseTracks(),
          groups: [{ id: 'grp_rig' }],
          links: [link('lnk_g', { kind: 'group', groupId: 'grp_rig', property }, { kind: 'ramp', from: 0.5, to: 0.5 })],
        }),
      );
      expect(parsed.links[0]!.target).toEqual({ kind: 'group', groupId: 'grp_rig', property });
    }
    expect(() =>
      parseProject(doc({ tracks: baseTracks(), links: [link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'brightness' }, { kind: 'wiggle' })] })),
    ).toThrow();
    expect(() =>
      parseProject(doc({ tracks: baseTracks(), links: [link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'clip', clipId: 'clp_b', property: 'bogus' })] })),
    ).toThrow();
    expect(() =>
      parseProject(doc({ tracks: baseTracks(), links: [link('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'noise' })] })),
    ).toThrow();
  });

  it('refuses missing targets and sources, text and adjustment targets, caption tracks and comp-internal clips', () => {
    const bad = (links: Array<Record<string, unknown>>) => () => parseProject(doc({ tracks: baseTracks(), links }));
    expect(bad([link('lnk_a', { kind: 'clip', clipId: 'clp_missing', property: 'x' }, { kind: 'wiggle' })])).toThrow(/target clip clp_missing was not found/);
    expect(bad([link('lnk_a', { kind: 'group', groupId: 'grp_missing', property: 'x' }, { kind: 'wiggle' })])).toThrow(/target layer group grp_missing was not found/);
    expect(bad([link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'clip', clipId: 'clp_missing', property: 'x' })])).toThrow(/source clip clp_missing was not found/);
    expect(bad([link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'group', groupId: 'grp_missing', property: 'x' })])).toThrow(/source layer group grp_missing was not found/);
    expect(() =>
      parseProject(
        doc({
          tracks: [videoTrack('trk_a', [clip('clp_t', { text: { value: 'Hi' } })])],
          links: [link('lnk_a', { kind: 'clip', clipId: 'clp_t', property: 'x' }, { kind: 'wiggle' })],
        }),
      ),
    ).toThrow(/text layer/);
    expect(() =>
      parseProject(
        doc({
          tracks: [videoTrack('trk_a', [clip('clp_adj', { adjustment: true })])],
          links: [link('lnk_a', { kind: 'clip', clipId: 'clp_adj', property: 'x' }, { kind: 'wiggle' })],
        }),
      ),
    ).toThrow(/adjustment layer/);
    expect(() =>
      parseProject(
        doc({
          tracks: [{ id: 'trk_cap', kind: 'caption', clips: [clip('clp_cap', { text: { value: 'Hi' } })] }],
          links: [link('lnk_a', { kind: 'clip', clipId: 'clp_cap', property: 'x' }, { kind: 'wiggle' })],
        }),
      ),
    ).toThrow(/caption track/);
    expect(() =>
      parseProject(
        doc({
          tracks: baseTracks(),
          compositions: [{ id: 'cmp_a', name: 'Comp', width: 320, height: 180, tracks: [videoTrack('trk_in', [clip('clp_in', { assetId: 'ast_v' })])] }],
          links: [link('lnk_a', { kind: 'clip', clipId: 'clp_in', property: 'x' }, { kind: 'wiggle' })],
        }),
      ),
    ).toThrow(/root-film clips/);
  });

  it('refuses duplicate ids, duplicate targets, self-links, cycles, deep chains and too many links', () => {
    expect(() =>
      parseProject(
        doc({
          tracks: baseTracks(),
          links: [
            link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'wiggle' }),
            link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'y' }, { kind: 'wiggle' }),
          ],
        }),
      ),
    ).toThrow(/used more than once/);
    expect(() =>
      parseProject(
        doc({
          tracks: baseTracks(),
          links: [
            link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'wiggle' }),
            link('lnk_b', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'oscillate' }),
          ],
        }),
      ),
    ).toThrow(/already has a link/);
    expect(() =>
      parseProject(
        doc({
          tracks: baseTracks(),
          links: [link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'clip', clipId: 'clp_a', property: 'x' })],
        }),
      ),
    ).toThrow(/Link cycle/);
    expect(() =>
      parseProject(
        doc({
          tracks: baseTracks(),
          links: [
            link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'clip', clipId: 'clp_b', property: 'y' }),
            link('lnk_b', { kind: 'clip', clipId: 'clp_b', property: 'y' }, { kind: 'clip', clipId: 'clp_a', property: 'x' }),
          ],
        }),
      ),
    ).toThrow(/Link cycle/);
    const chain = Array.from({ length: LINK_DEPTH + 2 }, (_, index) =>
      link(
        `lnk_${index}`,
        { kind: 'clip', clipId: 'clp_a', property: index === 0 ? 'x' : 'y' },
        { kind: 'clip', clipId: 'clp_b', property: 'x' },
      ),
    );
    // Build a real chain: clp_a.x ← clp_b.x ← clp_b.y ← ... needs distinct targets; use groups for depth.
    const groups = Array.from({ length: LINK_DEPTH + 2 }, (_, index) => ({ id: `grp_${index}` }));
    const deepLinks = groups.map((group, index) =>
      link(
        `lnk_d${index}`,
        { kind: 'group', groupId: group.id, property: 'x' },
        index + 1 < groups.length
          ? { kind: 'group', groupId: groups[index + 1]!.id, property: 'x' }
          : { kind: 'ramp', from: 0.5, to: 0.5 },
      ),
    );
    expect(() => parseProject(doc({ tracks: baseTracks(), groups, links: deepLinks }))).toThrow(/deeper than/);
    expect(chain.length).toBeGreaterThan(0);
    const many = Array.from({ length: MAX_LINKS + 1 }, (_, index) =>
      link(`lnk_m${index}`, { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'wiggle' }),
    );
    expect(() => parseProject(doc({ tracks: baseTracks(), links: many }))).toThrow(/at most/);
  });

  it('evaluates generators deterministically', () => {
    expect(linkHash01(1, 0)).toBeCloseTo(linkHash01(1, 0), 12);
    expect(linkHash01(1, 0)).toBeGreaterThanOrEqual(0);
    expect(linkHash01(1, 0)).toBeLessThan(1);
    expect(linkHash01(1, 0)).not.toBeCloseTo(linkHash01(2, 0), 4);
    expect(wiggleValue(2, 0.05, 1, 1, 0)).toBeCloseTo(0.05 * (2 * linkHash01(1, 0) - 1), 10);
    expect(wiggleValue(2, 0.05, 1, 1, 0.25)).toBeCloseTo(0.05 * (2 * (linkHash01(1, 0) + (linkHash01(1, 1) - linkHash01(1, 0)) * 0.5) - 1), 10);
    expect(Math.abs(wiggleValue(2, 0.05, 1, 1, 0.3))).toBeLessThanOrEqual(0.05);
    expect(Math.abs(wiggleValue(2, 0.05, 1, 3, 0.3))).toBeLessThanOrEqual(0.05);
    expect(wiggleValue(2, 0.05, 1, 1, 0.3)).not.toBeCloseTo(wiggleValue(2, 0.05, 1, 3, 0.3), 5);

    expect(loopValue(2, 0, 1, 'linear', 0)).toBeCloseTo(0, 10);
    expect(loopValue(2, 0, 1, 'linear', 1)).toBeCloseTo(0.5, 10);
    expect(loopValue(2, 0, 1, 'linear', 2)).toBeCloseTo(0, 10);
    expect(loopValue(2, 0, 1, 'ease-in-out', 1)).toBeCloseTo(0.5, 10);
    expect(loopValue(2, 0, 1, 'ease-in-out', 0.5)).toBeCloseTo(0.25 * 0.25 * (3 - 2 * 0.25), 10);

    expect(oscillateValue(1, 0.1, 0, 'sine', 0.25)).toBeCloseTo(0.1, 10);
    expect(oscillateValue(1, 0.1, 0, 'sine', 0.75)).toBeCloseTo(-0.1, 10);
    expect(oscillateValue(1, 0.1, 0, 'square', 0.25)).toBeCloseTo(0.1, 10);
    expect(oscillateValue(1, 0.1, 0, 'square', 0.75)).toBeCloseTo(-0.1, 10);
    expect(oscillateValue(1, 0.1, 0, 'triangle', 0)).toBeCloseTo(0, 10);
    expect(oscillateValue(1, 0.1, 0, 'triangle', 0.25)).toBeCloseTo(0.1, 10);
    expect(oscillateValue(1, 0.1, 0, 'triangle', 0.75)).toBeCloseTo(-0.1, 10);

    expect(rampValue(0, 1, 0, 2, 'linear', 1)).toBeCloseTo(0.5, 10);
    expect(rampValue(0, 1, 0, 2, 'ease-in', 1)).toBeCloseTo(0.25, 10);
    expect(rampValue(0, 1, 0, 2, 'ease-out', 1)).toBeCloseTo(0.75, 10);
    expect(rampValue(0, 1, 0, 2, 'ease-in-out', 1)).toBeCloseTo(0.5, 10);
    expect(rampValue(0, 1, 0, 2, 'hold', 1)).toBe(0);
    expect(rampValue(0, 1, 0, 2, 'hold', 2)).toBe(1);
    expect(rampValue(0, 1, 0, 2, 'linear', -1)).toBe(0);
    expect(rampValue(0, 1, 0, 2, 'linear', 5)).toBe(1);

    expect(randomValue(3, 0, 1, 0, 0)).toBeCloseTo(linkHash01(3, 0), 10);
    expect(randomValue(3, 0, 1, 0, 5)).toBeCloseTo(linkHash01(3, 0), 10);
    expect(randomValue(3, 0, 1, 0.5, 0.6)).toBeCloseTo(linkHash01(3, 1), 10);
    expect(randomValue(3, 2, 4, 0.5, 0)).toBeCloseTo(2 + 2 * linkHash01(3, 0), 10);
  });

  it('evaluates links against a project: sources, delay, map, clamp, chains and disabled links', () => {
    const project = parseProject(
      doc({
        tracks: baseTracks(),
        groups: [{ id: 'grp_rig', x: 0.25, y: 0.75, scale: 2, opacity: 0.5 }],
        links: [
          link('lnk_ramp', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'ramp', from: 0, to: 1, start: 0, end: 2 }),
          link('lnk_src', { kind: 'clip', clipId: 'clp_b', property: 'x' }, { kind: 'clip', clipId: 'clp_a', property: 'x', delay: 0.5 }),
          link('lnk_chain', { kind: 'clip', clipId: 'clp_b', property: 'y' }, { kind: 'clip', clipId: 'clp_b', property: 'x' }),
          link('lnk_map', { kind: 'clip', clipId: 'clp_b', property: 'scale' }, { kind: 'ramp', from: 0, to: 1, start: 0, end: 1 }, { map: { scale: 4, offset: 1, min: 2, max: 3 } }),
          link('lnk_noclamp', { kind: 'clip', clipId: 'clp_b', property: 'rotation' }, { kind: 'ramp', from: 0, to: 1, start: 0, end: 1 }, { map: { scale: 1000, offset: 0, clamp: false } }),
          link('lnk_off', { kind: 'clip', clipId: 'clp_b', property: 'opacity' }, { kind: 'ramp', from: 0, to: 0 }, { enabled: false }),
          link('lnk_grp', { kind: 'group', groupId: 'grp_rig', property: 'x' }, { kind: 'clip', clipId: 'clp_a', property: 'x' }),
          link('lnk_vol', { kind: 'clip', clipId: 'clp_s', property: 'volume' }, { kind: 'group', groupId: 'grp_rig', property: 'opacity' }),
        ],
      }),
    );
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'x' }, 1)).toBeCloseTo(0.5, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'x' }, 1)).toBeCloseTo(0.25, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'y' }, 1)).toBeCloseTo(0.25, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'scale' }, 0.5)).toBeCloseTo(3, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'scale' }, 0)).toBeCloseTo(2, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'rotation' }, 0.5)).toBeCloseTo(500, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_b', property: 'opacity' }, 1)).toBeNull();
    expect(linkFor(project, { kind: 'clip', clipId: 'clp_b', property: 'opacity' })).toBeUndefined();
    expect(linkValueAt(project, { kind: 'group', groupId: 'grp_rig', property: 'x' }, 1)).toBeCloseTo(0.5, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_s', property: 'volume' }, 1)).toBeCloseTo(0.5, 10);
    expect(linkValueAt(project, { kind: 'clip', clipId: 'clp_a', property: 'y' }, 1)).toBeNull();
    expect(linkTargetKey({ kind: 'clip', clipId: 'clp_a', property: 'x' })).toBe('clip:clp_a:x');
    expect(linkTargetKey({ kind: 'group', groupId: 'grp_rig', property: 'x' })).toBe('group:grp_rig:x');
  });

  it('describes links compactly', () => {
    const parsed = parseProject(
      doc({
        tracks: baseTracks(),
        links: [
          link('lnk_a', { kind: 'clip', clipId: 'clp_a', property: 'x' }, { kind: 'wiggle', frequency: 3, amplitude: 0.02, seed: 4, octaves: 2 }),
          link('lnk_b', { kind: 'clip', clipId: 'clp_b', property: 'opacity' }, { kind: 'clip', clipId: 'clp_a', property: 'opacity', delay: 0.2 }, { map: { scale: 2, offset: 0.1, min: 0, max: 0.9, clamp: false } }),
          link('lnk_c', { kind: 'clip', clipId: 'clp_b', property: 'scale' }, { kind: 'loop', from: 0.5, to: 1.5, period: 4, ease: 'ease-in-out' }, { enabled: false }),
          link('lnk_d', { kind: 'clip', clipId: 'clp_b', property: 'rotation' }, { kind: 'oscillate', frequency: 2, amplitude: 10, waveform: 'triangle', phase: 0.25 }),
          link('lnk_e', { kind: 'clip', clipId: 'clp_b', property: 'y' }, { kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 3, ease: 'ease-out' }),
          link('lnk_f', { kind: 'clip', clipId: 'clp_b', property: 'volume' }, { kind: 'random', seed: 7, min: 0.2, max: 0.6, hold: 0.5 }),
        ],
      }),
    );
    const text = parsed.links.map((entry: Link) => describeLink(entry));
    expect(text[0]).toBe('clp_a.x ← wiggle 3Hz ±0.02 seed 4 ×2');
    expect(text[1]).toBe('clp_b.opacity ← clp_a.opacity delay 0.2s ×2 +0.1 [0..0.9] noclamp');
    expect(text[2]).toBe('clp_b.scale ← loop 0.5→1.5 /4s ease-in-out (off)');
    expect(text[3]).toBe('clp_b.rotation ← oscillate 2Hz ±10 triangle phase 0.25');
    expect(text[4]).toBe('clp_b.y ← ramp 0.2→0.8 0→3s ease-out');
    expect(text[5]).toBe('clp_b.volume ← random 0.2..0.6 seed 7 hold 0.5s');
  });
});
