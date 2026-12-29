import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '@xuemint/schema';
import { run } from '../src/run.js';

let root: string;
let dir: string;

function document() {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_cli_vars',
    name: 'CLI Variables',
    width: 160,
    height: 90,
    fps: 10,
    background: '#102030',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    variables: [
      { id: 'name', kind: 'string', label: 'Name', default: 'World' },
      { id: 'accent', kind: 'color', label: 'Accent', default: '#6c5ce7' },
      { id: 'size', kind: 'number', label: 'Size', default: 24, minimum: 12, maximum: 72 },
    ],
    tracks: [
      {
        id: 'trk_cap',
        kind: 'caption',
        clips: [
          {
            id: 'clp_cap',
            start: 0,
            duration: 0.5,
            text: { value: 'Hello {{name}} {{accent}}', fontSize: 24, color: '#FFFFFF' },
          },
        ],
      },
    ],
  });
}

function io(lines: { out: string[]; err: string[] }) {
  return { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line), cwd: root, env: {} };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli rank10 '));
  dir = join(root, 'film');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'project.json'), serializeProject(document()), 'utf8');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('rank 10 CLI render and batch variables', () => {
  it('renders with inline or file variables and applies declared defaults', async () => {
    const inline = { out: [], err: [] };
    const out1 = join(root, 'inline.mp4');
    expect(await run(['render', dir, '-o', out1, '--variables', '{"name":"Ada","accent":"#ff0000","size":32}', '--no-cache', '--json'], io(inline))).toBe(0);
    expect((await stat(out1)).size).toBeGreaterThan(1000);

    const varsFile = join(root, 'vars.json');
    await writeFile(varsFile, JSON.stringify({ name: 'Grace', size: 36 }), 'utf8');
    const fromFile = { out: [], err: [] };
    const out2 = join(root, 'file.mp4');
    expect(await run(['render', dir, '-o', out2, '--variables-file', varsFile, '--no-cache', '--json'], io(fromFile))).toBe(0);
    expect((await stat(out2)).size).toBeGreaterThan(1000);

    const defaults = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'default.mp4'), '--no-cache', '--json'], io(defaults))).toBe(0);
  }, 60_000);

  it('rejects bad variable values, undeclared keys and malformed flags', async () => {
    const badColor = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'bad.mp4'), '--variables', '{"accent":"red"}'], io(badColor))).toBe(1);
    expect(badColor.err.join('\n')).toMatch(/colour/);

    const strict = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'bad.mp4'), '--variables', '{"extra":1}', '--strict-variables'], io(strict))).toBe(1);
    expect(strict.err.join('\n')).toMatch(/not declared/);

    const malformed = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'bad.mp4'), '--variables', 'not json'], io(malformed))).toBe(2);

    const both = { out: [], err: [] };
    expect(
      await run(['render', dir, '-o', join(root, 'bad.mp4'), '--variables', '{}', '--variables-file', join(root, 'vars.json')], io(both)),
    ).toBe(2);
  });

  it('accepts --batch JSONL rows and strict validation in the batch command', async () => {
    const rows = join(root, 'rows.jsonl');
    await writeFile(
      rows,
      '{"name":"Ada","size":5}\n{"name":"Grace","accent":"red"}\n{"name":"Lin","extra":true}\n',
      'utf8',
    );
    const lines = { out: [], err: [] };
    expect(
      await run(['batch', dir, '--batch', rows, '--out', 'renders/{name}.mp4', '--strict-variables', '--json'], io(lines)),
    ).toBe(0);
    const manifest = JSON.parse(lines.out.at(-1)!) as { rows: Array<{ status: string; error: string | null }> };
    expect(manifest.rows.map((row) => row.status)).toEqual(['failed', 'failed', 'failed']);
    expect(manifest.rows[0]!.error).toMatch(/at least 12/);
    expect(manifest.rows[1]!.error).toMatch(/colour/);
    expect(manifest.rows[2]!.error).toMatch(/not declared/);
  });
});
