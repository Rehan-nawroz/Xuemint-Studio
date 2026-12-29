import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const lines: Lines = { out: [], err: [] };
  const code = await run(argv, makeIo(lines));
  return { code, ...lines };
}

const lottieDoc = {
  v: '5.12.0',
  w: 320,
  h: 180,
  fr: 10,
  ip: 0,
  op: 20,
  fonts: { list: [{ fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold' }] },
  layers: [
    {
      ty: 4,
      nm: 'box',
      ks: { p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, a: { a: 0, k: [0, 0] } },
      shapes: [
        {
          ty: 'gr',
          it: [
            { ty: 'rc', p: { a: 0, k: [80, 90] }, s: { a: 0, k: [80, 60] }, r: { a: 0, k: 0 } },
            { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } },
            { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
          ],
        },
      ],
    },
    {
      ty: 5,
      nm: 'title',
      ks: { p: { a: 0, k: [160, 60] }, o: { a: 0, k: 100 } },
      t: { d: { k: [{ s: { t: 'Lottie CLI', s: 24, fc: [1, 1, 1], f: 'Inter-Bold', j: 0 } }] } },
    },
  ],
};

const figmaJson = {
  name: 'Card',
  document: {
    id: '0:0',
    type: 'DOCUMENT',
    children: [
      {
        id: '0:1',
        type: 'CANVAS',
        children: [
          {
            id: '1:1',
            type: 'FRAME',
            name: 'Card',
            absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 200 },
            fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 1 }],
            children: [
              {
                id: '1:2',
                type: 'RECTANGLE',
                name: 'Bar',
                absoluteBoundingBox: { x: 20, y: 20, width: 100, height: 40 },
                fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }],
              },
              {
                id: '1:3',
                type: 'TEXT',
                name: 'Label',
                characters: 'Hello Figma',
                absoluteBoundingBox: { x: 20, y: 100, width: 200, height: 30 },
                style: { fontSize: 24, textAlignHorizontal: 'LEFT', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }] },
              },
            ],
          },
        ],
      },
    ],
  },
};

function makePdf(): Buffer {
  const content = ['q 0 0 1 rg 0 0 50 20 re f Q', 'BT /F1 12 Tf 10 80 Td (Hello PDF) Tj ET'].join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    'trailer\n<< /Root 1 0 R >>\n%%EOF\n',
  ];
  return Buffer.from(`%PDF-1.4\n${objects.join('')}`, 'latin1');
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-cli-interop-'));
  dir = join(root, 'film');
  expect(await cli(['new', dir, '--size', '320x180', '--fps', '10'])).toMatchObject({ code: 0 });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('BM4 CLI interop: PSD, PDF, Figma, AAF, OMF and Blender', () => {
  it('imports a Figma JSON export as shapes and text', async () => {
    await writeFile(join(root, 'card.json'), JSON.stringify(figmaJson));
    const result = await cli(['interop', dir, 'figma', '--file', 'card.json', '--duration', '2', '--json']);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out.at(-1)!) as { ok: boolean; shapes: number; texts: number; shapeClipId: string; textClipIds: string[] };
    expect(report.ok).toBe(true);
    expect(report.shapes).toBeGreaterThanOrEqual(2);
    expect(report.texts).toBe(1);
    expect(report.shapeClipId).toBeTruthy();
    expect(report.textClipIds).toHaveLength(1);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ kind: string; clips: Array<{ text?: { value: string } }> }> };
    expect(project.tracks.flatMap((track) => track.clips).some((clip) => clip.text?.value === 'Hello Figma')).toBe(true);
  });

  it('imports a PDF page as shapes and text', async () => {
    await writeFile(join(root, 'page.pdf'), makePdf());
    const result = await cli(['interop', dir, 'pdf', '--file', 'page.pdf', '--duration', '2', '--json']);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out.at(-1)!) as { ok: boolean; shapes: number; texts: number; pages: number };
    expect(report.ok).toBe(true);
    expect(report.pages).toBe(1);
    expect(report.shapes).toBe(1);
    expect(report.texts).toBe(1);
  });

  it('exports AAF and OMF files', async () => {
    const aaf = await cli(['interop', dir, 'aaf', '--out', 'out/timeline.aaf']);
    expect(aaf.code).toBe(0);
    const aafBytes = await readFile(join(dir, 'out', 'timeline.aaf'));
    expect(aafBytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
    const omf = await cli(['interop', dir, 'omf', '--out', 'out/timeline.omf']);
    expect(omf.code).toBe(0);
    const omfBytes = await readFile(join(dir, 'out', 'timeline.omf'));
    expect(omfBytes.length).toBeGreaterThan(100);
    const raw = await cli(['interop', dir, 'omf']);
    expect(raw.code).toBe(0);
    expect(Buffer.from(raw.out.at(-1)!, 'base64').length).toBe(omfBytes.length);
  });

  it('exports a Blender camera script', async () => {
    const raw = await cli(['interop', dir, 'blender', '--name', 'ShotCam', '--lights']);
    expect(raw.code).toBe(0);
    expect(raw.out.join('\n')).toContain('ShotCam');
    const written = await cli(['interop', dir, 'blender', '--out', 'out/camera.py']);
    expect(written.code).toBe(0);
    expect(await readFile(join(dir, 'out', 'camera.py'), 'utf8')).toContain('bpy');
  });

  it('imports and exports Lottie JSON and dotLottie archives', async () => {
    await writeFile(join(root, 'intro.json'), JSON.stringify(lottieDoc));
    const imported = await cli(['interop', dir, 'lottie', '--file', 'intro.json', '--duration', '2', '--json']);
    expect(imported.code).toBe(0);
    const report = JSON.parse(imported.out.at(-1)!) as { ok: boolean; shapes: number; texts: number; skipped: string[] };
    expect(report).toMatchObject({ ok: true, shapes: 1, texts: 1 });
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ text?: { value: string; fontFamily?: string; align?: string } }> }>;
    };
    const title = project.tracks.flatMap((track) => track.clips).find((clip) => clip.text?.value === 'Lottie CLI');
    expect(title?.text).toMatchObject({ fontFamily: 'Inter', align: 'left' });

    const raw = await cli(['interop', dir, 'lottie-export']);
    expect(raw.code).toBe(0);
    expect(JSON.parse(raw.out.at(-1)!)).toMatchObject({ v: '5.12.0', w: 320, h: 180, fr: 10 });

    const json = await cli(['interop', dir, 'lottie-export', '--out', 'out/anim.json', '--name', 'Intro', '--json']);
    expect(json.code).toBe(0);
    const jsonReport = JSON.parse(json.out.at(-1)!) as { ok: boolean; format: string; layers: number; warnings: string[] };
    expect(jsonReport).toMatchObject({ ok: true, format: 'lottie' });
    expect(jsonReport.layers).toBeGreaterThanOrEqual(2);
    const doc = JSON.parse(await readFile(join(dir, 'out', 'anim.json'), 'utf8')) as { nm: string; layers: Array<{ ty: number }> };
    expect(doc.nm).toBe('Intro');
    expect(doc.layers.some((layer) => layer.ty === 4)).toBe(true);
    expect(doc.layers.some((layer) => layer.ty === 5)).toBe(true);

    const packed = await cli(['interop', dir, 'lottie-export', '--out', 'out/anim.lottie', '--json']);
    expect(packed.code).toBe(0);
    expect((JSON.parse(packed.out.at(-1)!) as { format: string }).format).toBe('dotlottie');
    const bytes = await readFile(join(dir, 'out', 'anim.lottie'));
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');

    const reimported = await cli(['interop', dir, 'lottie', '--file', 'out/anim.lottie', '--at', '5', '--duration', '1', '--json']);
    expect(reimported.code).toBe(0);
    expect(JSON.parse(reimported.out.at(-1)!)).toMatchObject({ ok: true, texts: 1 });

    await writeFile(join(root, 'bad.lottie'), 'not a zip or json');
    const bad = await cli(['interop', dir, 'lottie', '--file', 'bad.lottie']);
    expect(bad.code).toBe(1);
    expect(bad.err.join('\n')).toContain('ERROR INVALID_ARGS');
    await writeFile(join(root, 'empty.lottie'), Buffer.from('PK\x03\x04broken'));
    const broken = await cli(['interop', dir, 'lottie', '--file', 'empty.lottie']);
    expect(broken.code).toBe(1);
    expect(broken.err.join('\n')).toContain('dotLottie archive is not a ZIP file');
  });
});
