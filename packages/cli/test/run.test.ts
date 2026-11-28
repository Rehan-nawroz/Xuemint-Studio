import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opNames } from '@mintdit/core';
import { CLI_VERBS, run } from '../src/run.js';

type Lines = { out: string[]; err: string[] };

let root: string;
let dir: string;
let fixture: string;

function makeIo(lines: Lines, env: Record<string, string | undefined> = {}): Parameters<typeof run>[1] {
  return { out: (line) => lines.out.push(line), err: (line) => lines.err.push(line), cwd: root, env };
}

async function newProject(): Promise<number> {
  return run(['new', dir, '--size', '320x180', '--fps', '10'], makeIo({ out: [], err: [] }));
}

async function statusJson(): Promise<{ ok: boolean; project: { duration: number; revision: number; tracks: number; clips: number } }> {
  const lines: Lines = { out: [], err: [] };
  expect(await run(['status', dir, '--json'], makeIo(lines))).toBe(0);
  return JSON.parse(lines.out.at(-1)!) as { ok: boolean; project: { duration: number; revision: number; tracks: number; clips: number } };
}

async function placeFixture(at: string, duration: string): Promise<string> {
  const lines: Lines = { out: [], err: [] };
  expect(await run(['add', dir, '--asset', fixture, '--at', at, '--duration', duration, '--json'], makeIo(lines))).toBe(0);
  const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
    tracks: Array<{ clips: Array<{ id: string }> }>;
  };
  return document.tracks[0]!.clips[0]!.id;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mintdit cli '));
  dir = join(root, 'film');
  fixture = join(root, 'clip.mp4');
  await new Promise<void>((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x36:r=5:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture],
      (error) => (error ? reject(error) : resolve()),
    );
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('run', () => {
  it('creates a project and prints it as JSON', async () => {
    const lines: Lines = { out: [], err: [] };
    const code = await run(['new', dir, '--name', 'Demo', '--size', '320x180', '--fps', '10', '--json'], makeIo(lines));
    expect(code).toBe(0);
    expect(JSON.parse(lines.out[0]!)).toMatchObject({
      ok: true,
      project: { id: expect.stringMatching(/^prj_/), revision: 0, duration: 0 },
    });
    expect(lines.out).toHaveLength(1);
  });

  it('adds an asset, places it and reports the film length', async () => {
    await newProject();
    const clipId = await placeFixture('1', '2');
    const status = await statusJson();
    expect(status.project.duration).toBe(3);
    expect(status.project).toMatchObject({ tracks: 1, clips: 1 });
    expect(clipId).toMatch(/^clp_/);
  });

  it('prints a typed error and exits 1', async () => {
    await newProject();
    const lines: Lines = { out: [], err: [] };
    const code = await run(['rm', dir, '--clip', 'clp_none'], makeIo(lines));
    expect(code).toBe(1);
    expect(lines.err.join('\n')).toContain('ERROR CLIP_NOT_FOUND');
  });

  it('names only operations that the registry defines', () => {
    const known = new Set(opNames());
    for (const [verb, definition] of Object.entries(CLI_VERBS)) {
      for (const op of definition.ops) expect(known.has(op), `${verb} names ${op}`).toBe(true);
    }
  });

  it('reports usage on an unknown command with exit 2', async () => {
    expect(await run(['nope'], makeIo({ out: [], err: [] }))).toBe(2);
  });

  it('takes the author from MINTDIT_AUTHOR', async () => {
    await newProject();
    const lines: Lines = { out: [], err: [] };
    const code = await run(['text', dir, '--text', 'Hi'], makeIo(lines, { MINTDIT_AUTHOR: 'agent:claude' }));
    expect(code).toBe(0);
    const entries = (await readFile(join(dir, '.mintdit', 'history.jsonl'), 'utf8')).trim();
    expect(entries.split('\n')).toHaveLength(1);
    const entry = JSON.parse(entries) as { author: unknown; ops: Array<{ op: string }> };
    expect(entry.author).toEqual({ kind: 'agent', name: 'claude' });
    expect(entry.ops.map((op) => op.op)).toEqual(['track.add', 'clip.add']);
  });

  it('moves, trims, splits and undoes a clip', async () => {
    await newProject();
    const clipId = await placeFixture('0', '3');
    expect(await run(['mv', dir, '--clip', clipId, '--to', '1', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['trim', dir, '--clip', clipId, '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['split', dir, '--clip', clipId, '--at', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await statusJson()).project.clips).toBe(2);
    expect(await run(['undo', dir, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await statusJson()).project.clips).toBe(1);
  });

  it('lists the operations', async () => {
    const lines: Lines = { out: [], err: [] };
    expect(await run(['ops', '--json'], makeIo(lines))).toBe(0);
    const body = JSON.parse(lines.out[0]!) as { ok: boolean; ops: Array<{ name: string }> };
    expect(body.ok).toBe(true);
    expect(body.ops.map((op) => op.name)).toEqual(expect.arrayContaining(['clip.add', 'project.replace']));
  });
});
