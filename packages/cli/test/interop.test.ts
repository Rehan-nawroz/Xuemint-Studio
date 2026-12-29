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
});
