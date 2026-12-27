import { describe, expect, it } from 'vitest';
import {
  ClipTextSchema,
  ClipTextStyleSchema,
  FONT_VARIATIONS_MAX,
  FontAxisSchema,
  FontSchema,
  FontVariationSchema,
  FontVariationsSchema,
  fontInstanceFamily,
  fontVariationLabel,
  formatAxisValue,
  instanceVariableFont,
  parseFontAxes,
  parseProject,
  readFontName,
  resolveTextStyle,
  type FontVariation,
} from '../src/index.js';

/* ---------------------------------------------------------------------------------------------
 * A tiny synthetic variable TrueType font: two glyphs ('A' = glyph 1, 'B' = glyph 2), one wght
 * axis 100..900 (default 400), and a gvar with two shared tuples (+1.0 and -1.0).
 *   glyph 1: rectangle (100,0)-(600,700); tuple +1.0 moves x of points 2,3 by +300 and the
 *            advance phantom by +100; tuple -1.0 moves x of points 2,3 by -50.
 *   glyph 2: same rectangle; tuple +1.0 references only points 0 and 2 (packed point numbers)
 *            with x deltas +100 and +200, so IUP interpolates points 1 and 3.
 * ------------------------------------------------------------------------------------------- */

class Writer {
  private bytes: number[] = [];

  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }

  u16(v: number): this {
    this.bytes.push((v >> 8) & 0xff, v & 0xff);
    return this;
  }

  i16(v: number): this {
    return this.u16(v & 0xffff);
  }

  u32(v: number): this {
    this.bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    return this;
  }

  i32(v: number): this {
    return this.u32(v >>> 0);
  }

  fixed(v: number): this {
    return this.i32(Math.round(v * 65536));
  }

  tag(t: string): this {
    for (let i = 0; i < 4; i += 1) this.u8(t.charCodeAt(i));
    return this;
  }

  raw(data: Uint8Array | number[]): this {
    for (const b of data) this.bytes.push(b);
    return this;
  }

  pad4(): this {
    while (this.bytes.length % 4 !== 0) this.bytes.push(0);
    return this;
  }

  get length(): number {
    return this.bytes.length;
  }

  done(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const word = ((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

function nameTable(records: { id: number; text: string }[]): Uint8Array {
  const encoded = records.map((r) => {
    const bytes = new Uint8Array(r.text.length * 2);
    for (let i = 0; i < r.text.length; i += 1) {
      const code = r.text.charCodeAt(i);
      bytes[i * 2] = code >> 8;
      bytes[i * 2 + 1] = code & 0xff;
    }
    return { id: r.id, bytes };
  });
  const w = new Writer();
  w.u16(0).u16(encoded.length).u16(6 + encoded.length * 12);
  let offset = 0;
  for (const r of encoded) {
    w.u16(3).u16(1).u16(0x0409).u16(r.id).u16(r.bytes.length).u16(offset);
    offset += r.bytes.length;
  }
  for (const r of encoded) w.raw(r.bytes);
  return w.done();
}

function rectangleGlyph(xMin: number, xMax: number, yMax: number): Uint8Array {
  const w = new Writer();
  w.i16(1).i16(xMin).i16(0).i16(xMax).i16(yMax);
  w.u16(3);
  w.u16(0);
  w.u8(0x01).u8(0x01).u8(0x01).u8(0x01);
  w.i16(xMin).i16(0).i16(xMax - xMin).i16(0);
  w.i16(0).i16(yMax).i16(0).i16(-yMax);
  return w.done();
}

function assemble(tables: Map<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort();
  const count = tags.length;
  const entrySelector = Math.floor(Math.log2(count));
  const searchRange = 16 * 2 ** entrySelector;
  const header = new Writer().u32(0x00010000).u16(count).u16(searchRange).u16(entrySelector).u16(count * 16 - searchRange);
  const records = new Writer();
  const data = new Writer();
  const dataStart = 12 + count * 16;
  for (const tag of tags) {
    const bytes = tables.get(tag)!;
    records.tag(tag).u32(checksum(bytes)).u32(dataStart + data.length).u32(bytes.length);
    data.raw(bytes).pad4();
  }
  const out = new Writer().raw(header.done()).raw(records.done()).raw(data.done()).done();
  const headOffset = (() => {
    for (let i = 0; i < count; i += 1) {
      const at = 12 + i * 16;
      const tag = String.fromCharCode(out[at]!, out[at + 1]!, out[at + 2]!, out[at + 3]!);
      if (tag === 'head') return ((out[at + 8]! << 24) | (out[at + 9]! << 16) | (out[at + 10]! << 8) | out[at + 11]!) >>> 0;
    }
    return -1;
  })();
  const adjustment = (0xb1b0afba - checksum(out)) >>> 0;
  out[headOffset + 8] = (adjustment >>> 24) & 0xff;
  out[headOffset + 9] = (adjustment >>> 16) & 0xff;
  out[headOffset + 10] = (adjustment >>> 8) & 0xff;
  out[headOffset + 11] = adjustment & 0xff;
  return out;
}

export function variableFont(options: { gvar?: boolean; fvar?: boolean } = {}): Uint8Array {
  const { gvar = true, fvar = true } = options;
  const glyph1 = rectangleGlyph(100, 600, 700);
  const glyph2 = rectangleGlyph(100, 600, 700);
  const glyf = new Writer().raw(glyph1).raw(glyph2).done();
  const loca = new Writer().u16(0).u16(0).u16(glyph1.length / 2).u16((glyph1.length + glyph2.length) / 2).done();

  const head = new Writer()
    .u32(0x00010000).u32(0x00010000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(1000)
    .u32(0).u32(0).u32(0).u32(0)
    .i16(100).i16(0).i16(600).i16(700)
    .u16(0).u16(8).i16(2).i16(0).i16(0)
    .done();
  const hhea = new Writer()
    .u32(0x00010000).i16(800).i16(-200).i16(0).u16(600).i16(100).i16(0).i16(600)
    .i16(1).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).u16(3)
    .done();
  const maxp = new Writer()
    .u32(0x00010000).u16(3).u16(4).u16(1).u16(0).u16(0).u16(1).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0)
    .done();
  const hmtx = new Writer().u16(500).i16(0).u16(600).i16(100).u16(600).i16(100).done();
  const os2 = new Writer()
    .u16(4).i16(600).u16(400).u16(5).u16(0)
    .i16(650).i16(600).i16(0).i16(75)
    .i16(650).i16(600).i16(0).i16(350)
    .i16(50).i16(300)
    .i16(0).raw([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    .u32(0).u32(0).u32(0).u32(0)
    .tag('XUEM')
    .u16(0x40).u16(0x41).u16(0x42)
    .i16(800).i16(-200).i16(0)
    .u16(800).u16(200)
    .u32(1).u32(0)
    .i16(500).i16(700).u16(0).u16(32).u16(0)
    .done();
  const cmap = new Writer()
    .u16(0).u16(1).u16(3).u16(1).u32(12)
    .u16(4).u16(32).u16(0).u16(4).u16(4).u16(1).u16(0)
    .u16(0x42).u16(0xffff)
    .u16(0)
    .u16(0x41).u16(0xffff)
    .u16((1 - 0x41) & 0xffff).u16(1)
    .u16(0).u16(0)
    .done();
  const post = new Writer()
    .u32(0x00030000).u32(0).i16(-100).i16(50).u32(0).u32(0).u32(0).u32(0).u32(0)
    .done();
  const name = nameTable([
    { id: 1, text: 'TestVar' },
    { id: 2, text: 'Regular' },
    { id: 3, text: 'TestVar Regular' },
    { id: 4, text: 'TestVar Regular' },
    { id: 6, text: 'TestVar-Regular' },
    { id: 16, text: 'TestVar' },
    { id: 17, text: 'Regular' },
    { id: 256, text: 'Weight' },
  ]);

  const tables = new Map<string, Uint8Array>([
    ['head', head],
    ['hhea', hhea],
    ['maxp', maxp],
    ['hmtx', hmtx],
    ['OS/2', os2],
    ['cmap', cmap],
    ['loca', loca],
    ['glyf', glyf],
    ['post', post],
    ['name', name],
  ]);

  if (fvar) {
    const fvarTable = new Writer()
      .u16(1).u16(0).u16(16).u16(2).u16(1).u16(20).u16(0).u16(8)
      .tag('wght').fixed(100).fixed(400).fixed(900).u16(0).u16(256)
      .done();
    tables.set('fvar', fvarTable);
  }

  if (gvar) {
    /* glyph 1: two shared tuples; glyph 2: one private-point tuple. */
    const g1 = new Writer()
      .u16(2).u16(12)
      .u16(12).u16(0)
      .u16(6).u16(1)
      /* tuple 0 (peak +1.0): x = [0,0,300,300, 0,100,0,0], y = 0 */
      .u8(0x81).u8(0x41).i16(300).i16(300).u8(0x80).u8(0x40).i16(100).u8(0x81)
      .u8(0x87)
      /* tuple 1 (peak -1.0): x = [0,0,-50,-50, 0,0,0,0], y = 0 */
      .u8(0x81).u8(0x01).u8(-50 & 0xff).u8(-50 & 0xff).u8(0x83)
      .u8(0x87)
      .done();
    const g2 = new Writer()
      .u16(1).u16(8)
      .u16(10).u16(0x2000)
      /* points 0 and 2; x deltas 100, 200; y deltas 0, 0 */
      .u8(0x02).u8(0x01).u8(0x00).u8(0x02)
      .u8(0x41).i16(100).i16(200)
      .u8(0x81)
      .done();
    const headerSize = 20 + 4 * 2;
    const sharedOffset = headerSize;
    const dataOffset = sharedOffset + 2 * 2;
    const gvarTable = new Writer()
      .u16(1).u16(0).u16(1).u16(2).u32(sharedOffset).u16(3).u16(0).u32(dataOffset)
      .u16(0).u16(0).u16(g1.length / 2).u16((g1.length + g2.length) / 2)
      .i16(0x4000).i16(-0x4000)
      .raw(g1).raw(g2)
      .done();
    tables.set('gvar', gvarTable);
  }

  return assemble(tables);
}

function tableBytes(font: Uint8Array, wanted: string): Uint8Array | null {
  const count = (font[4]! << 8) | font[5]!;
  for (let i = 0; i < count; i += 1) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(font[at]!, font[at + 1]!, font[at + 2]!, font[at + 3]!);
    if (tag !== wanted) continue;
    const offset = ((font[at + 8]! << 24) | (font[at + 9]! << 16) | (font[at + 10]! << 8) | font[at + 11]!) >>> 0;
    const length = ((font[at + 12]! << 24) | (font[at + 13]! << 16) | (font[at + 14]! << 8) | font[at + 15]!) >>> 0;
    return font.slice(offset, offset + length);
  }
  return null;
}

function glyphX(font: Uint8Array, glyphIndex: number): { xMin: number; xMax: number; xs: number[] } {
  const head = tableBytes(font, 'head')!;
  const loca = tableBytes(font, 'loca')!;
  const glyf = tableBytes(font, 'glyf')!;
  const longLoca = ((head[50]! << 8) | head[51]!) === 1;
  const offset = (i: number): number => {
    if (longLoca) {
      const at = i * 4;
      return ((loca[at]! << 24) | (loca[at + 1]! << 16) | (loca[at + 2]! << 8) | loca[at + 3]!) >>> 0;
    }
    return (((loca[i * 2]! << 8) | loca[i * 2 + 1]!) * 2) >>> 0;
  };
  const start = offset(glyphIndex);
  const g = glyf.slice(start, offset(glyphIndex + 1));
  const xMin = ((g[2]! << 8) | g[3]!) << 16 >> 16;
  const xMax = ((g[6]! << 8) | g[7]!) << 16 >> 16;
  const pointCount = (((g[10]! << 8) | g[11]!) + 1);
  let pos = 10 + 2 + 2;
  const flags: number[] = [];
  while (flags.length < pointCount) {
    const flag = g[pos++]!;
    flags.push(flag);
    if (flag & 0x08) {
      const repeat = g[pos++]!;
      for (let r = 0; r < repeat; r += 1) flags.push(flag);
    }
  }
  const xs: number[] = [];
  let x = 0;
  for (let i = 0; i < pointCount; i += 1) {
    const flag = flags[i]!;
    if (flag & 0x02) {
      const d = g[pos++]!;
      x += flag & 0x10 ? d : -d;
    } else if (!(flag & 0x10)) {
      x += (((g[pos]! << 8) | g[pos + 1]!) << 16) >> 16;
      pos += 2;
    }
    xs.push(x);
  }
  return { xMin, xMax, xs };
}

function advanceOf(font: Uint8Array, glyphIndex: number): { advance: number; lsb: number } {
  const hmtx = tableBytes(font, 'hmtx')!;
  const at = glyphIndex * 4;
  return { advance: (hmtx[at]! << 8) | hmtx[at + 1]!, lsb: (((hmtx[at + 2]! << 8) | hmtx[at + 3]!) << 16) >> 16 };
}

const wght = (value: number): FontVariation[] => [{ axis: 'wght', value }];

describe('variable-font axes (A32)', () => {
  it('reads the fvar axes with their names', () => {
    const font = variableFont();
    expect(parseFontAxes(font)).toEqual([{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }]);
    expect(parseFontAxes(variableFont({ fvar: false }))).toEqual([]);
  });

  it('instances a TrueType variable font at the requested axis values', () => {
    const font = variableFont();
    const at900 = instanceVariableFont(font, wght(900), 'TestVar XV wght900')!;
    expect(at900).not.toBeNull();
    expect(tableBytes(at900, 'fvar')).toBeNull();
    expect(tableBytes(at900, 'gvar')).toBeNull();
    expect(tableBytes(at900, 'glyf')).not.toBeNull();
    expect(tableBytes(at900, 'loca')).not.toBeNull();
    expect(glyphX(at900, 1)).toEqual({ xMin: 100, xMax: 900, xs: [100, 100, 900, 900] });
    expect(advanceOf(at900, 1)).toEqual({ advance: 700, lsb: 100 });
    /* glyph 2 references points 0 and 2 only; IUP interpolates points 1 and 3. */
    expect(glyphX(at900, 2)).toEqual({ xMin: 200, xMax: 800, xs: [200, 200, 800, 800] });
    expect(advanceOf(at900, 2)).toEqual({ advance: 600, lsb: 100 });

    const head = tableBytes(at900, 'head')!;
    expect((head[50]! << 8) | head[51]!).toBe(1);
    expect(readFontName(at900, 1)).toBe('TestVar XV wght900');
    expect(readFontName(at900, 16)).toBe('TestVar XV wght900');
    const os2 = tableBytes(at900, 'OS/2')!;
    expect((os2[4]! << 8) | os2[5]!).toBe(900);
    expect(checksum(at900)).toBe(0xb1b0afba);
  });

  it('instances the negative side of the axis and interpolates between the default and the peak', () => {
    const font = variableFont();
    const at100 = instanceVariableFont(font, wght(100), 'TestVar XV wght100')!;
    expect(glyphX(at100, 1)).toEqual({ xMin: 100, xMax: 550, xs: [100, 100, 550, 550] });
    expect(advanceOf(at100, 1)).toEqual({ advance: 600, lsb: 100 });
    expect(glyphX(at100, 2)).toEqual({ xMin: 100, xMax: 600, xs: [100, 100, 600, 600] });

    const at650 = instanceVariableFont(font, wght(650), 'TestVar XV wght650')!;
    expect(glyphX(at650, 1)).toEqual({ xMin: 100, xMax: 750, xs: [100, 100, 750, 750] });
    expect(advanceOf(at650, 1)).toEqual({ advance: 650, lsb: 100 });

    const at200 = instanceVariableFont(font, wght(200), 'TestVar XV wght200')!;
    expect(glyphX(at200, 1).xMax).toBe(567);

    const atDefault = instanceVariableFont(font, [], 'TestVar XV default')!;
    expect(glyphX(atDefault, 1)).toEqual({ xMin: 100, xMax: 600, xs: [100, 100, 600, 600] });
    expect(advanceOf(atDefault, 1)).toEqual({ advance: 600, lsb: 100 });

    /* Values outside the axis range clamp to the axis bounds. */
    const clamped = instanceVariableFont(font, wght(2000), 'TestVar XV wght2000')!;
    expect(glyphX(clamped, 1).xMax).toBe(900);
  });

  it('returns null for static fonts and for variable fonts without TrueType outlines', () => {
    expect(instanceVariableFont(variableFont({ fvar: false }), wght(900), 'Static')).toBeNull();
    expect(instanceVariableFont(variableFont({ gvar: false }), wght(900), 'NoGvar')).toBeNull();
  });

  it('names instances deterministically and labels axis values', () => {
    expect(fontInstanceFamily('Inter', [])).toBe('Inter');
    expect(fontInstanceFamily('Inter', [{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 90 }])).toBe('Inter XV wght700 wdth90');
    expect(fontVariationLabel([{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 90 }])).toBe('wght 700, wdth 90');
    expect(formatAxisValue(700)).toBe('700');
    expect(formatAxisValue(650.5)).toBe('650.5');
    expect(formatAxisValue(650.25)).toBe('650.25');
  });

  it('validates axis values: at most 8, one per axis tag, finite and in range', () => {
    expect(FONT_VARIATIONS_MAX).toBe(8);
    expect(FontVariationsSchema.parse([])).toEqual([]);
    expect(FontVariationsSchema.parse([{ axis: 'wght', value: 700 }])).toEqual([{ axis: 'wght', value: 700 }]);
    expect(FontVariationsSchema.safeParse(Array.from({ length: 8 }, (_, i) => ({ axis: `ax${i}0`, value: i }))).success).toBe(true);
    expect(FontVariationsSchema.safeParse(Array.from({ length: 9 }, (_, i) => ({ axis: `ax${i}0`, value: i }))).success).toBe(false);
    expect(FontVariationsSchema.safeParse([{ axis: 'wght', value: 700 }, { axis: 'WGHT', value: 400 }]).success).toBe(false);
    expect(FontVariationSchema.safeParse({ axis: 'wght', value: 1001 }).success).toBe(false);
    expect(FontVariationSchema.safeParse({ axis: 'wght', value: -1001 }).success).toBe(false);
    expect(FontVariationSchema.safeParse({ axis: 'wght', value: Number.NaN }).success).toBe(false);
    expect(FontVariationSchema.safeParse({ axis: 'wg', value: 700 }).success).toBe(false);
    expect(FontVariationSchema.safeParse({ axis: 'wght', value: 700, extra: 1 }).success).toBe(false);
    expect(FontAxisSchema.safeParse({ tag: 'wght', min: 100, default: 400, max: 900 }).success).toBe(true);
    expect(FontAxisSchema.safeParse({ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }).success).toBe(true);
    expect(FontAxisSchema.safeParse({ tag: 'wght', min: 100, default: 400 }).success).toBe(false);
  });

  it('adds axes to the font record with an empty default', () => {
    const plain = FontSchema.parse({ id: 'fnt_1', family: 'Inter', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64) });
    expect(plain.axes).toEqual([]);
    const variable = FontSchema.parse({
      id: 'fnt_2',
      family: 'Inter',
      path: 'fonts/fnt_2.ttf',
      sha256: 'b'.repeat(64),
      axes: [{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }],
    });
    expect(variable.axes).toHaveLength(1);
  });

  it('folds track axis values under clip overrides in resolveTextStyle', () => {
    const base = {
      schemaVersion: 4,
      id: 'prj_a32',
      name: 'A32',
      width: 1000,
      height: 500,
      fps: 30,
      background: '#000000',
      revision: 0,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const plain = parseProject({
      ...base,
      tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 1, text: { value: 'Hi' } }] }],
    });
    expect(plain.tracks[0]!.caption).toBeNull();
    expect(plain.tracks[0]!.clips[0]!.text!.fontVariations).toBeUndefined();
    expect(resolveTextStyle(plain.tracks[0]!, plain.tracks[0]!.clips[0]!).fontVariations).toEqual([]);

    const project = parseProject({
      ...base,
      tracks: [
        {
          id: 'trk_1',
          kind: 'caption',
          caption: { fontVariations: [{ axis: 'wght', value: 700 }] },
          clips: [
            { id: 'clp_1', start: 0, duration: 1, text: { value: 'Inherit' } },
            { id: 'clp_2', start: 1, duration: 1, text: { value: 'Override', fontVariations: [{ axis: 'wght', value: 300 }, { axis: 'wdth', value: 75 }] } },
            { id: 'clp_3', start: 2, duration: 1, text: { value: 'Clear', fontVariations: [] } },
          ],
        },
      ],
    });
    const track = project.tracks[0]!;
    expect(resolveTextStyle(track, track.clips[0]!).fontVariations).toEqual([{ axis: 'wght', value: 700 }]);
    expect(resolveTextStyle(track, track.clips[1]!).fontVariations).toEqual([{ axis: 'wght', value: 300 }, { axis: 'wdth', value: 75 }]);
    expect(resolveTextStyle(track, track.clips[2]!).fontVariations).toEqual([]);
  });

  it('accepts axis values on the clip style and rejects malformed ones', () => {
    expect(ClipTextStyleSchema.parse({ fontVariations: [{ axis: 'wght', value: 700 }] }).fontVariations).toEqual([{ axis: 'wght', value: 700 }]);
    expect(ClipTextSchema.safeParse({ value: 'Hi', fontVariations: [{ axis: 'wght', value: 700 }] }).success).toBe(true);
    expect(ClipTextSchema.safeParse({ value: 'Hi', fontVariations: [{ axis: 'wght', value: 700 }, { axis: 'wght', value: 400 }] }).success).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', fontVariations: [{ axis: 'weight', value: 700 }] }).success).toBe(false);
  });
});
