import { z } from 'zod';

/* Font files are read for their human family name and variable-font axes, straight from the sfnt tables. */

const SFNT_TRUETYPE = 0x00010000;
const SFNT_OTTO = 0x4f54544f; // 'OTTO' — CFF-flavoured OpenType
const SFNT_TRUE = 0x74727565; // 'true'

type NameRecord = {
  platform: number;
  encoding: number;
  language: number;
  nameId: number;
  length: number;
  offset: number;
};

function decodeUtf16be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
  return out;
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

function score(record: NameRecord): number {
  const platform = record.platform === 3 ? 300 : record.platform === 0 ? 200 : record.platform === 1 ? 100 : 0;
  const name = record.nameId === 16 ? 40 : record.nameId === 1 ? 30 : 0;
  if (name === 0) return 0;
  const language =
    record.platform === 3 && record.language === 0x0409
      ? 20
      : record.platform === 1 && record.language === 0
        ? 10
        : 0;
  return platform + name + language;
}

function cleanFamily(raw: string): string | null {
  /* Commas separate families in CSS/ASS and control characters have no place in a name. */
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned === '' ? null : cleaned;
}

/**
 * Read the family name from a TrueType/OpenType buffer's `name` table. Prefers the typographic
 * family (nameID 16) over the legacy family (nameID 1), Windows UTF-16BE over other encodings.
 * Returns null when the buffer is not a readable sfnt font.
 */
export function parseFontFamily(buffer: Uint8Array): string | null {
  if (buffer.length < 12) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const version = view.getUint32(0);
  if (version !== SFNT_TRUETYPE && version !== SFNT_OTTO && version !== SFNT_TRUE) return null;
  const tableCount = view.getUint16(4);
  let nameOffset = -1;
  let nameLength = 0;
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + i * 16;
    if (record + 16 > buffer.length) break;
    const tag = String.fromCharCode(buffer[record]!, buffer[record + 1]!, buffer[record + 2]!, buffer[record + 3]!);
    if (tag !== 'name') continue;
    nameOffset = view.getUint32(record + 8);
    nameLength = view.getUint32(record + 12);
    break;
  }
  if (nameOffset < 0 || nameOffset + 6 > buffer.length) return null;
  const tableEnd = Math.min(buffer.length, nameOffset + nameLength);
  const count = view.getUint16(nameOffset + 2);
  const stringOffset = view.getUint16(nameOffset + 4);
  const records: NameRecord[] = [];
  for (let i = 0; i < count; i++) {
    const at = nameOffset + 6 + i * 12;
    if (at + 12 > tableEnd) break;
    const record: NameRecord = {
      platform: view.getUint16(at),
      encoding: view.getUint16(at + 2),
      language: view.getUint16(at + 4),
      nameId: view.getUint16(at + 6),
      length: view.getUint16(at + 8),
      offset: view.getUint16(at + 10),
    };
    if (score(record) > 0) records.push(record);
  }
  records.sort((a, b) => score(b) - score(a));
  for (const record of records) {
    const start = nameOffset + stringOffset + record.offset;
    const end = start + record.length;
    if (start < 0 || end > tableEnd) continue;
    const bytes = buffer.subarray(start, end);
    let raw: string;
    if (record.platform === 3 || record.platform === 0) raw = decodeUtf16be(bytes);
    else if (record.platform === 1) raw = decodeLatin1(bytes);
    else continue;
    const family = cleanFamily(raw);
    if (family !== null) return family;
  }
  return null;
}

/** One variation axis of a variable font, read from its `fvar` table. */
export const FontAxisSchema = z
  .object({
    tag: z.string().regex(/^[A-Za-z0-9]{4}$/, 'an axis tag is four letters or digits, like wght'),
    min: z.number().finite(),
    default: z.number().finite(),
    max: z.number().finite(),
    name: z.string().max(60).optional(),
  })
  .strict();

export type FontAxis = z.infer<typeof FontAxisSchema>;

/** At most this many axis values on one text style. */
export const FONT_VARIATIONS_MAX = 8;

/** One requested axis value on a text style, e.g. { axis: 'wght', value: 700 }. */
export const FontVariationSchema = z
  .object({
    axis: z
      .string()
      .regex(/^[A-Za-z0-9]{4}$/, 'an axis tag is four letters or digits, like wght')
      .describe("Variation axis tag, e.g. 'wght' or 'wdth'."),
    value: z
      .number()
      .finite()
      .min(-1000)
      .max(1000)
      .describe("Axis value in the font's own units; clamped to the axis range when rendered."),
  })
  .strict();

export type FontVariation = z.infer<typeof FontVariationSchema>;

/** A text style's variable-font axis values: at most 8, one per axis tag. */
export const FontVariationsSchema = z
  .array(FontVariationSchema)
  .max(FONT_VARIATIONS_MAX, { message: `at most ${FONT_VARIATIONS_MAX} variable-font axes per style` })
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of list.entries()) {
      const key = entry.axis.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'axis'], message: `axis ${entry.axis} is set twice` });
      }
      seen.add(key);
    }
  });

/** A readable axis value: integers without decimals, fractions to two places. */
export function formatAxisValue(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** `wght 700, wdth 90` — the human label used in timeline notes and the inspector. */
export function fontVariationLabel(variations: readonly FontVariation[]): string {
  return variations.map((entry) => `${entry.axis} ${formatAxisValue(entry.value)}`).join(', ');
}

/**
 * The family name of the static instance the renderer writes for a variable font at these axis
 * values: `<family> XV wght700 wdth90`. Deterministic, comma-free (ASS style names cannot hold
 * commas) and distinct from the base family so libass picks the instance, not the variable file.
 */
export function fontInstanceFamily(family: string, variations: readonly FontVariation[]): string {
  if (variations.length === 0) return family;
  const suffix = variations.map((entry) => `${entry.axis}${formatAxisValue(entry.value)}`).join(' ');
  return `${family} XV ${suffix}`;
}

/** The two font formats Xuemint bundles: TrueType and CFF/OpenType. */
export const FONT_EXTENSIONS = ['.ttf', '.otf'] as const;

export function fontExtension(file: string): (typeof FONT_EXTENSIONS)[number] | null {
  const lower = file.toLowerCase();
  for (const extension of FONT_EXTENSIONS) if (lower.endsWith(extension)) return extension;
  return null;
}

/** One raw `fvar` axis record: tag, user-space range and default. */
export type FvarAxis = { tag: string; min: number; defaultValue: number; maxValue: number; nameId: number };

/** Locate a table in the sfnt directory; null when the font has no such table. */
export function fontTable(buffer: Uint8Array, wanted: string): { offset: number; length: number } | null {
  if (buffer.length < 12) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const tableCount = view.getUint16(4);
  for (let i = 0; i < tableCount; i += 1) {
    const record = 12 + i * 16;
    if (record + 16 > buffer.length) break;
    const tag = String.fromCharCode(buffer[record]!, buffer[record + 1]!, buffer[record + 2]!, buffer[record + 3]!);
    if (tag !== wanted) continue;
    return { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) };
  }
  return null;
}

/** Read one name record (by nameID) from the sfnt `name` table, preferring Windows English. */
export function readFontName(buffer: Uint8Array, nameId: number): string | null {
  const table = fontTable(buffer, 'name');
  if (table === null || table.offset + 6 > buffer.length) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const nameOffset = table.offset;
  const tableEnd = Math.min(buffer.length, nameOffset + table.length);
  const count = view.getUint16(nameOffset + 2);
  const stringOffset = view.getUint16(nameOffset + 4);
  const records: NameRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = nameOffset + 6 + i * 12;
    if (at + 12 > tableEnd) break;
    const record: NameRecord = {
      platform: view.getUint16(at),
      encoding: view.getUint16(at + 2),
      language: view.getUint16(at + 4),
      nameId: view.getUint16(at + 6),
      length: view.getUint16(at + 8),
      offset: view.getUint16(at + 10),
    };
    if (record.nameId === nameId) records.push(record);
  }
  records.sort((a, b) => score(b) - score(a));
  for (const record of records) {
    const start = nameOffset + stringOffset + record.offset;
    const end = start + record.length;
    if (start < 0 || end > tableEnd) continue;
    const bytes = buffer.subarray(start, end);
    let raw: string;
    if (record.platform === 3 || record.platform === 0) raw = decodeUtf16be(bytes);
    else if (record.platform === 1) raw = decodeLatin1(bytes);
    else continue;
    const cleaned = cleanFamily(raw);
    if (cleaned !== null) return cleaned;
  }
  return null;
}

/** Raw `fvar` axes of a variable font; empty for a static font or a font without `fvar`. */
export function readFvarAxes(buffer: Uint8Array): FvarAxis[] {
  const table = fontTable(buffer, 'fvar');
  if (table === null || table.offset + 16 > buffer.length) return [];
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const base = table.offset;
  const major = view.getUint16(base);
  if (major !== 1) return [];
  const axesArrayOffset = view.getUint16(base + 4);
  const axisCount = view.getUint16(base + 8);
  const axisSize = view.getUint16(base + 10);
  if (axisSize < 20) return [];
  const axes: FvarAxis[] = [];
  for (let i = 0; i < axisCount; i += 1) {
    const at = base + axesArrayOffset + i * axisSize;
    if (at + 20 > base + table.length) break;
    const tag = String.fromCharCode(buffer[at]!, buffer[at + 1]!, buffer[at + 2]!, buffer[at + 3]!);
    axes.push({
      tag,
      min: view.getInt32(at + 4) / 65536,
      defaultValue: view.getInt32(at + 8) / 65536,
      maxValue: view.getInt32(at + 12) / 65536,
      nameId: view.getUint16(at + 18),
    });
  }
  return axes;
}

/** The variation axes of a font file with their human names, ready for the project font record. */
export function parseFontAxes(buffer: Uint8Array): FontAxis[] {
  return readFvarAxes(buffer).map((axis) => {
    const name = readFontName(buffer, axis.nameId);
    return {
      tag: axis.tag,
      min: axis.min,
      default: axis.defaultValue,
      max: axis.maxValue,
      ...(name === null ? {} : { name }),
    };
  });
}

/** Font-wide and per-glyph measurements needed to place text without asking libass to measure it. */
export type FontMetrics = {
  unitsPerEm: number;
  /** OS/2 win ascent (or hhea ascender), in font units. */
  ascent: number;
  /** OS/2 win descent (or hhea descender) as a positive value, in font units. */
  descent: number;
  glyphId(codePoint: number): number;
  advanceOf(glyph: number): number;
  /** Glyph bounding box `[xMin, yMin, xMax, yMax]` in font units; null for empty glyphs. */
  bboxOf(glyph: number): readonly [number, number, number, number] | null;
};

/** One line's measured ink and advance, relative to its line box (top-left at 0,0). */
export type FontLineMetrics = {
  advance: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

type CmapLookup = (codePoint: number) => number;

function cmapLookup(buffer: Uint8Array, view: DataView, offset: number, length: number): CmapLookup | null {
  if (offset + 4 > buffer.length || length < 4) return null;
  const format = view.getUint16(offset);
  const end = Math.min(buffer.length, offset + length);
  if (format === 4) {
    if (offset + 14 > end) return null;
    const segCount = view.getUint16(offset + 6) / 2;
    const endCodes = offset + 14;
    const startCodes = endCodes + segCount * 2 + 2;
    const deltas = startCodes + segCount * 2;
    const ranges = deltas + segCount * 2;
    if (ranges + segCount * 2 > end) return null;
    return (codePoint) => {
      if (codePoint > 0xffff) return 0;
      for (let i = 0; i < segCount; i += 1) {
        const endCode = view.getUint16(endCodes + i * 2);
        if (codePoint > endCode) continue;
        const startCode = view.getUint16(startCodes + i * 2);
        if (codePoint < startCode) return 0;
        const delta = view.getInt16(deltas + i * 2);
        const range = view.getUint16(ranges + i * 2);
        if (range === 0) return (codePoint + delta) & 0xffff;
        const at = ranges + i * 2 + range + (codePoint - startCode) * 2;
        if (at + 2 > end) return 0;
        const glyph = view.getUint16(at);
        return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
      }
      return 0;
    };
  }
  if (format === 12) {
    if (offset + 16 > end) return null;
    const groups = view.getUint32(offset + 12);
    const base = offset + 16;
    if (base + groups * 12 > end) return null;
    return (codePoint) => {
      let low = 0;
      let high = groups - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const at = base + mid * 12;
        const start = view.getUint32(at);
        const stop = view.getUint32(at + 4);
        if (codePoint < start) high = mid - 1;
        else if (codePoint > stop) low = mid + 1;
        else return view.getUint32(at + 8) + (codePoint - start);
      }
      return 0;
    };
  }
  return null;
}

function readCmap(buffer: Uint8Array, view: DataView, offset: number, length: number): CmapLookup | null {
  if (offset + 4 > buffer.length || length < 4) return null;
  const count = view.getUint16(offset + 2);
  let best: { score: number; lookup: CmapLookup } | null = null;
  for (let i = 0; i < count; i += 1) {
    const record = offset + 4 + i * 8;
    if (record + 8 > offset + length || record + 8 > buffer.length) break;
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    const subOffset = offset + view.getUint32(record + 4);
    if (subOffset + 4 > buffer.length) continue;
    const format = view.getUint16(subOffset);
    const subLength = format === 12 ? 0 : view.getUint16(subOffset + 2);
    const lookup = cmapLookup(buffer, view, subOffset, format === 12 ? buffer.length - subOffset : subLength);
    if (lookup === null) continue;
    const formatScore = format === 12 ? 50 : 40;
    const platformScore = platform === 3 && encoding === 10 ? 30 : platform === 3 && encoding === 1 ? 25 : platform === 0 ? 20 : 0;
    const score = formatScore + platformScore;
    if (best === null || score > best.score) best = { score, lookup };
  }
  return best?.lookup ?? null;
}

/** Parse the TrueType tables that govern libass line-box scaling and glyph ink bounds. */
export function readFontMetrics(buffer: Uint8Array): FontMetrics | null {
  if (buffer.length < 12) return null;
  const head = fontTable(buffer, 'head');
  const hhea = fontTable(buffer, 'hhea');
  const hmtx = fontTable(buffer, 'hmtx');
  const maxp = fontTable(buffer, 'maxp');
  const cmap = fontTable(buffer, 'cmap');
  const loca = fontTable(buffer, 'loca');
  const glyf = fontTable(buffer, 'glyf');
  if (head === null || hhea === null || hmtx === null || maxp === null || cmap === null || loca === null || glyf === null) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (head.offset + 54 > buffer.length || hhea.offset + 36 > buffer.length || maxp.offset + 6 > buffer.length) return null;
  const unitsPerEm = view.getUint16(head.offset + 18);
  const indexToLocFormat = view.getInt16(head.offset + 50);
  const numGlyphs = view.getUint16(maxp.offset + 4);
  const numberOfHMetrics = view.getUint16(hhea.offset + 34);
  if (unitsPerEm === 0 || numGlyphs === 0 || numberOfHMetrics === 0) return null;
  let ascent = view.getInt16(hhea.offset + 4);
  let descent = -view.getInt16(hhea.offset + 6);
  const os2 = fontTable(buffer, 'OS/2');
  if (os2 !== null && os2.offset + 78 <= buffer.length) {
    const winAscent = view.getUint16(os2.offset + 74);
    const winDescent = view.getUint16(os2.offset + 76);
    if (winAscent + winDescent > 0) {
      ascent = winAscent;
      descent = winDescent;
    }
  }
  if (ascent <= 0 || descent <= 0 || ascent + descent <= 0) return null;
  const lookup = readCmap(buffer, view, cmap.offset, cmap.length);
  if (lookup === null) return null;
  const locaOffset = (glyph: number): number => {
    if (glyph < 0 || glyph > numGlyphs) return -1;
    if (indexToLocFormat === 0) {
      const at = loca.offset + glyph * 2;
      return at + 2 <= buffer.length ? view.getUint16(at) * 2 : -1;
    }
    const at = loca.offset + glyph * 4;
    return at + 4 <= buffer.length ? view.getUint32(at) : -1;
  };
  const glyphEnd = Math.min(buffer.length, glyf.offset + glyf.length);
  return {
    unitsPerEm,
    ascent,
    descent,
    glyphId: lookup,
    advanceOf(glyph) {
      const index = Math.min(Math.max(0, glyph), numberOfHMetrics - 1);
      const at = hmtx.offset + index * 4;
      return at + 2 <= buffer.length ? view.getUint16(at) : 0;
    },
    bboxOf(glyph) {
      const start = locaOffset(glyph);
      const stop = locaOffset(glyph + 1);
      if (start < 0 || stop <= start) return null;
      const at = glyf.offset + start;
      if (at + 10 > glyphEnd || glyf.offset + stop > glyphEnd) return null;
      const xMin = view.getInt16(at + 2);
      const yMin = view.getInt16(at + 4);
      const xMax = view.getInt16(at + 6);
      const yMax = view.getInt16(at + 8);
      if (xMax <= xMin || yMax <= yMin) return null;
      return [xMin, yMin, xMax, yMax];
    },
  };
}

/**
 * Measure one line the way libass lays it out: the line box is exactly `fontSize` tall, split at
 * the font's win ascent/descent ratio, with advances and tracking along the baseline.
 */
export function measureFontLine(
  metrics: FontMetrics,
  text: string,
  fontSize: number,
  tracking = 0,
): FontLineMetrics | null {
  const scale = fontSize / (metrics.ascent + metrics.descent);
  const baseline = metrics.ascent * scale;
  const chars = [...text];
  let pen = 0;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let index = 0; index < chars.length; index += 1) {
    const codePoint = chars[index]!.codePointAt(0)!;
    const glyph = metrics.glyphId(codePoint);
    const box = metrics.bboxOf(glyph);
    if (box !== null) {
      left = Math.min(left, pen + box[0] * scale);
      right = Math.max(right, pen + box[2] * scale);
      top = Math.min(top, baseline - box[3] * scale);
      bottom = Math.max(bottom, baseline - box[1] * scale);
    }
    pen += metrics.advanceOf(glyph) * scale;
    if (index + 1 < chars.length) pen += tracking;
  }
  if (!Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(top) || !Number.isFinite(bottom)) return null;
  return { advance: pen, left, right, top, bottom };
}
