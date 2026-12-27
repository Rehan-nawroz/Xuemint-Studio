import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProject, type Project } from '@xuemint/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore, applyBatch, mergeProjects, type AssetProbe, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };
const stubProbe = async (_file: string): Promise<AssetProbe> => ({
  kind: 'video',
  duration: 4,
  width: 320,
  height: 180,
  fps: 30,
  hasAudio: false,
});

function captionDoc(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
    tracks: [{ id: 'trk_c1', kind: 'caption', clips: [] }],
  });
}

function withClip(): Project {
  const doc = captionDoc();
  return { ...doc, tracks: [{ ...doc.tracks[0]!, clips: [{ id: 'clp_t', start: 0, duration: 3, text: { value: 'Hello world', runs: [] } }] }] };
}

function run(args: Record<string, unknown>, doc = withClip()): Project {
  return applyBatch(doc, { author: A, ops: [{ op: 'clip.setText', args: { clipId: 'clp_t', ...args } }] }).project;
}

/* Minimal sfnt: a `name` table with the family and an optional `fvar` table with one wght axis. */
function fontFile(family: string, variable: boolean): Buffer {
  const tables: { tag: string; data: Buffer }[] = [];
  const nameStrings: { id: number; text: string }[] = [
    { id: 1, text: family },
    { id: 2, text: 'Regular' },
    { id: 4, text: `${family} Regular` },
    { id: 6, text: `${family}-Regular` },
  ];
  if (variable) nameStrings.push({ id: 256, text: 'Weight' });
  const encoded = nameStrings.map((entry) => {
    const bytes = Buffer.alloc(entry.text.length * 2);
    for (let i = 0; i < entry.text.length; i += 1) bytes.writeUInt16BE(entry.text.charCodeAt(i), i * 2);
    return { id: entry.id, bytes };
  });
  const nameHeader = Buffer.alloc(6 + encoded.length * 12);
  nameHeader.writeUInt16BE(0, 0);
  nameHeader.writeUInt16BE(encoded.length, 2);
  nameHeader.writeUInt16BE(6 + encoded.length * 12, 4);
  let offset = 0;
  encoded.forEach((entry, index) => {
    const at = 6 + index * 12;
    nameHeader.writeUInt16BE(3, at);
    nameHeader.writeUInt16BE(1, at + 2);
    nameHeader.writeUInt16BE(0x0409, at + 4);
    nameHeader.writeUInt16BE(entry.id, at + 6);
    nameHeader.writeUInt16BE(entry.bytes.length, at + 8);
    nameHeader.writeUInt16BE(offset, at + 10);
    offset += entry.bytes.length;
  });
  tables.push({ tag: 'name', data: Buffer.concat([nameHeader, ...encoded.map((entry) => entry.bytes)]) });
  if (variable) {
    const fvar = Buffer.alloc(16 + 20);
    fvar.writeUInt16BE(1, 0);
    fvar.writeUInt16BE(0, 2);
    fvar.writeUInt16BE(16, 4);
    fvar.writeUInt16BE(2, 6);
    fvar.writeUInt16BE(1, 8);
    fvar.writeUInt16BE(20, 10);
    fvar.writeUInt16BE(0, 12);
    fvar.writeUInt16BE(8, 14);
    fvar.write('wght', 16, 'ascii');
    fvar.writeInt32BE(100 * 65536, 20);
    fvar.writeInt32BE(400 * 65536, 24);
    fvar.writeInt32BE(900 * 65536, 28);
    fvar.writeUInt16BE(0, 32);
    fvar.writeUInt16BE(256, 34);
    tables.push({ tag: 'fvar', data: fvar });
  }
  tables.sort((a, b) => a.tag.localeCompare(b.tag));
  const count = tables.length;
  const directory = Buffer.alloc(12 + count * 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(count, 4);
  let dataOffset = 12 + count * 16;
  const chunks: Buffer[] = [];
  tables.forEach((table, index) => {
    const at = 12 + index * 16;
    directory.write(table.tag, at, 'ascii');
    directory.writeUInt32BE(0, at + 4);
    directory.writeUInt32BE(dataOffset, at + 8);
    directory.writeUInt32BE(table.data.length, at + 12);
    chunks.push(table.data);
    dataOffset += table.data.length;
  });
  return Buffer.concat([directory, ...chunks]);
}

const parents: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-a32-'));
  parents.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of parents.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('ProjectStore.importFont variable axes (A32)', () => {
  it('records the fvar axes of a variable font and leaves a static font with none', async () => {
    const dir = await scratch();
    const variableSource = join(dir, 'TestVar.ttf');
    await writeFile(variableSource, fontFile('TestVar', true));
    const staticSource = join(dir, 'Plain.ttf');
    await writeFile(staticSource, fontFile('Plain', false));
    const store = await ProjectStore.open(join(dir, 'film'), { probe: stubProbe });
    const variable = await store.importFont(variableSource, A);
    expect(variable.family).toBe('TestVar');
    expect(variable.axes).toEqual([{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }]);
    const again = await store.importFont(variableSource, A);
    expect(again.axes).toEqual(variable.axes);
    const plain = await store.importFont(staticSource, A);
    expect(plain.axes).toEqual([]);
    expect(store.read().fonts.map((font) => font.axes.length)).toEqual([1, 0]);
    await store.close();
  });
});

describe('clip.add and clip.setText with variable-font axis values (A32)', () => {
  it('stores axis values on a new text clip and refuses malformed lists', () => {
    const doc = captionDoc();
    const added = applyBatch(doc, {
      author: A,
      ops: [
        {
          op: 'clip.add',
          args: {
            trackId: 'trk_c1',
            start: 0,
            duration: 2,
            text: { value: 'Variable', fontFamily: 'TestVar', fontVariations: [{ axis: 'wght', value: 700 }] },
          },
        },
      ],
    }).project;
    expect(added.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);
    expect(() =>
      applyBatch(doc, {
        author: A,
        ops: [
          {
            op: 'clip.add',
            args: {
              trackId: 'trk_c1',
              start: 0,
              duration: 2,
              text: { value: 'Bad', fontVariations: [{ axis: 'wght', value: 700 }, { axis: 'WGHT', value: 400 }] },
            },
          },
        ],
      }),
    ).toThrow(/axis WGHT is set twice/);
    expect(() =>
      applyBatch(doc, {
        author: A,
        ops: [
          {
            op: 'clip.add',
            args: {
              trackId: 'trk_c1',
              start: 0,
              duration: 2,
              text: { value: 'Bad', fontVariations: Array.from({ length: 9 }, (_, i) => ({ axis: `ax${i}0`, value: i })) },
            },
          },
        ],
      }),
    ).toThrow(/at most 8 variable-font axes/);
  });

  it('sets, keeps and clears axis values through clip.setText and resets them with resetStyle', () => {
    const set = run({ value: 'Hello world', fontVariations: [{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 80 }] });
    expect(set.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 80 }]);
    const kept = run({ value: 'Hello world' }, set);
    expect(kept.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }, { axis: 'wdth', value: 80 }]);
    const cleared = run({ value: 'Hello world', fontVariations: [] }, set);
    expect(cleared.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([]);
    const reset = run({ value: 'Hello world', resetStyle: true }, set);
    expect(reset.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([]);
    expect(() => run({ value: 'Hello world', fontVariations: [{ axis: 'weight', value: 700 }] })).toThrow(/four letters or digits/);
  });
});

describe('mergeProjects with variable-font axis values (A32)', () => {
  it('merges track axis values and clip overrides field by field', () => {
    const plain = withClip();
    const base = parseProject({ ...plain, tracks: [{ ...plain.tracks[0]!, caption: {} }] });
    const withTrack = (fontVariations: { axis: string; value: number }[]): Project => ({
      ...base,
      tracks: [
        {
          ...base.tracks[0]!,
          caption: { ...base.tracks[0]!.caption!, fontVariations },
        },
      ],
    });
    const ours = withTrack([{ axis: 'wght', value: 700 }]);
    const theirs = withTrack([{ axis: 'wght', value: 300 }]);
    const conflict = mergeProjects(base, ours, theirs);
    expect(conflict.conflicts.some((entry) => entry.path.endsWith('/fontVariations'))).toBe(true);
    expect(conflict.project.tracks[0]!.caption!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);

    const same = mergeProjects(base, ours, withTrack([{ axis: 'wght', value: 700 }]));
    expect(same.conflicts).toEqual([]);
    expect(same.project.tracks[0]!.caption!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);

    const clipBase = withClip();
    const clipOurs: Project = {
      ...clipBase,
      tracks: [{ ...clipBase.tracks[0]!, clips: [{ ...clipBase.tracks[0]!.clips[0]!, text: { value: 'Hello world', runs: [], fontVariations: [{ axis: 'wght', value: 700 }] } }] }],
    };
    const clipTheirs: Project = {
      ...clipBase,
      tracks: [{ ...clipBase.tracks[0]!, clips: [{ ...clipBase.tracks[0]!.clips[0]!, text: { value: 'Hello world', runs: [], fontVariations: [{ axis: 'wght', value: 700 }] } }] }],
    };
    const merged = mergeProjects(clipBase, clipOurs, clipTheirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[0]!.clips[0]!.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);
    const untouched = mergeProjects(clipBase, clipBase, clipBase);
    expect(untouched.project.tracks[0]!.clips[0]!.text!.fontVariations).toBeUndefined();
  });
});
