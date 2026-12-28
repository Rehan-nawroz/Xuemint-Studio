import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectAt, DEFAULT_BACKGROUND } from '../src/create.js';
import { ProjectStore } from '../src/store/project-store.js';
import { parseProject } from '@xuemint/schema';

const stubProbe = async () => ({ kind: 'video' as const, duration: 2, width: 320, height: 180 });

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint create '));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('createProjectAt', () => {
  it('writes a revision 0 document with the CLI defaults and opens in the store', async () => {
    const dir = join(root, 'my-film');
    const project = await createProjectAt(dir);
    expect(project).toMatchObject({
      name: 'my-film',
      width: 1920,
      height: 1080,
      fps: 30,
      background: DEFAULT_BACKGROUND,
      tracks: [],
      assets: [],
      revision: 0,
    });
    expect(JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))).toMatchObject({ id: project.id, revision: 0 });
    const store = await ProjectStore.open(dir, { probe: stubProbe });
    try {
      expect(store.read().id).toBe(project.id);
    } finally {
      await store.close();
    }
  });

  it('defaults a new project to a black background and the empty store agrees', async () => {
    expect(DEFAULT_BACKGROUND).toBe('#000000');
    const dir = join(root, 'black-default');
    const project = await createProjectAt(dir);
    expect(project.background).toBe('#000000');
    const empty = await ProjectStore.open(join(root, 'empty-film'), { probe: stubProbe });
    try {
      expect(empty.read().background).toBe('#000000');
    } finally {
      await empty.close();
    }
  });

  it('takes the name, canvas, rate, background and optional starter tracks', async () => {
    const project = await createProjectAt(join(root, 'trip'), {
      name: '  Trip  ',
      width: 1080,
      height: 1920,
      fps: 60,
      background: '#101010',
      starterTracks: true,
    });
    expect(project).toMatchObject({
      name: 'Trip',
      width: 1080,
      height: 1920,
      fps: 60,
      background: '#101010',
    });
    expect(project.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(project.tracks.every((track) => track.clips.length === 0)).toBe(true);
    expect(parseProject(project).id).toBe(project.id);
  });

  it('starts a transparent project when asked and defaults the flag to false', async () => {
    const plain = await createProjectAt(join(root, 'plain'));
    expect(plain.transparentBackground).toBe(false);
    const clear = await createProjectAt(join(root, 'clear'), { transparentBackground: true });
    expect(clear.transparentBackground).toBe(true);
    expect(parseProject(clear).transparentBackground).toBe(true);
  });

  it('starts a proxy project when asked and defaults proxies to false', async () => {
    const plain = await createProjectAt(join(root, 'plain-proxies'));
    expect(plain.proxies).toBe(false);
    const proxied = await createProjectAt(join(root, 'proxy-project'), { proxies: true });
    expect(proxied.proxies).toBe(true);
    expect(parseProject(proxied).proxies).toBe(true);
  });

  it('starts a managed-colour project when asked and defaults to the neutral sRGB pipeline', async () => {
    const plain = await createProjectAt(join(root, 'plain-colour'));
    expect(plain.color).toMatchObject({ workingSpace: 'srgb', output: 'srgb', float: false });
    const managed = await createProjectAt(join(root, 'managed-colour'), { color: { workingSpace: 'acescg', output: 'hdr10', float: true, hdr: { maxCll: 2000 } } });
    expect(managed.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
    expect(managed.color.hdr).toMatchObject({ maxCll: 2000, maxFall: 400 });
    expect(parseProject(managed).color.output).toBe('hdr10');
  });

  it('refuses a directory that already holds a project.json', async () => {
    const dir = join(root, 'taken');
    await createProjectAt(dir);
    await expect(createProjectAt(dir)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('refuses an empty name and an out-of-range canvas', async () => {
    await expect(createProjectAt(join(root, 'blank'), { name: '   ' })).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(createProjectAt(join(root, 'zero'), { width: 0 })).rejects.toMatchObject({ code: 'INVALID_PROJECT' });
    const bad = join(root, 'not-a-project');
    await mkdir(bad, { recursive: true });
    await writeFile(join(bad, 'project.json'), '{"schemaVersion": 1}');
    await expect(createProjectAt(bad)).rejects.toMatchObject({ code: 'INVALID_ARGS' });
    await expect(stat(join(root, 'blank', 'project.json'))).rejects.toThrow();
  });
});
