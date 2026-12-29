import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

function uleb(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function sleb(value: number): number[] {
  const out: number[] = [];
  let v = value;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) more = false;
    else byte |= 0x80;
    out.push(byte);
  }
  return out;
}

function section(id: number, bytes: number[]): number[] {
  return [id, ...uleb(bytes.length), ...bytes];
}

function vec(items: number[][]): number[] {
  return [...uleb(items.length), ...items.flat()];
}

function name(text: string): number[] {
  const bytes = [...new TextEncoder().encode(text)];
  return [...uleb(bytes.length), ...bytes];
}

const I32 = 0x7f;
const F64 = 0x7c;

function buildWasm(manifest: Record<string, unknown>): Uint8Array {
  const manifestBytes = [...new TextEncoder().encode(JSON.stringify(manifest))];
  const offset = 1024;
  const allocPtr = 4096;
  const types = [
    [0x60, 0x00, 0x01, I32],
    [0x60, 0x01, I32, 0x01, I32],
    [0x60, 0x07, I32, I32, I32, I32, I32, F64, F64, 0x01, I32],
  ];
  const funcTypes = [0, 0, 0, 1, 2];
  const bodies = [
    [0x41, ...sleb(1), 0x0b],
    [0x41, ...sleb(offset), 0x0b],
    [0x41, ...sleb(manifestBytes.length), 0x0b],
    [0x41, ...sleb(allocPtr), 0x0b],
    [0x41, 0x00, 0x0b],
  ];
  const exportsList = [
    [...name('memory'), 2, ...uleb(0)],
    [...name('ec_api_version'), 0, ...uleb(0)],
    [...name('ec_manifest_ptr'), 0, ...uleb(1)],
    [...name('ec_manifest_len'), 0, ...uleb(2)],
    [...name('ec_alloc'), 0, ...uleb(3)],
    [...name('ec_render'), 0, ...uleb(4)],
  ];
  const code = vec(
    bodies.map((body) => {
      const content = [0x00, ...body];
      return [...uleb(content.length), ...content];
    }),
  );
  const data = vec([[0x00, 0x41, ...sleb(offset), 0x0b, ...uleb(manifestBytes.length), ...manifestBytes]]);
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec(types)),
    ...section(3, vec(funcTypes.map((index) => uleb(index)))),
    ...section(5, vec([[0x00, ...uleb(1)]])),
    ...section(7, vec(exportsList)),
    ...section(10, code),
    ...section(11, data),
  ]);
}

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint rank9 cli '));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function io(lines: { out: string[]; err: string[] }) {
  return { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line), cwd: root, env: {} };
}

describe('rank 9 CLI plugin wasm sandbox', () => {
  it('describes a module through the worker sandbox', async () => {
    const file = join(root, 'effect.wasm');
    await writeFile(
      file,
      buildWasm({
        api: 1,
        id: 'test.cli.sandbox',
        name: 'CLI Sandbox',
        category: 'Stylize',
        params: [{ id: 'factor', name: 'Factor', type: 'slider', default: 0.5 }],
      }),
    );
    const lines = { out: [], err: [] };
    expect(await run(['plugin', 'wasm', file, '--sandbox', '--json'], io(lines))).toBe(0);
    expect(JSON.parse(lines.out.at(-1)!)).toMatchObject({
      ok: true,
      apiVersion: 1,
      manifest: { id: 'test.cli.sandbox', name: 'CLI Sandbox' },
    });

    const plain = { out: [], err: [] };
    expect(await run(['plugin', 'wasm', file, '--json'], io(plain))).toBe(0);
    expect(JSON.parse(plain.out.at(-1)!)).toMatchObject({ ok: true, manifest: { id: 'test.cli.sandbox' } });
  });

  it('reports invalid modules in the sandbox', async () => {
    const file = join(root, 'bad.wasm');
    await writeFile(file, new Uint8Array([1, 2, 3, 4]));
    const lines = { out: [], err: [] };
    expect(await run(['plugin', 'wasm', file, '--sandbox'], io(lines))).toBe(1);
    expect(lines.err.join('\n')).toMatch(/WebAssembly/i);
  });
});
