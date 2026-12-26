import { describe, expect, it } from 'vitest';
import {
  ClipTextSchema,
  DEFAULT_TEXT_PATH,
  TextPathSchema,
  formatTextPathData,
  hasTextPath,
  parseProject,
  parseTextPathData,
  pathLayout,
  resolveTextStyle,
  type TextPath,
} from '../src/index.js';

function clipDoc(text: unknown) {
  return {
    schemaVersion: 3,
    id: 'prj_a32',
    name: 'A32',
    width: 1000,
    height: 500,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 2, text }] }],
  };
}

const horizontal: TextPath = [
  { x: 0.1, y: 0.5 },
  { x: 0.9, y: 0.5 },
];

describe('text path schema', () => {
  it('defaults to no path and accepts a normalized polyline or bezier anchors', () => {
    const plain = parseProject(clipDoc({ value: 'Hi' }));
    expect(plain.tracks[0]!.clips[0]!.text!.path).toBeUndefined();
    expect(resolveTextStyle(plain.tracks[0]!, plain.tracks[0]!.clips[0]!).path).toBeNull();

    const doc = parseProject(
      clipDoc({
        value: 'Hi',
        path: [
          { x: 0.1, y: 0.7, out: { x: 0.3, y: 0.2 } },
          { x: 0.9, y: 0.7, in: { x: 0.7, y: 0.2 } },
        ],
      }),
    );
    expect(doc.tracks[0]!.clips[0]!.text!.path).toEqual([
      { x: 0.1, y: 0.7, out: { x: 0.3, y: 0.2 } },
      { x: 0.9, y: 0.7, in: { x: 0.7, y: 0.2 } },
    ]);
  });

  it('rejects malformed paths, out-of-range anchors and handles, and wrong anchor counts', () => {
    expect(ClipTextSchema.safeParse({ value: 'Hi', path: [{ x: 0.5, y: 0.5 }] }).success).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', path: Array.from({ length: 65 }, () => ({ x: 0.5, y: 0.5 })) }).success).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', path: [{ x: -0.1, y: 0.5 }, { x: 0.5, y: 0.5 }] }).success).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', path: [{ x: 0.5, y: 0.5 }, { x: 1.2, y: 0.5 }] }).success).toBe(false);
    expect(
      ClipTextSchema.safeParse({
        value: 'Hi',
        path: [
          { x: 0.1, y: 0.5, out: { x: 0.5, y: 1.5 } },
          { x: 0.9, y: 0.5 },
        ],
      }).success,
    ).toBe(false);
    expect(
      TextPathSchema.safeParse([
        { x: 0.1, y: 0.5, bogus: true },
        { x: 0.9, y: 0.5 },
      ]).success,
    ).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', path: null }).success).toBe(true);
  });

  it('inherits a track path, overrides it per clip, and clears it with null', () => {
    const base = parseProject(clipDoc({ value: 'Hi' }));
    base.tracks[0]!.caption = { ...base.tracks[0]!.caption!, path: DEFAULT_TEXT_PATH, curve: 30 };
    expect(resolveTextStyle(base.tracks[0]!, base.tracks[0]!.clips[0]!).path).toEqual(DEFAULT_TEXT_PATH);

    const other: TextPath = [
      { x: 0.2, y: 0.2 },
      { x: 0.8, y: 0.8 },
    ];
    const overridden = resolveTextStyle(base.tracks[0]!, { text: ClipTextSchema.parse({ value: 'Hi', path: other }) });
    expect(overridden.path).toEqual(other);

    const cleared = resolveTextStyle(base.tracks[0]!, { text: ClipTextSchema.parse({ value: 'Hi', path: null }) });
    expect(cleared.path).toBeNull();
    expect(cleared.curve).toBe(30);
  });

  it('keeps the circular curve behaviour whenever no path is present', () => {
    const curved = parseProject(clipDoc({ value: 'Hi', curve: 45 }));
    const style = resolveTextStyle(curved.tracks[0]!, curved.tracks[0]!.clips[0]!);
    expect(style.curve).toBe(45);
    expect(hasTextPath(style.path)).toBe(false);
    expect(hasTextPath(null)).toBe(false);
    expect(hasTextPath(undefined)).toBe(false);
    expect(hasTextPath(DEFAULT_TEXT_PATH)).toBe(true);
  });
});

describe('pathLayout', () => {
  it('centres glyphs by arc length on a straight polyline and follows its tangent', () => {
    const layout = pathLayout('AB', horizontal, 100, 0, 1000, 500);
    expect(layout.chars).toHaveLength(2);
    expect(layout.anchorX).toBeCloseTo(500, 5);
    expect(layout.anchorY).toBeCloseTo(250, 5);
    expect(layout.chars.map((glyph) => glyph.rotation)).toEqual([0, 0]);
    expect(layout.chars[0]!.x).toBeCloseTo(-29, 5);
    expect(layout.chars[1]!.x).toBeCloseTo(29, 5);
    expect(layout.chars[0]!.y).toBeCloseTo(0, 5);
    expect(layout.chars[1]!.y).toBeCloseTo(0, 5);
    expect(layout.width).toBeCloseTo(116, 5);
  });

  it('turns every glyph to the tangent on a vertical or diagonal path', () => {
    const vertical: TextPath = [
      { x: 0.5, y: 0.1 },
      { x: 0.5, y: 0.9 },
    ];
    const down = pathLayout('AB', vertical, 100, 0, 1000, 500);
    expect(down.chars.map((glyph) => glyph.rotation)).toEqual([90, 90]);
    expect(down.chars[0]!.x).toBeCloseTo(0, 5);
    expect(down.chars[1]!.x).toBeCloseTo(0, 5);
    expect(down.chars[0]!.y).toBeCloseTo(-29, 5);
    expect(down.chars[1]!.y).toBeCloseTo(29, 5);

    const diagonal: TextPath = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
    ];
    const slope = pathLayout('ABC', diagonal, 60, 0, 1000, 500);
    /* Canvas is 2:1, so a normalized diagonal rises 400 px over 800 px: 26.57 degrees. */
    for (const glyph of slope.chars) expect(glyph.rotation).toBeCloseTo(26.565, 2);
    expect(slope.chars[2]!.x).toBeGreaterThan(slope.chars[0]!.x);
    expect(slope.chars[2]!.y).toBeGreaterThan(slope.chars[0]!.y);
  });

  it('lays glyphs along the default cubic arch with tangent rotations', () => {
    const layout = pathLayout('ABCDE', DEFAULT_TEXT_PATH, 80, 0, 1000, 500);
    expect(layout.chars).toHaveLength(5);
    expect(layout.anchorX).toBeCloseTo(500, 3);
    const ys = layout.chars.map((glyph) => glyph.y);
    expect(ys[2]!).toBeLessThan(ys[0]!);
    expect(ys[2]!).toBeLessThan(ys[4]!);
    expect(ys[0]!).toBeCloseTo(ys[4]!, 3);
    expect(layout.chars[0]!.rotation).toBeLessThan(0);
    expect(layout.chars[4]!.rotation).toBeGreaterThan(0);
    expect(layout.chars[2]!.rotation).toBeCloseTo(0, 1);
  });

  it('treats a quadratic single-handle segment like a cubic with both controls equal', () => {
    const quadratic: TextPath = [
      { x: 0.1, y: 0.8, out: { x: 0.5, y: 0.1 } },
      { x: 0.9, y: 0.8 },
    ];
    const cubic: TextPath = [
      { x: 0.1, y: 0.8, out: { x: 0.5, y: 0.1 } },
      { x: 0.9, y: 0.8, in: { x: 0.5, y: 0.1 } },
    ];
    const a = pathLayout('ABC', quadratic, 70, 2, 1000, 500);
    const b = pathLayout('ABC', cubic, 70, 2, 1000, 500);
    for (let index = 0; index < 3; index++) {
      expect(a.chars[index]!.x).toBeCloseTo(b.chars[index]!.x, 5);
      expect(a.chars[index]!.y).toBeCloseTo(b.chars[index]!.y, 5);
      expect(a.chars[index]!.rotation).toBeCloseTo(b.chars[index]!.rotation, 5);
    }
    expect(a.chars[1]!.y).toBeLessThan(a.chars[0]!.y);
  });

  it('stacks multiple lines along the path normal and survives empty values', () => {
    const layout = pathLayout('A\nB', horizontal, 100, 0, 1000, 500);
    const first = layout.chars.find((glyph) => glyph.line === 0)!;
    const second = layout.chars.find((glyph) => glyph.line === 1)!;
    expect(second.y - first.y).toBeCloseTo(118, 5);
    expect(layout.height).toBeGreaterThan(100);

    const empty = pathLayout('', horizontal, 100, 0, 1000, 500);
    expect(empty.chars).toEqual([]);
    expect(empty.width).toBeGreaterThan(0);
    expect(empty.height).toBeGreaterThan(0);
  });
});

describe('path text parsing and formatting', () => {
  it('round-trips the default cubic arch through the editor string', () => {
    const text = formatTextPathData(DEFAULT_TEXT_PATH);
    expect(text.startsWith('M 0.08 0.74 C ')).toBe(true);
    expect(parseTextPathData(text)).toEqual(DEFAULT_TEXT_PATH);
  });

  it('reads a plain x,y point list as a polyline', () => {
    const parsed = parseTextPathData('0.1,0.2 0.5,0.8 0.9,0.2');
    expect(parsed).toEqual([
      { x: 0.1, y: 0.2 },
      { x: 0.5, y: 0.8 },
      { x: 0.9, y: 0.2 },
    ]);
    expect(formatTextPathData(parsed!)).toBe('M 0.1 0.2 L 0.5 0.8 L 0.9 0.2');
  });

  it('reads absolute and relative M/L/C/Q commands with repeated coordinate groups', () => {
    const polyline = parseTextPathData('m 0.1 0.5 l 0.4 0 0.4 0');
    expect(polyline).toEqual([
      { x: 0.1, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.9, y: 0.5 },
    ]);

    const quadratic = parseTextPathData('M 0.1 0.8 Q 0.5 0.1 0.9 0.8');
    expect(quadratic).toEqual([
      { x: 0.1, y: 0.8, out: { x: 0.5, y: 0.1 } },
      { x: 0.9, y: 0.8 },
    ]);

    const cubic = parseTextPathData('M 0.1 0.5 C 0.3 0.1 0.7 0.1 0.9 0.5');
    expect(cubic).toEqual([
      { x: 0.1, y: 0.5, out: { x: 0.3, y: 0.1 } },
      { x: 0.9, y: 0.5, in: { x: 0.7, y: 0.1 } },
    ]);
    expect(parseTextPathData(formatTextPathData(cubic!))).toEqual(cubic);

    const relativeCubic = parseTextPathData('m 0.1 0.5 c 0.2 -0.4 0.6 -0.4 0.8 0');
    expect(relativeCubic).toEqual(cubic);

    const repeated = parseTextPathData('M 0.1 0.5 L 0.3 0.2 0.5 0.8');
    expect(repeated).toHaveLength(3);
  });

  it('rejects unreadable paths, out-of-range coordinates and extra subpaths', () => {
    expect(parseTextPathData('')).toBeNull();
    expect(parseTextPathData('   ')).toBeNull();
    expect(parseTextPathData('M 0.1 0.5')).toBeNull();
    expect(parseTextPathData('0.1 0.2 0.3')).toBeNull();
    expect(parseTextPathData('M 0.1 0.5 L 1.2 0.5')).toBeNull();
    expect(parseTextPathData('M 0.1 -0.2 L 0.5 0.5')).toBeNull();
    expect(parseTextPathData('M 0.1 0.5 Z')).toBeNull();
    expect(parseTextPathData('M 0.1 0.5 L 0.5 0.5 M 0.2 0.2 L 0.8 0.8')).toBeNull();
    expect(parseTextPathData('not a path')).toBeNull();
    expect(parseTextPathData(Array.from({ length: 70 }, (_, i) => `${(i % 9) / 10},0.5`).join(' '))).toBeNull();
  });
});
