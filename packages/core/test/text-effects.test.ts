import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
    schemaVersion: 3,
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

function run(args: Record<string, unknown>, doc = captionDoc()): Project {
  return applyBatch(doc, { author: A, ops: [{ op: 'clip.setText', args: { clipId: 'clp_t', ...args } }] }).project;
}

function textOf(doc: Project): NonNullable<Project['tracks'][number]['clips'][number]['text']> {
  return doc.tracks[0]!.clips[0]!.text!;
}

/* Minimal sfnt with one Windows UTF-16BE `name` table record (nameID 1, English). */
function ttf(family: string): Buffer {
  const bytes = Buffer.alloc(family.length * 2);
  for (let i = 0; i < family.length; i++) bytes.writeUInt16BE(family.charCodeAt(i), i * 2);
  const nameHeader = Buffer.alloc(6);
  nameHeader.writeUInt16BE(0, 0);
  nameHeader.writeUInt16BE(1, 2);
  nameHeader.writeUInt16BE(18, 4);
  const record = Buffer.alloc(12);
  record.writeUInt16BE(3, 0);
  record.writeUInt16BE(1, 2);
  record.writeUInt16BE(0x0409, 4);
  record.writeUInt16BE(1, 6);
  record.writeUInt16BE(bytes.length, 8);
  record.writeUInt16BE(0, 10);
  const nameTable = Buffer.concat([nameHeader, record, bytes]);
  const directory = Buffer.alloc(12 + 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(1, 4);
  directory.write('name', 12, 'ascii');
  directory.writeUInt32BE(0, 16);
  directory.writeUInt32BE(28, 20);
  directory.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([directory, nameTable]);
}

const parents: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-a6-'));
  parents.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of parents.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('clip.add text options', () => {
  it('stores runs, gradient fill and reveal timing', () => {
    const doc = captionDoc();
    const out = applyBatch(doc, {
      author: A,
      ops: [
        {
          op: 'clip.add',
          args: {
            trackId: 'trk_c1',
            start: 0,
            duration: 2,
            text: {
              value: 'Hello world',
              runs: [{ start: 6, end: 11, bold: true, color: '#FFD166', fontSize: 64 }],
              fill: 'gradient',
              fillColor2: '#FF7A6B',
              fillAngle: 90,
              reveal: 'words',
              revealInterval: 0.2,
            },
          },
        },
      ],
    });
    expect(out.project.tracks[0]!.clips[0]!.text).toMatchObject({
      value: 'Hello world',
      runs: [{ start: 6, end: 11, bold: true, color: '#FFD166', fontSize: 64 }],
      fill: 'gradient',
      fillColor2: '#FF7A6B',
      fillAngle: 90,
      reveal: 'words',
      revealInterval: 0.2,
    });
  });

  it('refuses runs past the end of the text', () => {
    const doc = captionDoc();
    expect(() =>
      applyBatch(doc, {
        author: A,
        ops: [
          {
            op: 'clip.add',
            args: { trackId: 'trk_c1', start: 0, duration: 2, text: { value: 'Hi', runs: [{ start: 0, end: 5, bold: true }] } },
          },
        ],
      }),
    ).toThrow(/past the 2 characters/);
  });
});

describe('clip.setText runs', () => {
  it('sets runs and new style fields and clears them on resetStyle', () => {
    let doc = withClip();
    doc = run({ value: 'Hello world', runs: [{ start: 0, end: 5, italic: true }], fill: 'gradient', reveal: 'letters', revealInterval: 0.05 }, doc);
    expect(textOf(doc)).toMatchObject({
      runs: [{ start: 0, end: 5, italic: true }],
      fill: 'gradient',
      reveal: 'letters',
      revealInterval: 0.05,
    });
    const reset = run({ value: 'Fresh', resetStyle: true }, doc);
    expect(textOf(reset).runs).toEqual([]);
    expect(textOf(reset)).not.toHaveProperty('fill');
    expect(textOf(reset)).not.toHaveProperty('reveal');
  });

  it('remaps runs when the value changes without new runs', () => {
    let doc = withClip();
    doc = run({ value: 'Hello world', runs: [{ start: 6, end: 11, bold: true }] }, doc);
    const edited = run({ value: 'Say hello world' }, doc);
    expect(textOf(edited)).toMatchObject({ value: 'Say hello world', runs: [{ start: 10, end: 15, bold: true }] });
  });

  it('refuses overlapping or out-of-range runs', () => {
    const doc = withClip();
    expect(() => run({ value: 'Hello', runs: [{ start: 0, end: 8 }] }, doc)).toThrow(/past the 5 characters/);
    expect(() => run({ value: 'Hello', runs: [{ start: 0, end: 3 }, { start: 2, end: 4 }] }, doc)).toThrow(/overlaps/);
  });
});

describe('font.remove', () => {
  it('drops a bundled font and refuses an unknown id', () => {
    const doc: Project = {
      ...captionDoc(),
      fonts: [{ id: 'fnt_1', family: 'Zmpct', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64), axes: [] }],
    };
    const removed = applyBatch(doc, { author: A, ops: [{ op: 'font.remove', args: { fontId: 'fnt_1' } }] }).project;
    expect(removed.fonts).toEqual([]);
    expect(() => applyBatch(doc, { author: A, ops: [{ op: 'font.remove', args: { fontId: 'fnt_x' } }] })).toThrow(/not bundled/);
  });
});

describe('ProjectStore.importFont', () => {
  it('copies the font, records its parsed family and dedupes by sha256', async () => {
    const dir = await scratch();
    const source = join(dir, 'Zmpct-Regular.ttf');
    await writeFile(source, ttf('Zmpct'));
    const projectDir = join(dir, 'film');
    const store = await ProjectStore.open(projectDir, { probe: stubProbe });
    const font = await store.importFont(source, A);
    expect(font).toMatchObject({ family: 'Zmpct', path: `fonts/${font.id}.ttf` });
    expect(font.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(join(projectDir, font.path))).toEqual(await readFile(source));
    const again = await store.importFont(source, A);
    expect(again.id).toBe(font.id);
    expect(store.read().fonts).toHaveLength(1);
    expect(store.read().revision).toBe(1);
    const history = store.history();
    expect(history.at(-1)!.ops[0]).toMatchObject({ op: 'font.import', args: { fontId: font.id, family: 'Zmpct' } });
    await store.undo();
    expect(store.read().fonts).toEqual([]);
    await store.close();
  });

  it('refuses non-font files and unreadable buffers', async () => {
    const dir = await scratch();
    const projectDir = join(dir, 'film');
    const store = await ProjectStore.open(projectDir, { probe: stubProbe });
    const textFile = join(dir, 'notes.txt');
    await writeFile(textFile, 'hello');
    await expect(store.importFont(textFile)).rejects.toThrow(/not a \.ttf or \.otf/);
    const junk = join(dir, 'junk.ttf');
    await writeFile(junk, 'not a font');
    await expect(store.importFont(junk)).rejects.toThrow(/no readable font family/);
    expect(store.read().fonts).toEqual([]);
    await store.close();
  });
});

describe('mergeProjects with text effects and fonts', () => {
  it('merges runs, fill, reveal and the font list field by field', () => {
    const base = withClip();
    const ours: Project = {
      ...base,
      fonts: [{ id: 'fnt_1', family: 'Zmpct', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64), axes: [] }],
      tracks: [
        {
          ...base.tracks[0]!,
          clips: [
            {
              ...base.tracks[0]!.clips[0]!,
              text: { value: 'Hello world', runs: [{ start: 0, end: 5, bold: true }], reveal: 'words' },
            },
          ],
        },
      ],
    };
    const theirs: Project = {
      ...base,
      fonts: [
        { id: 'fnt_1', family: 'Zmpct', path: 'fonts/fnt_1.ttf', sha256: 'a'.repeat(64), axes: [] },
        { id: 'fnt_2', family: 'Second', path: 'fonts/fnt_2.otf', sha256: 'b'.repeat(64), axes: [] },
      ],
      tracks: [
        {
          ...base.tracks[0]!,
          clips: [{ ...base.tracks[0]!.clips[0]!, text: { value: 'Hello world', runs: [], fill: 'gradient', fillColor2: '#FF0000' } }],
        },
      ],
    };
    const { project, conflicts } = mergeProjects(base, ours, theirs);
    expect(conflicts).toEqual([]);
    expect(project.fonts.map((font) => font.id)).toEqual(['fnt_1', 'fnt_2']);
    expect(project.tracks[0]!.clips[0]!.text).toMatchObject({
      runs: [{ start: 0, end: 5, bold: true }],
      fill: 'gradient',
      fillColor2: '#FF0000',
      reveal: 'words',
    });
  });
});
