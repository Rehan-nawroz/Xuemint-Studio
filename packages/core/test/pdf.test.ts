import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { importEps, importPdf, importVector, isPdf } from '../src/pdf.js';

function bytesOf(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function makePdf(): Uint8Array {
  const content = [
    'q 1 0 0 1 10 10 cm 0 0 1 rg 0 0 50 20 re f Q',
    'BT /F1 12 Tf 10 80 Td (Hello PDF) Tj ET',
    '1 0 0 RG 2 w 0 0 m 100 0 l 100 50 l h S',
    'q 20 0 0 20 150 60 cm /Im1 Do Q',
  ].join('\n');
  const image = deflateSync(Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]));
  const objects: Uint8Array[] = [
    bytesOf('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    bytesOf('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    bytesOf(
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> /Font << /F1 6 0 R >> >> >>\nendobj\n',
    ),
    concat(bytesOf(`4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`)),
    concat(
      bytesOf(
        `5 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`,
      ),
      image,
      bytesOf('\nendstream\nendobj\n'),
    ),
    bytesOf('6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'),
    bytesOf('trailer\n<< /Root 1 0 R >>\n%%EOF\n'),
  ];
  return concat(bytesOf('%PDF-1.4\n'), ...objects);
}

describe('BM4 interop: PDF, AI and EPS import', () => {
  it('imports PDF shapes, text and images', () => {
    const bytes = makePdf();
    expect(isPdf(bytes)).toBe(true);
    const imported = importPdf(bytes);
    expect(imported.width).toBe(200);
    expect(imported.height).toBe(100);
    expect(imported.pages).toBe(1);
    expect(imported.shapes).toHaveLength(2);
    const rect = imported.shapes[0]!;
    expect(rect.kind).toBe('rect');
    expect(rect.fill).toMatchObject({ enabled: true, color: '#0000FF', opacity: 1 });
    expect(rect.center).toEqual({ x: 0.175, y: 0.8 });
    expect(rect.size).toEqual({ w: 0.25, h: 0.2 });
    const path = imported.shapes[1]!;
    expect(path.kind).toBe('path');
    expect(path.closed).toBe(true);
    expect(path.nodes?.map((node) => [node.x, node.y])).toEqual([
      [0, 1],
      [0.5, 1],
      [0.5, 0.5],
    ]);
    expect(path.stroke).toMatchObject({ enabled: true, color: '#FF0000', width: 0.02 });
    expect(imported.texts).toHaveLength(1);
    expect(imported.texts[0]).toMatchObject({ value: 'Hello PDF', fontSize: 12, color: '#000000', fontName: 'F1' });
    expect(imported.texts[0]!.x).toBeCloseTo(0.05, 4);
    expect(imported.texts[0]!.y).toBeCloseTo(0.2, 4);
    expect(imported.images).toHaveLength(1);
    const image = imported.images[0]!;
    expect(image).toMatchObject({ name: 'Im1', format: 'rgba', pixelWidth: 2, pixelHeight: 2 });
    expect(image.x).toBeCloseTo(0.75, 4);
    expect(image.y).toBeCloseTo(0.2, 4);
    expect(image.width).toBeCloseTo(0.1, 4);
    expect(image.height).toBeCloseTo(0.2, 4);
    expect([...(image.rgba ?? [])].slice(0, 8)).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  });

  it('treats a PDF-compatible Illustrator file as a PDF', () => {
    const bytes = makePdf();
    const imported = importVector(bytes);
    expect(imported.shapes.length).toBe(2);
    expect(imported.texts[0]?.value).toBe('Hello PDF');
  });

  it('imports EPS paths, colours, procedures and text', () => {
    const eps = [
      '%!PS-Adobe-3.0 EPSF-3.0',
      '%%BoundingBox: 0 0 100 100',
      '/red { 1 0 0 setrgbcolor } def',
      'newpath 10 10 moveto 90 10 lineto 90 90 lineto closepath red fill',
      '2 setlinewidth 0 0 0 setrgbcolor newpath 0 0 moveto 100 100 lineto stroke',
      '/Helvetica findfont 12 scalefont setfont 10 50 moveto (Hi EPS) show',
      'showpage',
      '%%EOF',
    ].join('\n');
    const imported = importEps(eps);
    expect(imported.width).toBe(100);
    expect(imported.height).toBe(100);
    expect(imported.shapes).toHaveLength(2);
    const filled = imported.shapes[0]!;
    expect(filled.kind).toBe('path');
    expect(filled.closed).toBe(true);
    expect(filled.fill).toMatchObject({ enabled: true, color: '#FF0000' });
    expect(filled.nodes?.map((node) => [node.x, node.y])).toEqual([
      [0.1, 0.9],
      [0.9, 0.9],
      [0.9, 0.1],
    ]);
    const stroked = imported.shapes[1]!;
    expect(stroked.stroke).toMatchObject({ enabled: true, color: '#000000', width: 0.02 });
    expect(imported.texts).toHaveLength(1);
    expect(imported.texts[0]).toMatchObject({ value: 'Hi EPS', fontSize: 12, color: '#000000' });
    expect(imported.texts[0]!.x).toBeCloseTo(0.1, 4);
    expect(imported.texts[0]!.y).toBeCloseTo(0.5, 4);
  });

  it('handles EPS curves, transforms and loops', () => {
    const eps = [
      '%%BoundingBox: 0 0 200 200',
      'gsave 2 2 scale 0 0 1 setrgbcolor',
      'newpath 0 0 moveto 25 0 50 25 50 50 curveto stroke',
      'grestore',
      '0 1 3 { pop } for',
      '%%EOF',
    ].join('\n');
    const imported = importEps(eps);
    expect(imported.shapes).toHaveLength(1);
    const curve = imported.shapes[0]!;
    expect(curve.kind).toBe('path');
    expect(curve.nodes).toHaveLength(2);
    expect(curve.nodes?.[0]?.out).toBeDefined();
    expect(curve.nodes?.[1]?.in).toBeDefined();
    expect(curve.stroke.color).toBe('#0000FF');
  });

  it('rejects data that is not a vector file', () => {
    expect(() => importVector(bytesOf('hello world'))).toThrow(/not a PDF/);
  });
});
