import { describe, expect, it } from 'vitest';
import {
  ClipSchema,
  ClipTextSchema,
  ProjectSchema,
  curveLayout,
  mixHex,
  parseFontFamily,
  parseProject,
  remapRuns,
  resolveTextStyle,
  revealCount,
  runsProblem,
  textChunks,
  textureErosion,
  textureGlyph,
  type TextRun,
} from '../src/index.js';

function clipDoc(text: unknown) {
  return {
    schemaVersion: 4,
    id: 'prj_test',
    name: 'Test',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 2, text }] }],
  };
}

describe('runs', () => {
  it('accepts sorted non-overlapping runs inside the value', () => {
    const runs: TextRun[] = [
      { start: 0, end: 5, bold: true },
      { start: 6, end: 11, color: '#FF0000' },
    ];
    expect(runsProblem('Hello world', runs)).toBeNull();
  });

  it('reports overlap, out-of-range and reversed runs', () => {
    expect(runsProblem('Hello', [{ start: 0, end: 3 }, { start: 2, end: 4 }])).toContain('overlaps');
    expect(runsProblem('Hello', [{ start: 0, end: 6 }])).toContain('past the 5 characters');
    expect(runsProblem('Hello', [{ start: 3, end: 3 }])).toContain('end after it starts');
  });

  it('remaps runs when text is typed before, inside or after them', () => {
    const runs: TextRun[] = [{ start: 6, end: 11, bold: true }];
    expect(remapRuns('Hello world', runs, 'Say hello world')).toEqual([{ start: 10, end: 15, bold: true }]);
    expect(remapRuns('Hello world', runs, 'Hello brave world')).toEqual([{ start: 12, end: 17, bold: true }]);
    expect(remapRuns('Hello world', runs, 'Hello wor')).toEqual([{ start: 6, end: 9, bold: true }]);
    expect(remapRuns('Hello world', runs, 'Bye')).toEqual([]);
  });

  it('remaps only the characters outside the replaced span', () => {
    const runs: TextRun[] = [
      { start: 0, end: 3, italic: true },
      { start: 4, end: 9, color: '#00FF00' },
    ];
    const next = remapRuns('abc defgh', runs, 'abc Xefgh');
    expect(runsProblem('abc Xefgh', next)).toBeNull();
    /* The styled space was replaced by X, so the colour run now starts at the e after it. */
    expect(next).toEqual([
      { start: 0, end: 3, italic: true },
      { start: 5, end: 9, color: '#00FF00' },
    ]);
  });
});

describe('textChunks', () => {
  it('returns one chunk with no styling when nothing is set', () => {
    expect(textChunks('Hello', [], 'none')).toEqual([{ text: 'Hello', start: 0, end: 5, token: 0, run: null }]);
    expect(textChunks('', [], 'none')).toEqual([]);
  });

  it('splits at run boundaries and attaches the run style to each slice', () => {
    const chunks = textChunks('Hello world', [{ start: 6, end: 11, bold: true, color: '#FF0000' }], 'none');
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Hello ', 'world']);
    expect(chunks[0]!.run).toBeNull();
    expect(chunks[1]!.run).toMatchObject({ bold: true, color: '#FF0000' });
  });

  it('splits words and letters into reveal tokens, keeping spaces with the word before', () => {
    const words = textChunks('One two three', [], 'words');
    expect(words.map((chunk) => [chunk.text, chunk.token])).toEqual([
      ['One ', 0],
      ['two ', 1],
      ['three', 2],
    ]);
    const letters = textChunks('Hi yo', [], 'letters');
    expect(letters.map((chunk) => [chunk.text, chunk.token])).toEqual([
      ['H', 0],
      ['i ', 1],
      ['y', 2],
      ['o', 3],
    ]);
    expect(revealCount('One two three', 'words')).toBe(3);
    expect(revealCount('Hi yo', 'letters')).toBe(4);
  });

  it('crosses runs and reveal tokens, sharing style and token separately', () => {
    const chunks = textChunks('ab cd', [{ start: 1, end: 4, underline: true }], 'letters');
    expect(chunks.map((chunk) => [chunk.text, chunk.token, chunk.run !== null])).toEqual([
      ['a', 0, false],
      ['b ', 1, true],
      ['c', 2, true],
      ['d', 3, false],
    ]);
  });
});

describe('colours', () => {
  it('mixes two hex colours with clamping', () => {
    expect(mixHex('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mixHex('#FF0000', '#0000FF', 0)).toBe('#FF0000');
    expect(mixHex('#FF0000', '#0000FF', 2)).toBe('#0000FF');
  });
});

/* Build a minimal sfnt with one `name` table; enough for the family parser. */
function fontBuffer(records: { platform: number; encoding: number; language: number; nameId: number; value: string }[]): Buffer {
  const encoded = records.map((record) => {
    if (record.platform === 3) {
      const bytes = Buffer.alloc(record.value.length * 2);
      for (let i = 0; i < record.value.length; i++) bytes.writeUInt16BE(record.value.charCodeAt(i), i * 2);
      return bytes;
    }
    return Buffer.from(record.value, 'latin1');
  });
  const header = Buffer.alloc(6);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(records.length, 2);
  header.writeUInt16BE(6 + records.length * 12, 4);
  const table = Buffer.alloc(records.length * 12);
  let stringAt = 0;
  records.forEach((record, index) => {
    const at = index * 12;
    table.writeUInt16BE(record.platform, at);
    table.writeUInt16BE(record.encoding, at + 2);
    table.writeUInt16BE(record.language, at + 4);
    table.writeUInt16BE(record.nameId, at + 6);
    table.writeUInt16BE(encoded[index]!.length, at + 8);
    table.writeUInt16BE(stringAt, at + 10);
    stringAt += encoded[index]!.length;
  });
  const nameTable = Buffer.concat([header, table, ...encoded]);
  const directory = Buffer.alloc(12 + 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(1, 4);
  directory.write('name', 12, 'ascii');
  directory.writeUInt32BE(0, 16);
  directory.writeUInt32BE(12 + 16, 20);
  directory.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([directory, nameTable]);
}

describe('parseFontFamily', () => {
  it('prefers the Windows typographic family and decodes UTF-16BE', () => {
    const buffer = fontBuffer([
      { platform: 1, encoding: 0, language: 0, nameId: 1, value: 'Mac Name' },
      { platform: 3, encoding: 1, language: 0x0409, nameId: 1, value: 'Legacy Name' },
      { platform: 3, encoding: 1, language: 0x0409, nameId: 16, value: 'Typographic Name' },
    ]);
    expect(parseFontFamily(buffer)).toBe('Typographic Name');
  });

  it('falls back to the legacy family and the Mac Roman table', () => {
    expect(
      parseFontFamily(fontBuffer([{ platform: 3, encoding: 1, language: 0x0409, nameId: 1, value: 'Legacy Name' }])),
    ).toBe('Legacy Name');
    expect(parseFontFamily(fontBuffer([{ platform: 1, encoding: 0, language: 0, nameId: 1, value: 'Mac Name' }]))).toBe(
      'Mac Name',
    );
  });

  it('strips commas and control characters and rejects non-font buffers', () => {
    const buffer = fontBuffer([{ platform: 3, encoding: 1, language: 0x0409, nameId: 1, value: 'Bad, Name' }]);
    expect(parseFontFamily(buffer)).toBe('Bad Name');
    expect(parseFontFamily(Buffer.from('not a font at all'))).toBeNull();
    expect(parseFontFamily(Buffer.alloc(0))).toBeNull();
  });
});

describe('texture grain and erosion', () => {
  it('scatters, condenses and erodes distress text deterministically', () => {
    const first = textureGlyph('distress', 3, 1);
    const second = textureGlyph('distress', 3, 1);
    expect(first).toEqual(second);
    expect(first.scaleX).toBeLessThan(0.85);
    expect(Math.abs(first.dxEm) + Math.abs(first.dyEm)).toBeGreaterThan(0.01);
    expect(first.alpha).toBeLessThan(1);
    const grid = textureErosion('distress', 3, 1)!;
    expect(grid.cols).toBeGreaterThan(1);
    expect(grid.rows).toBeGreaterThan(1);
    expect(grid.kept.some((keep) => !keep)).toBe(true);
    expect(grid.kept.some((keep) => keep)).toBe(true);
    expect(textureErosion('distress', 3, 0)).toBeNull();
  });

  it('cuts scanline rows into alternating bands', () => {
    const grid = textureErosion('scanline', 0, 1)!;
    expect(grid.cols).toBe(1);
    for (let row = 0; row < grid.rows; row += 1) {
      if (row % 2 === 0) expect(grid.kept[row]).toBe(true);
    }
    expect(grid.kept.some((keep) => !keep)).toBe(true);
  });

  it('lays curved text out with real glyph advances when supplied', () => {
    const layout = curveLayout('ABC', 0, 100, 4, 1.18, () => 10);
    expect(layout.width).toBeCloseTo(3 * 14);
    expect(layout.chars.map((char) => char.x)).toEqual([-14, 0, 14]);
    const fallback = curveLayout('ABC', 0, 100, 0);
    expect(fallback.width).toBeCloseTo(3 * 58);
  });
});

describe('schema wiring', () => {
  it('folds fill and reveal fields through resolveTextStyle', () => {
    const project = parseProject(
      clipDoc({ value: 'Hi', fill: 'gradient', fillColor2: '#FFD166', fillAngle: 90, reveal: 'words', revealInterval: 0.3 }),
    );
    const track = project.tracks[0]!;
    expect(resolveTextStyle(track, track.clips[0]!)).toMatchObject({
      fill: 'gradient',
      fillColor2: '#FFD166',
      fillAngle: 90,
      reveal: 'words',
      revealInterval: 0.3,
    });
  });

  it('defaults the new fields and keeps old documents readable', () => {
    const text = ClipTextSchema.parse({ value: 'Hi' });
    expect(text).toMatchObject({ runs: [] });
    expect(text).not.toHaveProperty('fill');
    const project = parseProject(clipDoc({ value: 'Hi' }));
    expect(project.fonts).toEqual([]);
    expect(resolveTextStyle(project.tracks[0]!, project.tracks[0]!.clips[0]!)).toMatchObject({
      fill: 'solid',
      fillColor2: '#000000',
      fillAngle: 180,
      reveal: 'none',
      revealInterval: 0.16,
    });
  });

  it('refuses runs past the text or overlapping in a document', () => {
    const project = ProjectSchema.safeParse(clipDoc({ value: 'Hi', runs: [{ start: 0, end: 5, bold: true }] }));
    expect(project.success).toBe(false);
    expect(ClipSchema.safeParse({ id: 'clp', start: 0, duration: 1, text: { value: 'Hi', runs: [{ start: 0, end: 1 }, { start: 0, end: 2 }] } }).success).toBe(false);
  });

  it('validates fonts on the project', () => {
    const withFont = {
      ...clipDoc(null),
      fonts: [{ id: 'fnt_1', family: 'Zmpct', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64) }],
    };
    expect(ProjectSchema.parse(withFont).fonts).toHaveLength(1);
    const bad = { ...withFont, fonts: [{ id: 'fnt_1', family: 'A, B', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64) }] };
    expect(ProjectSchema.safeParse(bad).success).toBe(false);
  });
});
