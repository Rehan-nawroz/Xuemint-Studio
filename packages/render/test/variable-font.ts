/* A tiny synthetic variable TrueType font for renderer tests: family TestVar, one wght axis
   100..900 (default 400), glyph 1 = 'A' (rectangle 100..600 wide, widening to 900 at wght 900
   and narrowing to 550 at wght 100), glyph 2 = 'B' (same rectangle with an IUP-interpolated
   tuple). Built in memory so the tests need no font file on disk. */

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

export function variableFont(): Uint8Array {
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
  const fvar = new Writer()
    .u16(1).u16(0).u16(16).u16(2).u16(1).u16(20).u16(0).u16(8)
    .tag('wght').fixed(100).fixed(400).fixed(900).u16(0).u16(256)
    .done();
  const g1 = new Writer()
    .u16(2).u16(12)
    .u16(12).u16(0)
    .u16(6).u16(1)
    .u8(0x81).u8(0x41).i16(300).i16(300).u8(0x80).u8(0x40).i16(100).u8(0x81)
    .u8(0x87)
    .u8(0x81).u8(0x01).u8(-50 & 0xff).u8(-50 & 0xff).u8(0x83)
    .u8(0x87)
    .done();
  const g2 = new Writer()
    .u16(1).u16(8)
    .u16(10).u16(0x2000)
    .u8(0x02).u8(0x01).u8(0x00).u8(0x02)
    .u8(0x41).i16(100).i16(200)
    .u8(0x81)
    .done();
  const sharedOffset = 20 + 4 * 2;
  const dataOffset = sharedOffset + 2 * 2;
  const gvar = new Writer()
    .u16(1).u16(0).u16(1).u16(2).u32(sharedOffset).u16(3).u16(0).u32(dataOffset)
    .u16(0).u16(0).u16(g1.length / 2).u16((g1.length + g2.length) / 2)
    .i16(0x4000).i16(-0x4000)
    .raw(g1).raw(g2)
    .done();
  return assemble(
    new Map<string, Uint8Array>([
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
      ['fvar', fvar],
      ['gvar', gvar],
    ]),
  );
}
