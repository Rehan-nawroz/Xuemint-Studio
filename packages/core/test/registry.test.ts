import { describe, expect, it } from 'vitest';
import { parseProject, type Project } from '@xuemint/schema';
import {
  applyBatch,
  findRegistryEntry,
  installRegistryEntry,
  registryCategories,
  registryEntries,
  searchRegistry,
  type Author,
} from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(withClip = false): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 1920, height: 1080 }],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: withClip
          ? [
              { id: 'clp_1', assetId: 'ast_1', start: 0, duration: 4 },
              { id: 'clp_2', assetId: 'ast_1', start: 4, duration: 4 },
            ]
          : [],
      },
    ],
  });
}

function install(project: Project, id: string, options: Parameters<typeof installRegistryEntry>[2] = {}): Project {
  const result = installRegistryEntry(project, id, options);
  return applyBatch(project, { at: '2026-02-02T00:00:00.000Z', author: A, ops: result.ops }).project;
}

describe('BM9 installable block registry', () => {
  it('lists every curated preset plus the hand-built composite blocks with unique ids', () => {
    const entries = registryEntries();
    expect(entries.length).toBeGreaterThanOrEqual(490);
    const ids = entries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findRegistryEntry('lower-third')?.kind).toBe('block');
    expect(findRegistryEntry('vfx-rgb-split')?.kind).toBe('component');
    expect(findRegistryEntry('text-punch')?.preset).toBe('text-punch');
    expect(findRegistryEntry('film-grain-overlay')?.recipe).toBe('film-grain-overlay');
    const categories = registryCategories();
    for (const category of ['overlay', 'title-card', 'grade', 'glitch', 'titles', 'ramp']) {
      expect(categories).toContain(category);
    }
  });

  it('searches by words, kind, tag and category', () => {
    expect(searchRegistry('lower third')[0]?.id).toBe('lower-third');
    expect(searchRegistry('glitch').some((entry) => entry.id === 'vfx-glitch-slices')).toBe(true);
    expect(searchRegistry('glitch nonexistentword')).toEqual([]);
    const glitch = searchRegistry('', { kind: 'component', category: 'glitch' });
    expect(glitch.length).toBeGreaterThan(5);
    expect(glitch.every((entry) => entry.kind === 'component' && entry.category === 'glitch')).toBe(true);
    const social = searchRegistry('', { tag: 'social', kind: 'block' });
    expect(social.some((entry) => entry.id === 'subscribe-bug')).toBe(true);
    expect(social.every((entry) => entry.tags.includes('social'))).toBe(true);
  });

  it('installs the lower-third block as a shape bar plus an editable text clip', () => {
    const out = install(fixture(), 'lower-third', { at: 2, duration: 4, value: 'Jane Doe' });
    const video = out.tracks.find((track) => track.kind === 'video')!;
    const shape = video.clips.find((clip) => clip.shape !== null)!;
    expect(shape.shape!.shapes[0]!.kind).toBe('rect');
    expect(shape.shape!.shapes[0]!.fill.color).toBe('#0f172a');
    expect(shape.start).toBe(2);
    expect(shape.duration).toBe(4);
    const caption = out.tracks.find((track) => track.kind === 'caption')!;
    const text = caption.clips.find((clip) => clip.text !== null)!;
    expect(text.text!.value).toBe('Jane Doe');
    expect(text.text!.align).toBe('left');
    expect(text.start).toBe(2);
    expect(text.duration).toBe(4);
  });

  it('installs multi-text blocks on one caption track at the same start', () => {
    const out = install(fixture(), 'end-card', { at: 1, duration: 5, value: 'See you next time' });
    const caption = out.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips).toHaveLength(2);
    expect(caption.clips.map((clip) => clip.text!.value)).toEqual(['See you next time', 'Subscribe for more']);
    expect(caption.clips.every((clip) => clip.start === 1 && clip.duration === 5)).toBe(true);
    const backdrop = out.tracks.find((track) => track.kind === 'video')!.clips.find((clip) => clip.shape !== null)!;
    expect(backdrop.shape!.shapes[0]!.size).toEqual({ w: 1, h: 1 });
  });

  it('installs letterbox bars, progress bars and adjustment overlays', () => {
    const bars = install(fixture(), 'letterbox-bars', { at: 0, duration: 3 });
    const barClip = bars.tracks.find((track) => track.kind === 'video')!.clips.find((clip) => clip.shape !== null)!;
    expect(barClip.shape!.shapes).toHaveLength(2);
    expect(barClip.shape!.shapes.map((shape) => shape.center!.y)).toEqual([0.06, 0.94]);

    const progress = install(fixture(), 'progress-bar', { at: 0, duration: 6 });
    const bar = progress.tracks.find((track) => track.kind === 'video')!.clips.find((clip) => clip.shape !== null)!;
    expect(bar.keyframes.x?.map((key) => key.value)).toEqual([0.1, 0.9]);
    expect(bar.keyframes.x?.[1]!.at).toBe(6);

    const grain = install(fixture(), 'film-grain-overlay', { at: 0, duration: 2 });
    const adjustment = grain.tracks.find((track) => track.kind === 'video')!.clips.find((clip) => clip.adjustment)!;
    expect(adjustment.grade.effects.grain).toBe(0.35);
  });

  it('installs preset entries through the creative catalogues', () => {
    const title = install(fixture(), 'text-punch', { at: 1, value: 'Big News' });
    const caption = title.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips[0]!.text!.value).toBe('Big News');
    expect(caption.clips[0]!.start).toBe(1);

    const vfx = install(fixture(true), 'vfx-rgb-split');
    expect(vfx.tracks[0]!.clips[0]!.effects.map((effect) => effect.id)).toEqual(['rgb-split']);

    const transition = install(fixture(true), 'trans-dissolve', { clipId: 'clp_2' });
    expect(transition.tracks[0]!.clips[1]!.transition?.kind).toBe('dissolve');
    expect(transition.tracks[0]!.clips[0]!.transition).toBeNull();

    const ramp = install(fixture(true), 'ramp-fast-in');
    expect(ramp.tracks[0]!.clips[0]!.keyframes.speed?.length).toBeGreaterThan(1);

    const filter = install(fixture(true), 'filter-golden');
    expect(filter.tracks[0]!.clips[0]!.look).toBe('warm');
  });

  it('rejects an unknown registry id', () => {
    expect(() => installRegistryEntry(fixture(), 'no-such-block')).toThrow(/No registry entry/);
  });
});
