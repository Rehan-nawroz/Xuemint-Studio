import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseProject } from '@mintdit/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore, type AssetProbe } from '../src/index.js';

const A = { kind: 'agent', name: 'claude' } as const;

/* Real probing lives in the render package; the store only needs the shape. */
const stubProbe = async (_file: string): Promise<AssetProbe> => ({
  kind: 'video',
  duration: 4,
  width: 320,
  height: 180,
  fps: 29.97,
  hasAudio: false,
});

let fixtures: string;
let parents: string[] = [];

async function filmDir(name = 'film'): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'mintdit-store-'));
  parents.push(parent);
  return join(parent, name);
}

async function readDoc(dir: string) {
  return parseProject(JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')));
}

async function readHistory(dir: string) {
  const text = await readFile(join(dir, '.mintdit', 'history.jsonl'), 'utf8').catch(() => '');
  return text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
}

beforeEach(async () => {
  fixtures = await mkdtemp(join(tmpdir(), 'mintdit-fixtures-'));
  await writeFile(join(fixtures, 'my clip 1.mp4'), 'not really a video');
});

afterEach(async () => {
  for (const parent of parents.splice(0)) await rm(parent, { recursive: true, force: true });
  await rm(fixtures, { recursive: true, force: true });
});

it('creates a project folder and persists a batch', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  const onDisk = await readDoc(tmp);
  expect(onDisk.revision).toBe(1);
  expect(onDisk.tracks).toHaveLength(1);
  expect(onDisk.name).toBe('film');
  await store.close();
});

it('undo returns the document to its state before the batch', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  const undone = await store.undo();
  expect(undone.project.tracks).toHaveLength(0);
  expect(undone.project.revision).toBe(2);
  expect(undone.entry.author).toEqual({ kind: 'user', name: 'undo' });
  expect((await readDoc(tmp)).tracks).toHaveLength(0);
  await store.close();
});

it('undo walks back one batch at a time', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'audio' } }] });
  expect((await store.undo()).project.tracks).toHaveLength(1);
  expect((await store.undo()).project.tracks).toHaveLength(0);
  await expect(store.undo()).rejects.toMatchObject({ code: 'NOTHING_TO_UNDO' });
  await store.close();
});

it('redo puts the undone batch back', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await store.undo();
  const redone = await store.redo();
  expect(redone.project.tracks).toHaveLength(1);
  expect(redone.project.revision).toBe(3);
  expect(redone.entry.author).toEqual({ kind: 'user', name: 'redo' });
  await expect(store.redo()).rejects.toMatchObject({ code: 'NOTHING_TO_REDO' });
  await store.close();
});

it('forgets the redo stack once a new batch lands', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await store.undo();
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'caption' } }] });
  await expect(store.redo()).rejects.toMatchObject({ code: 'NOTHING_TO_REDO' });
  await store.close();
});

it('refuses a second writer', async () => {
  const tmp = await filmDir();
  const a = await ProjectStore.open(tmp, { probe: stubProbe });
  await expect(ProjectStore.open(tmp, { probe: stubProbe })).rejects.toMatchObject({ code: 'PROJECT_LOCKED' });
  await a.close();
});

it('replaces a dead process lock', async () => {
  const tmp = await filmDir();
  await mkdir(join(tmp, '.mintdit'), { recursive: true });
  await writeFile(join(tmp, '.mintdit', 'lock'), JSON.stringify({ pid: 999999, at: 'x' }));
  await expect(ProjectStore.open(tmp, { probe: stubProbe })).resolves.toBeDefined();
});

it('imports an asset under its id and keeps the extension', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  const asset = await store.importAsset(join(fixtures, 'my clip 1.mp4'));
  expect(asset.path).toMatch(/^assets\/ast_[0-9a-z]{8}\.mp4$/);
  expect(asset.kind).toBe('video');
  expect(asset.fps).toBe(29.97);
  expect(asset.hasAudio).toBe(false);
  expect(await readdir(join(tmp, 'assets'))).toEqual([basename(asset.path)]);
  const onDisk = await readDoc(tmp);
  expect(onDisk.assets).toEqual([asset]);
  expect(onDisk.revision).toBe(1);
  await store.close();
});

it('records provenance and returns the same asset for an identical file', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  const first = await store.importAsset(join(fixtures, 'my clip 1.mp4'), undefined, { origin: 'library', license: 'CC0-1.0', credit: 'Seed pack' });
  expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(first.origin).toBe('library');
  expect(first.license).toBe('CC0-1.0');
  const again = await store.importAsset(join(fixtures, 'my clip 1.mp4'));
  expect(again.id).toBe(first.id);
  expect((await readDoc(tmp)).revision).toBe(1);
  expect(await readdir(join(tmp, 'assets'))).toEqual([basename(first.path)]);
  await store.close();
});
it('writes nothing when the batch is rejected', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  const before = await readFile(join(tmp, 'project.json'), 'utf8');
  await expect(
    store.apply({ author: A, ops: [{ op: 'clip.remove', args: { clipId: 'clp_none' } }] }),
  ).rejects.toMatchObject({ code: 'CLIP_NOT_FOUND' });
  expect(await readFile(join(tmp, 'project.json'), 'utf8')).toBe(before);
  await store.close();
});

it('refuses a batch built on an older revision', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await expect(
    store.apply({ author: A, baseRevision: 0, ops: [{ op: 'track.add', args: { kind: 'audio' } }] }),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect((await readDoc(tmp)).tracks).toHaveLength(1);
  await store.close();
});

it('reports nothing to undo on a fresh project', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  const before = await readFile(join(tmp, 'project.json'), 'utf8');
  await expect(store.undo()).rejects.toMatchObject({ code: 'NOTHING_TO_UNDO' });
  expect(await readFile(join(tmp, 'project.json'), 'utf8')).toBe(before);
  await store.close();
});

it('leaves no temporary files behind', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await store.close();
  expect((await readdir(tmp)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
});

it('releases the lock on close', async () => {
  const tmp = await filmDir();
  const first = await ProjectStore.open(tmp, { probe: stubProbe });
  await first.close();
  const second = await ProjectStore.open(tmp, { probe: stubProbe });
  expect(second.read().revision).toBe(0);
  await second.close();
});

it('lets a fresh process undo the last change', async () => {
  const tmp = await filmDir();
  const writer = await ProjectStore.open(tmp, { probe: stubProbe });
  await writer.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await writer.close();

  const reader = await ProjectStore.open(tmp, { probe: stubProbe });
  const undone = await reader.undo();
  expect(undone.project.tracks).toHaveLength(0);
  expect(undone.project.revision).toBe(2);
  await reader.close();
});

it('logs one entry per write with the author who made it', async () => {
  const tmp = await filmDir();
  const store = await ProjectStore.open(tmp, { probe: stubProbe });
  await store.apply({ author: A, ops: [{ op: 'track.add', args: { kind: 'video' } }] });
  await store.undo();
  const log = await readHistory(tmp);
  expect(log).toHaveLength(2);
  expect(log[0]).toMatchObject({ author: A, revisionBefore: 0, revisionAfter: 1, seq: 1 });
  expect(log[1]).toMatchObject({ author: { kind: 'user', name: 'undo' }, revisionAfter: 2 });
  expect(store.history()).toHaveLength(2);
  await store.close();
});