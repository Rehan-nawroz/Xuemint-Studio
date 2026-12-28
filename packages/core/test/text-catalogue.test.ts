import { parseProject, TEXT_ANIMATIONS, type Project } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import {
  ALL_TEXT_PRESETS,
  CAPTION_PRESETS,
  CATEGORY_ORDER,
  TEMPLATE_PRESETS,
  TEXT_FX_PRESETS,
  TEXT_PRESETS,
  applyBatch,
  captionStyleOps,
  findCaption,
  findText,
  presetOps,
  templateOps,
  titlePlacementOps,
  type Author,
} from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function emptyDoc(): Project {
  return parseProject({
    schemaVersion: 3,
    id: 'prj_a14catalog',
    name: 'Catalog',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [],
  });
}

describe('A14 text preset catalogue', () => {
  it('ships 104 text presets covering every category in the rail', () => {
    expect(TEXT_PRESETS).toHaveLength(104);
    const expected: Record<string, number> = {
      titles: 10,
      kinetic: 12,
      cinematic: 10,
      neon: 10,
      retro: 10,
      social: 10,
      minimal: 10,
      subtitles: 10,
      lower: 12,
      outro: 10,
    };
    const fxCategories = ['glow', 'outline', 'shadow', 'extrude', 'chroma', 'texture', 'mask', 'blend', 'motion'];
    expect(CATEGORY_ORDER.text).toEqual([...Object.keys(expected), ...fxCategories]);
    for (const [category, count] of Object.entries(expected)) {
      expect(TEXT_PRESETS.filter((preset) => preset.category === category), category).toHaveLength(count);
    }
    for (const preset of TEXT_PRESETS) {
      expect(CATEGORY_ORDER.text).toContain(preset.category);
    }
    /* A19 adds 108 effect presets in nine new categories; the combined library is 212. */
    expect(TEXT_FX_PRESETS).toHaveLength(108);
    expect(ALL_TEXT_PRESETS).toHaveLength(212);
    for (const category of fxCategories) {
      expect(TEXT_FX_PRESETS.filter((preset) => preset.category === category), category).toHaveLength(12);
    }
    for (const preset of TEXT_FX_PRESETS) {
      expect(fxCategories, preset.id).toContain(preset.category);
      expect(preset.tags, preset.id).toBeDefined();
      expect(preset.tags!.length, preset.id).toBeGreaterThanOrEqual(4);
      expect(new Set(preset.tags).size, preset.id).toBe(preset.tags!.length);
    }
  });

  it('keeps ids, names and caption names unique and ships 15 caption presets', () => {
    expect(CAPTION_PRESETS).toHaveLength(15);
    const ids = [...ALL_TEXT_PRESETS.map((p) => p.id), ...CAPTION_PRESETS.map((p) => p.id)];
    expect(new Set(ids).size).toBe(ids.length);
    const names = [...ALL_TEXT_PRESETS.map((p) => p.name), ...CAPTION_PRESETS.map((p) => p.name)];
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(CAPTION_PRESETS.map((p) => p.category))).toEqual(new Set(CATEGORY_ORDER.captions));
    for (const preset of CAPTION_PRESETS) expect(CATEGORY_ORDER.captions).toContain(preset.category);
  });

  it('keeps every preset id the templates point at', () => {
    for (const template of TEMPLATE_PRESETS) {
      expect(findText(template.text), template.text).toBeDefined();
      expect(findCaption(template.caption), template.caption).toBeDefined();
    }
    for (const id of ['text-punch', 'text-boxed-header', 'text-clean-slate', 'text-editorial', 'text-call-out', 'text-credits']) {
      expect(findText(id), id).toBeDefined();
    }
  });

  it('expands every text preset into valid operations with valid animation, fill, reveal and curve values', () => {
    for (const preset of TEXT_PRESETS) {
      const doc = emptyDoc();
      const ops = presetOps(doc, { preset: preset.id, at: 0.5 });
      expect(ops.length, preset.id).toBeGreaterThan(0);
      const applied = applyBatch(doc, { author: A, ops }).project;
      const clip = applied.tracks.flatMap((track) => track.clips).find((entry) => entry.text !== null);
      expect(clip, preset.id).toBeDefined();
      const text = clip!.text!;
      expect(TEXT_ANIMATIONS, preset.id).toContain(preset.style.animation);
      expect(text.animation, preset.id).toBe(preset.style.animation);
      expect(text.fontFamily, preset.id).toBe(preset.style.fontFamily);
      expect(text.color.toUpperCase(), preset.id).toBe(preset.style.color.toUpperCase());
      expect(text.outlineWidth, preset.id).toBe(preset.style.outlineWidth);
      expect(text.shadow, preset.id).toBe(preset.style.shadow);
      expect(text.uppercase, preset.id).toBe(preset.style.uppercase ?? false);
      expect(text.italic, preset.id).toBe(preset.style.italic ?? false);
      expect(text.underline, preset.id).toBe(preset.style.underline ?? false);
      expect(text.fill, preset.id).toBe(preset.style.fill ?? 'solid');
      expect(text.reveal, preset.id).toBe(preset.style.reveal ?? 'none');
      expect(text.curve, preset.id).toBe(preset.style.curve ?? 0);
      expect(text.revealInterval, preset.id).toBe(preset.style.revealInterval ?? 0.16);
      expect(text.highlightColor.toUpperCase(), preset.id).toBe((preset.style.highlightColor ?? '#FFD166').toUpperCase());
      expect(text.fillColor2.toUpperCase(), preset.id).toBe((preset.style.fillColor2 ?? '#000000').toUpperCase());
      expect(text.fillAngle, preset.id).toBe(preset.style.fillAngle ?? 180);
      /* The document still round-trips through parseProject with runs and curved text intact. */
      expect(() => parseProject(applied)).not.toThrow();
      expect(text.value, preset.id).toBe(preset.value ?? preset.name);
      if (preset.runs !== undefined) expect(text.runs, preset.id).toEqual(preset.runs);
    }
  });

  it('applies mixed-style runs only when the preset sample words are used', () => {
    const doc = emptyDoc();
    const block = findText('text-block-stack')!;
    expect(block.runs).toHaveLength(1);
    const withSample = applyBatch(doc, { author: A, ops: presetOps(doc, { preset: block.id }) }).project;
    expect(withSample.tracks[0]!.clips[0]!.text!.value).toBe('MAKE IT LOUD');
    expect(withSample.tracks[0]!.clips[0]!.text!.runs).toEqual(block.runs);
    const custom = applyBatch(doc, {
      author: A,
      ops: presetOps(doc, { preset: block.id, value: 'CUSTOM WORDS' }),
    }).project;
    expect(custom.tracks[0]!.clips[0]!.text!.value).toBe('CUSTOM WORDS');
    expect(custom.tracks[0]!.clips[0]!.text!.runs).toEqual([]);
  });

  it('gives every preset searchable tags and keeps tags inside each category vocabulary', () => {
    for (const preset of TEXT_PRESETS) {
      expect(preset.tags, preset.id).toBeDefined();
      expect(preset.tags!.length, preset.id).toBeGreaterThanOrEqual(4);
      expect(new Set(preset.tags).size, preset.id).toBe(preset.tags!.length);
    }
    const haystack = TEXT_PRESETS.map((preset) => `${preset.name} ${preset.tags!.join(' ')}`.toLowerCase());
    for (const word of ['tiktok', 'vlog', 'neon', 'horror', 'curved', 'gradient', 'typewriter', 'karaoke', 'lower third']) {
      expect(haystack.some((entry) => entry.includes(word)), word).toBe(true);
    }
  });

  it('expands every caption preset into a track style that parses', () => {
    for (const preset of CAPTION_PRESETS) {
      const doc = emptyDoc();
      const ops = captionStyleOps(doc, preset);
      expect(ops.length, preset.id).toBeGreaterThan(0);
      const applied = applyBatch(doc, { author: A, ops }).project;
      const track = applied.tracks.find((entry) => entry.kind === 'caption');
      expect(track, preset.id).toBeDefined();
      const caption = track!.caption!;
      expect(caption.position, preset.id).toBe(preset.position);
      expect(caption.margin, preset.id).toBe(preset.margin);
      expect(caption.color.toUpperCase(), preset.id).toBe(preset.style.color.toUpperCase());
      expect(caption.highlightColor.toUpperCase(), preset.id).toBe((preset.style.highlightColor ?? '#FFD166').toUpperCase());
      expect(caption.reveal, preset.id).toBe(preset.style.reveal ?? 'none');
      expect(caption.curve, preset.id).toBe(preset.style.curve ?? 0);
      expect(caption.fill, preset.id).toBe(preset.style.fill ?? 'solid');
      expect(() => parseProject(applied)).not.toThrow();
    }
  });

  it('expands every template preset with the new text catalogue', () => {
    for (const template of TEMPLATE_PRESETS) {
      const doc = emptyDoc();
      const ops = templateOps(doc, template, 0);
      expect(ops.length, template.id).toBeGreaterThan(0);
      const applied = applyBatch(doc, { author: A, ops }).project;
      expect(() => parseProject(applied)).not.toThrow();
    }
  });

  it('places a title on the earliest free caption slot and opens a new track instead of past the film end', () => {
    const doc = parseProject({
      ...emptyDoc(),
      tracks: [
        {
          id: 'trk_c1',
          kind: 'caption',
          clips: [
            { id: 'clp_t1', assetId: null, start: 0, duration: 6.33, text: { value: 'A' } },
            { id: 'clp_t2', assetId: null, start: 9.15, duration: 6.35, text: { value: 'B' } },
          ],
        },
      ],
    });
    /* The first caption track is full from 0-6.33 s and 9.15-15.5 s: a 3 s title at 6.333 s
       would land at 15.5 s, past the film end, so a new caption track takes it at the playhead. */
    const blocked = titlePlacementOps(doc, 6.333);
    expect(blocked.start).toBe(6.333);
    expect(blocked.trackId).not.toBe('trk_c1');
    expect(blocked.ops[0]).toMatchObject({ op: 'track.add', args: { id: blocked.trackId, kind: 'caption' } });
    expect(blocked.ops[1]).toMatchObject({ op: 'clip.add', args: { trackId: blocked.trackId, start: 6.333, duration: 3 } });
    const applied = applyBatch(doc, { author: A, ops: blocked.ops }).project;
    expect(applied.tracks.find((track) => track.id === blocked.trackId)?.clips[0]?.start).toBe(6.333);

    /* A second caption track with a free slot at the playhead wins over the full first track. */
    const twoTracks = parseProject({
      ...doc,
      tracks: [
        ...doc.tracks,
        { id: 'trk_c2', kind: 'caption', clips: [{ id: 'clp_t3', assetId: null, start: 0, duration: 1, text: { value: 'C' } }] },
      ],
    });
    const placed = titlePlacementOps(twoTracks, 1.5);
    expect(placed.trackId).toBe('trk_c2');
    expect(placed.start).toBe(1.5);
    expect(placed.ops.some((op) => op.op === 'track.add')).toBe(false);

    /* With no caption track at all, one is created at the playhead. */
    const bare = titlePlacementOps(emptyDoc(), 2);
    expect(bare.start).toBe(2);
    expect(bare.ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'caption' } });
  });
});
