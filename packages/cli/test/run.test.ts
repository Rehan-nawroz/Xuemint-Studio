import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opNames } from '@xuemint/core';
import { PluginHost } from '@xuemint/plugins';
import { probeMedia, resolveFfmpeg } from '@xuemint/render';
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

/* Minimal sfnt with Windows UTF-16BE `name` records (family nameID 1, optional subfamily nameID 2). */
function ttf(family: string, subfamily?: string): Buffer {
  const names = [
    { id: 1, text: family },
    ...(subfamily === undefined ? [] : [{ id: 2, text: subfamily }]),
  ];
  const encoded = names.map((entry) => {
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
  const nameTable = Buffer.concat([nameHeader, ...encoded.map((entry) => entry.bytes)]);
  const directory = Buffer.alloc(12 + 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(1, 4);
  directory.write('name', 12, 'ascii');
  directory.writeUInt32BE(0, 16);
  directory.writeUInt32BE(28, 20);
  directory.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([directory, nameTable]);
}

/* Minimal sfnt with a Windows UTF-16BE `name` table and an `fvar` table declaring wght 100..900. */
function variableTtf(family: string): Buffer {
  const strings: Array<{ id: number; text: string }> = [
    { id: 1, text: family },
    { id: 2, text: 'Regular' },
    { id: 4, text: `${family} Regular` },
    { id: 6, text: `${family}-Regular` },
    { id: 256, text: 'Weight' },
  ];
  const encoded = strings.map((entry) => {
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
  const nameTable = Buffer.concat([nameHeader, ...encoded.map((entry) => entry.bytes)]);
  const fvar = Buffer.alloc(36);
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
  const tables = [
    { tag: 'fvar', data: fvar },
    { tag: 'name', data: nameTable },
  ];
  const directory = Buffer.alloc(12 + tables.length * 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(tables.length, 4);
  let dataOffset = 12 + tables.length * 16;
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

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint cli '));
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

  it('takes the author from XUEMINT_AUTHOR', async () => {
    await newProject();
    const lines: Lines = { out: [], err: [] };
    const code = await run(['text', dir, '--text', 'Hi'], makeIo(lines, { XUEMINT_AUTHOR: 'agent:claude' }));
    expect(code).toBe(0);
    const entries = (await readFile(join(dir, '.xuemint', 'history.jsonl'), 'utf8')).trim();
    expect(entries.split('\n')).toHaveLength(1);
    const entry = JSON.parse(entries) as { author: unknown; ops: Array<{ op: string }> };
    expect(entry.author).toEqual({ kind: 'agent', name: 'claude' });
    expect(entry.ops.map((op) => op.op)).toEqual(['track.add', 'clip.add']);
  });

  it('rewrites the words of an existing text clip with text --clip', async () => {
    await newProject();
    expect(await run(['text', dir, '--text', 'First'], makeIo({ out: [], err: [] }))).toBe(0);
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; text: { value: string } | null }> }>;
    };
    const clipId = before.tracks.flatMap((track) => track.clips).find((clip) => clip.text !== null)!.id;
    const lines: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clipId, '--text', 'Second'], makeIo(lines))).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof before;
    expect(after.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId)!.text!.value).toBe('Second');
  });

  it('styles captions with runs, gradient fill, reveal, animation, karaoke highlight and curve when creating and editing text', async () => {
    await newProject();
    const runs = JSON.stringify([{ start: 0, end: 5, bold: true }]);
    expect(
      await run(
        [
          'text',
          dir,
          '--text',
          'Hello world',
          '--runs',
          runs,
          '--fill',
          'gradient',
          '--fill-color2',
          '#00FF00',
          '--fill-angle',
          '90',
          '--reveal',
          'words',
          '--reveal-interval',
          '0.2',
          '--animation',
          'karaoke',
          '--highlight-color',
          '#FF0000',
          '--curve',
          '12',
          '--json',
        ],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; text: Record<string, unknown> | null }> }> };
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clip = before.tracks.flatMap((track) => track.clips).find((candidate) => candidate.text !== null)!;
    expect(clip.text).toMatchObject({
      value: 'Hello world',
      runs: [{ start: 0, end: 5, bold: true }],
      fill: 'gradient',
      fillColor2: '#00FF00',
      fillAngle: 90,
      reveal: 'words',
      revealInterval: 0.2,
      animation: 'karaoke',
      curve: 12,
    });
    expect(String(clip.text!.highlightColor).toUpperCase()).toBe('#FF0000');

    const file = join(dir, 'runs.json');
    await writeFile(file, JSON.stringify([{ start: 6, end: 11, italic: true, color: '#FF0000' }]), 'utf8');
    expect(
      await run(
        [
          'text',
          dir,
          '--clip',
          clip.id,
          '--text',
          'Hello world',
          '--runs-file',
          file,
          '--fill',
          'solid',
          '--reveal',
          'none',
          '--animation',
          'typewriter',
          '--curve',
          '-24',
          '--json',
        ],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(after.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.id)!.text).toMatchObject({
      runs: [{ start: 6, end: 11, italic: true, color: '#FF0000' }],
      fill: 'solid',
      reveal: 'none',
      animation: 'typewriter',
      curve: -24,
    });

    const badAnimation: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'Hello world', '--animation', 'moonwalk'], makeIo(badAnimation))).toBe(1);
    expect(badAnimation.err.join('\n')).toMatch(/animation|INVALID/i);
    const badCurve: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'Hello world', '--curve', '999'], makeIo(badCurve))).toBe(1);
  });

  it('styles captions with A19 text effects on create and edit, and clamps numbers', async () => {
    await newProject();
    expect(
      await run(
        [
          'text',
          dir,
          '--text',
          'NEON',
          '--glow',
          '8',
          '--glow-color',
          '#FF2D95',
          '--glow-strength',
          '0.9',
          '--outline2',
          '3',
          '--outline2-color',
          '#00FFFF',
          '--frame',
          'dashed',
          '--frame-color',
          '#FFFFFF',
          '--frame-width',
          '4',
          '--frame-padding',
          '16',
          '--extrude',
          '6',
          '--extrude-angle',
          '30',
          '--extrude-color',
          '#112233',
          '--rgb-split',
          '5',
          '--rgb-angle',
          '10',
          '--texture',
          'grunge',
          '--texture-strength',
          '0.6',
          '--motion-blur',
          '12',
          '--motion-blur-angle',
          '15',
          '--shadow-layers',
          '3',
          '--shadow-blur',
          '2',
          '--text-blend',
          'screen',
          '--easing',
          'back',
          '--exit',
          'glitch',
          '--exit-duration',
          '0.4',
          '--animation',
          'blinds',
          '--json',
        ],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; text: Record<string, unknown> | null }> }> };
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clip = doc.tracks.flatMap((track) => track.clips).find((candidate) => candidate.text !== null)!;
    const text = clip.text!;
    expect(text).toMatchObject({
      value: 'NEON',
      animation: 'blinds',
      glow: 8,
      glowStrength: 0.9,
      outline2Width: 3,
      frame: 'dashed',
      frameWidth: 4,
      framePadding: 16,
      extrude: 6,
      extrudeAngle: 30,
      rgbSplit: 5,
      rgbAngle: 10,
      texture: 'grunge',
      textureStrength: 0.6,
      motionBlur: 12,
      motionBlurAngle: 15,
      shadowLayers: 3,
      shadowBlur: 2,
      textBlend: 'screen',
      easing: 'back',
      exitAnimation: 'glitch',
      exitDuration: 0.4,
    });
    expect(String(text.glowColor).toUpperCase()).toBe('#FF2D95');
    expect(String(text.outline2Color).toUpperCase()).toBe('#00FFFF');
    expect(String(text.extrudeColor).toUpperCase()).toBe('#112233');

    const edit: Lines = { out: [], err: [] };
    expect(
      await run(
        [
          'text',
          dir,
          '--clip',
          clip.id,
          '--text',
          'NEON',
          '--rgb-split',
          '7',
          '--glow',
          '0',
          '--frame',
          'none',
          '--texture',
          'none',
          '--exit',
          'none',
          '--json',
        ],
        makeIo(edit),
      ),
    ).toBe(0);
    const edited = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const after = edited.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.id)!.text!;
    expect(after).toMatchObject({ rgbSplit: 7, glow: 0, frame: 'none', texture: 'none', exitAnimation: 'none' });

    const badRange: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'NEON', '--rgb-split', '99'], makeIo(badRange))).toBe(1);
    expect(badRange.err.join('\n')).toMatch(/rgbSplit|INVALID/i);
    const badTexture: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'NEON', '--texture', 'marble'], makeIo(badTexture))).toBe(1);
    const badBlend: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'NEON', '--text-blend', 'vivid'], makeIo(badBlend))).toBe(1);
  });

  it('sets and clears composable text animators with --animators', async () => {
    await newProject();
    const animators = JSON.stringify([
      { property: 'opacity', from: 0, to: 1, selector: { type: 'words', start: 0, end: 50 } },
      { property: 'y', from: 40, to: 0, selector: { type: 'chars', advanced: true } },
    ]);
    expect(await run(['text', dir, '--text', 'Hello world', '--animators', animators], makeIo({ out: [], err: [] }))).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; text: Record<string, unknown> | null }> }> };
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clip = before.tracks.flatMap((track) => track.clips).find((candidate) => candidate.text !== null)!;
    expect(clip.text!.animators).toEqual([
      { property: 'opacity', from: 0, to: 1, selector: { type: 'words', start: 0, end: 50, offset: 0, advanced: false } },
      { property: 'y', from: 40, to: 0, selector: { type: 'chars', start: 0, end: 100, offset: 0, advanced: true } },
    ]);

    expect(await run(['text', dir, '--clip', clip.id, '--text', 'Hello world', '--animators', '[]'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(cleared.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.id)!.text!.animators).toEqual([]);

    const bad: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--text', 'Hi', '--animators', 'not json'], makeIo(bad))).toBe(2);
    expect(bad.err.join('\n')).toContain('--animators must be JSON');
    const outOfRange: Lines = { out: [], err: [] };
    expect(
      await run(['text', dir, '--text', 'Hi', '--animators', JSON.stringify([{ property: 'opacity', from: 0, to: 5 }])], makeIo(outOfRange)),
    ).toBe(1);
    expect(outOfRange.err.join('\n')).toMatch(/opacity|INVALID/i);
  });

  it('refuses malformed runs JSON and passing both --runs and --runs-file', async () => {
    await newProject();
    const malformed: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--text', 'Hi', '--runs', 'not json'], makeIo(malformed))).toBe(2);
    expect(malformed.err.join('\n')).toContain('--runs must be JSON');

    const file = join(dir, 'runs.json');
    await writeFile(file, '[]', 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--text', 'Hi', '--runs', '[]', '--runs-file', file], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('either --runs or --runs-file');
  });

  it('bundles, lists and removes a font with the font command', async () => {
    await newProject();
    const file = join(root, 'Probe.ttf');
    await writeFile(file, ttf('Zmpct'));
    const added: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'add', file], makeIo(added))).toBe(0);
    expect(added.out.join('\n')).toContain('Bundled Zmpct');
    type Doc = { fonts: Array<{ id: string; family: string; path: string; sha256: string }> };
    const bundled = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(bundled.fonts).toHaveLength(1);
    expect(bundled.fonts[0]).toMatchObject({ family: 'Zmpct', path: `fonts/${bundled.fonts[0]!.id}.ttf` });
    expect(bundled.fonts[0]!.sha256).toHaveLength(64);
    expect((await readFile(join(dir, bundled.fonts[0]!.path))).length).toBeGreaterThan(0);

    const listed: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain(`${bundled.fonts[0]!.id} Zmpct fonts/${bundled.fonts[0]!.id}.ttf`);

    const removed: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'rm', bundled.fonts[0]!.id], makeIo(removed))).toBe(0);
    expect((JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc).fonts).toEqual([]);
    expect(await run(['font', dir, 'list'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['font', dir, 'bogus'], makeIo({ out: [], err: [] }))).toBe(2);
    expect(await run(['font', dir, 'add'], makeIo({ out: [], err: [] }))).toBe(2);
  });

  it('reports variable-font axes on font add and sets them with --font-variations', async () => {
    await newProject();
    const file = join(root, 'VarProbe.ttf');
    await writeFile(file, variableTtf('VarProbe'));
    const added: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'add', file], makeIo(added))).toBe(0);
    expect(added.out.join('\n')).toContain('Variable axes: wght 100..900 (default 400)');
    const listed: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain('[axes wght]');

    const set: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--text', 'Var', '--font-variations', '[{"axis":"wght","value":700}]'], makeIo(set))).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; text: { fontVariations?: unknown } | null }> }>;
    };
    const clip = project.tracks.flatMap((track) => track.clips).find((entry) => entry.text !== null)!;
    expect(clip.text!.fontVariations).toEqual([{ axis: 'wght', value: 700 }]);

    const cleared: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--clip', clip.id, '--text', 'Var', '--font-variations', '[]'], makeIo(cleared))).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(after.tracks.flatMap((track) => track.clips).find((entry) => entry.id === clip.id)!.text!.fontVariations).toEqual([]);

    const bad: Lines = { out: [], err: [] };
    expect(await run(['text', dir, '--text', 'Var', '--font-variations', 'not json'], makeIo(bad))).toBe(2);
    expect(bad.err.join('\n')).toContain('--font-variations must be JSON');
  });

  it('disambiguates duplicate font families with the face subfamily', async () => {
    await newProject();
    const italic = join(root, 'Poppins-Italic.ttf');
    const lightItalic = join(root, 'Poppins-LightItalic.ttf');
    await writeFile(italic, ttf('Poppins', 'Italic'));
    await writeFile(lightItalic, ttf('Poppins', 'Light Italic'));
    expect(await run(['font', dir, 'add', italic], makeIo({ out: [], err: [] }))).toBe(0);
    const lines: Lines = { out: [], err: [] };
    expect(await run(['font', dir, 'add', lightItalic], makeIo(lines))).toBe(0);
    expect(lines.out.join('\n')).toContain('Bundled Poppins Light Italic');
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { fonts: Array<{ family: string }> };
    expect(project.fonts.map((font) => font.family)).toEqual(['Poppins', 'Poppins Light Italic']);
  });

  it('accepts full native text style flags on text and set clip', async () => {
    await newProject();
    const created: Lines = { out: [], err: [] };
    expect(
      await run(
        [
          'text', dir, '--text', 'MONEY', '--at', '0', '--duration', '2', '--font', 'Playfair Display', '--font-size', '96',
          '--color', '#ffe4a0', '--x', '0.5', '--y', '0.523', '--align', 'center', '--bold', '--italic', '--underline',
          '--uppercase', '--letter-spacing', '2', '--fill', 'gradient', '--fill-color2', '#b79a55', '--fill-angle', '180',
          '--reveal', 'letters', '--reveal-interval', '0.2', '--glow', '8', '--glow-color', '#ffe9b0', '--glow-strength', '0.5',
          '--shadow', '0', '--shadow-layers', '2', '--shadow-blur', '6', '--outline-width', '0', '--outline-color', '#000000',
          '--texture', 'distress', '--texture-strength', '1', '--box', '--box-color', '#112233', '--box-opacity', '0.6',
          '--font-variations', '[{"axis":"wght","value":700}]', '--json',
        ],
        makeIo(created),
      ),
    ).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; scale: number; text: Record<string, unknown> | null }> }> };
    let doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clip = doc.tracks[0]!.clips[0]!;
    expect(clip.text).toMatchObject({
      value: 'MONEY',
      fontFamily: 'Playfair Display',
      fontSize: 96,
      color: '#ffe4a0',
      x: 0.5,
      y: 0.523,
      align: 'center',
      bold: true,
      italic: true,
      underline: true,
      uppercase: true,
      letterSpacing: 2,
      fill: 'gradient',
      fillColor2: '#b79a55',
      fillAngle: 180,
      reveal: 'letters',
      revealInterval: 0.2,
      glow: 8,
      glowColor: '#ffe9b0',
      glowStrength: 0.5,
      shadow: 0,
      shadowLayers: 2,
      shadowBlur: 6,
      outlineWidth: 0,
      outlineColor: '#000000',
      texture: 'distress',
      textureStrength: 1,
      box: true,
      boxColor: '#112233',
      boxOpacity: 0.6,
      fontVariations: [{ axis: 'wght', value: 700 }],
    });

    const updated: Lines = { out: [], err: [] };
    expect(
      await run(
        [
          'set', dir, 'clip', clip.id, '--scale', '0.8', '--font', 'Inter', '--font-size', '72', '--color', '#ff0000',
          '--no-italic', '--text-x', '0.4', '--text-y', 'none', '--fill', 'solid', '--texture', 'grunge',
          '--texture-strength', '0.8', '--shadow-layers', '1', '--json',
        ],
        makeIo(updated),
      ),
    ).toBe(0);
    doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const changed = doc.tracks[0]!.clips[0]!;
    expect(changed.scale).toBe(0.8);
    expect(changed.text).toMatchObject({
      value: 'MONEY',
      fontFamily: 'Inter',
      fontSize: 72,
      color: '#ff0000',
      italic: false,
      x: 0.4,
      fill: 'solid',
      texture: 'grunge',
      textureStrength: 0.8,
      shadowLayers: 1,
    });
    expect(changed.text).not.toHaveProperty('y');
  });

  it('places a still image with a default four-second duration', async () => {
    const png = join(root, 'still.png');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:d=0.1', '-frames:v', '1', png],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await newProject();
    expect(await run(['add', dir, '--asset', png, '--at', '0', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      assets: Array<{ kind: string; duration: number | null }>;
      tracks: Array<{ clips: Array<{ duration: number }> }>;
    };
    expect(doc.assets[0]).toMatchObject({ kind: 'image', duration: null });
    expect(doc.tracks[0]!.clips[0]!.duration).toBe(4);
  });

  it('auto-fills a portrait clip to the frame aspect and resets scale', async () => {
    const png = join(root, 'portrait.png');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=90x160:d=0.1', '-frames:v', '1', png],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await newProject();
    expect(await run(['add', dir, '--asset', png, '--at', '0', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; scale: number; crop: { left: number; top: number; right: number; bottom: number } }> }> };
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clipId = before.tracks[0]!.clips[0]!.id;
    expect(await run(['set', dir, 'clip', clipId, '--scale', '1.5', '--auto-fill', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(after.tracks[0]!.clips[0]).toMatchObject({
      scale: 1,
      crop: { left: 0, top: 0.3418, right: 0, bottom: 0.3418 },
    });
  });

  it('imports, lists and removes a .cube LUT with the lut command', async () => {
    await newProject();
    const file = join(root, 'sepia.cube');
    await writeFile(file, ['TITLE "Sepia"', 'LUT_3D_SIZE 2', ...Array.from({ length: 8 }, () => '0.5 0.4 0.3')].join('\n'));
    const added: Lines = { out: [], err: [] };
    expect(await run(['lut', dir, 'add', file], makeIo(added))).toBe(0);
    expect(added.out.join('\n')).toContain('Imported sepia');
    type Doc = { luts: Array<{ id: string; name: string; path: string; size: number; sha256: string }> };
    const imported = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(imported.luts).toHaveLength(1);
    expect(imported.luts[0]).toMatchObject({ name: 'sepia', size: 2, path: `luts/${imported.luts[0]!.id}.cube` });
    expect((await readFile(join(dir, imported.luts[0]!.path), 'utf8')).length).toBeGreaterThan(0);

    const listed: Lines = { out: [], err: [] };
    expect(await run(['lut', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain(`${imported.luts[0]!.id} sepia luts/${imported.luts[0]!.id}.cube`);

    const removed: Lines = { out: [], err: [] };
    expect(await run(['lut', dir, 'rm', imported.luts[0]!.id], makeIo(removed))).toBe(0);
    expect((JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc).luts).toEqual([]);
    expect(await run(['lut', dir, 'list'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['lut', dir, 'bogus'], makeIo({ out: [], err: [] }))).toBe(2);
    expect(await run(['lut', dir, 'add'], makeIo({ out: [], err: [] }))).toBe(2);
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

  it('sets clip placement and track flags', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--x', '0.25', '--opacity', '0.5', '--json'], makeIo(lines))).toBe(0);
    expect(JSON.parse(lines.out.at(-1)!).project.clips).toBe(1);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string; clips: Array<{ x: number; opacity: number }> }> };
    expect(placed.tracks[0]!.clips[0]).toMatchObject({ x: 0.25, opacity: 0.5 });

    const trackId = placed.tracks[0]!.id;
    expect(await run(['set', dir, 'track', trackId, '--name', 'Main', '--locked', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const locked = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ name: string; locked: boolean }> };
    expect(locked.tracks[0]).toMatchObject({ name: 'Main', locked: true });
  });

  it('sets, changes and clears a clip matte', async () => {
    await newProject();
    const src = await placeFixture('0', '2');
    await placeFixture('2', '2');
    const placedDoc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; start: number }> }>;
    };
    const tgt = placedDoc.tracks[0]!.clips.find((clip) => clip.start === 2)!.id;
    expect(await run(['set', dir, 'clip', tgt, '--matte', src, '--matte-mode', 'luma', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    type Doc = { tracks: Array<{ clips: Array<{ id: string; matte: { clipId: string; mode: string } | null }> }> };
    let doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(doc.tracks[0]!.clips.find((clip) => clip.id === tgt)!.matte).toEqual({ clipId: src, mode: 'luma' });
    expect(await run(['set', dir, 'clip', tgt, '--matte-mode', 'alpha-inverted', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(doc.tracks[0]!.clips.find((clip) => clip.id === tgt)!.matte).toEqual({ clipId: src, mode: 'alpha-inverted' });
    expect(await run(['set', dir, 'clip', tgt, '--matte', 'none', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(doc.tracks[0]!.clips.find((clip) => clip.id === tgt)!.matte).toBeNull();
    expect(await run(['set', dir, 'clip', tgt, '--matte', tgt, '--json'], makeIo({ out: [], err: [] }))).toBe(1);
    expect(await run(['set', dir, 'clip', tgt, '--matte', src, '--matte-mode', 'bogus', '--json'], makeIo({ out: [], err: [] }))).toBe(2);
  });

  it('sets, replaces and clears keyframes on a clip', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const json = JSON.stringify({
      scale: [{ at: 0, value: 1 }, { at: 2, value: 1.5 }],
      speed: [{ at: 0, value: 1, ease: 'linear' }, { at: 2, value: 3, ease: 'linear' }],
    });
    expect(await run(['set', dir, 'clip', clipId, '--keyframes', json, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const keyed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ keyframes: { scale?: Array<{ ease: string }>; speed?: unknown[] } }> }>;
    };
    expect(keyed.tracks[0]!.clips[0]!.keyframes.scale).toHaveLength(2);
    expect(keyed.tracks[0]!.clips[0]!.keyframes.scale![1]!.ease).toBe('linear');

    const file = join(dir, 'keys.json');
    await writeFile(file, JSON.stringify({ opacity: [{ at: 0, value: 1 }, { at: 2, value: 0 }] }), 'utf8');
    expect(await run(['set', dir, 'clip', clipId, '--keyframes-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const replaced = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ keyframes: Record<string, unknown> }> }>;
    };
    expect(replaced.tracks[0]!.clips[0]!.keyframes).toEqual({
      opacity: [{ at: 0, value: 1, ease: 'linear' }, { at: 2, value: 0, ease: 'linear' }],
    });

    expect(await run(['set', dir, 'clip', clipId, '--keyframes', '{}', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ keyframes: Record<string, unknown> }> }>;
    };
    expect(cleared.tracks[0]!.clips[0]!.keyframes).toEqual({});
  });

  it('stores a bezier speed ramp through set clip --keyframes', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const json = JSON.stringify({
      speed: [
        { at: 0, value: 1, ease: 'linear' },
        { at: 2, value: 4, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
      ],
    });
    expect(await run(['set', dir, 'clip', clipId, '--keyframes', json, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const keyed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ keyframes: { speed?: Array<{ at: number; value: number; bezier?: number[] }> } }> }>;
    };
    expect(keyed.tracks[0]!.clips[0]!.keyframes.speed).toEqual([
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 4, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
    ]);
    /* A named ease other than linear/hold is still refused on speed keys. */
    const bad = JSON.stringify({ speed: [{ at: 0, value: 1 }, { at: 2, value: 4, ease: 'ease-in' }] });
    const badLines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--keyframes', bad], makeIo(badLines))).toBe(1);
    expect(badLines.err.join('\n')).toMatch(/speed ramp supports only linear and hold easing/);
  });

  it('refuses malformed keyframes before touching the project', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--keyframes', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--keyframes must be JSON');
  });

  it('sets, replaces and clears invert and the selective colour key on a clip', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const key = JSON.stringify({ target: '#0000FF', hue: -120, saturation: 0.2, region: { shape: 'rect' } });
    expect(await run(['set', dir, 'clip', clipId, '--invert', '0.5', '--selective', key, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const keyed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ invert: number; selective: { target: string; region: { shape: string } } | null }> }>;
    };
    expect(keyed.tracks[0]!.clips[0]!.invert).toBe(0.5);
    expect(keyed.tracks[0]!.clips[0]!.selective).toMatchObject({ target: '#0000ff', region: { shape: 'rect' } });

    const file = join(dir, 'key.json');
    await writeFile(file, JSON.stringify({ target: '#ff0000', saturation: -0.5 }), 'utf8');
    expect(await run(['set', dir, 'clip', clipId, '--selective-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const replaced = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ invert: number; selective: { target: string; saturation: number } | null }> }>;
    };
    expect(replaced.tracks[0]!.clips[0]!.invert).toBe(0.5);
    expect(replaced.tracks[0]!.clips[0]!.selective).toMatchObject({ target: '#ff0000', saturation: -0.5 });

    expect(await run(['set', dir, 'clip', clipId, '--selective', 'null', '--invert', '0', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ invert: number; selective: unknown }> }>;
    };
    expect(cleared.tracks[0]!.clips[0]).toMatchObject({ invert: 0, selective: null });
  });

  it('sets pitch, EQ, ducking and volume keys on a sound clip and clears them', async () => {
    const voiced = join(root, 'voiced.mp4');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=5:d=3',
          '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', voiced,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await newProject();
    expect(await run(['add', dir, '--asset', voiced, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['track', dir, 'add', 'audio', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; kind: string; clips: Array<{ id: string }> }>;
    };
    const clipId = placed.tracks[0]!.clips[0]!.id;
    const voiceTrack = placed.tracks.find((track) => track.kind === 'audio')!.id;

    const eq = JSON.stringify({ low: 6, mid: -3, high: 2 });
    const duck = JSON.stringify({ by: voiceTrack, amount: 8 });
    const keys = JSON.stringify({ volume: [{ at: 0, value: 0.2 }, { at: 2, value: 1.5 }] });
    expect(
      await run(
        ['set', dir, 'clip', clipId, '--pitch', '5', '--volume', '2', '--eq', eq, '--duck', duck, '--keyframes', keys, '--json'],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    const updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{
        clips: Array<{
          pitch: number;
          volume: number;
          eq: { low: number; mid: number; high: number };
          duck: { by: string; amount: number } | null;
          keyframes: { volume?: unknown[] };
        }>;
      }>;
    };
    const clip = updated.tracks[0]!.clips[0]!;
    expect(clip.pitch).toBe(5);
    expect(clip.volume).toBe(2);
    expect(clip.eq).toMatchObject({ low: 6, mid: -3, high: 2 });
    expect(clip.duck).toMatchObject({ by: voiceTrack, amount: 8 });
    expect(clip.keyframes.volume).toHaveLength(2);

    const eqFile = join(dir, 'eq.json');
    await writeFile(eqFile, JSON.stringify({ low: -4, mid: 2, high: 5 }), 'utf8');
    const duckFile = join(dir, 'duck.json');
    await writeFile(duckFile, JSON.stringify({ by: voiceTrack, amount: 14, release: 500 }), 'utf8');
    expect(
      await run(['set', dir, 'clip', clipId, '--eq-file', eqFile, '--duck-file', duckFile, '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const replaced = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ eq: { low: number; mid: number; high: number }; duck: { amount: number; release: number } }> }>;
    };
    expect(replaced.tracks[0]!.clips[0]!.eq).toMatchObject({ low: -4, mid: 2, high: 5 });
    expect(replaced.tracks[0]!.clips[0]!.duck).toMatchObject({ amount: 14, release: 500 });

    expect(
      await run(['set', dir, 'clip', clipId, '--duck', 'null', '--eq', '{"low":0,"mid":0,"high":0}', '--pitch', '0', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ pitch: number; duck: unknown; eq: { low: number } }> }>;
    };
    expect(cleared.tracks[0]!.clips[0]).toMatchObject({ pitch: 0, duck: null });
    expect(cleared.tracks[0]!.clips[0]!.eq.low).toBe(0);

    const badEq: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--eq', 'not json'], makeIo(badEq))).toBe(2);
    expect(badEq.err.join('\n')).toContain('--eq must be JSON');
    const badDuck: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--duck', 'not json'], makeIo(badDuck))).toBe(2);
    expect(badDuck.err.join('\n')).toContain('--duck must be JSON');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--eq', eq, '--eq-file', eqFile], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('not both');
    const badPitch: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--pitch', '13', '--json'], makeIo(badPitch))).toBe(1);
    expect(JSON.parse(badPitch.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('sets reverb, compressor and multiband EQ on a sound clip and clears them', async () => {
    const voiced = join(root, 'voiced-fx.mp4');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=5:d=3',
          '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', voiced,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await newProject();
    expect(await run(['add', dir, '--asset', voiced, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = placed.tracks[0]!.clips[0]!.id;

    const reverb = JSON.stringify({ send: 0.5, decay: 2 });
    const compressor = JSON.stringify({ threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 3 });
    const multiband = JSON.stringify({ lowHz: 200, highHz: 4000, low: { ratio: 4 }, mid: { ratio: 3 }, high: { ratio: 2 } });
    expect(
      await run(['set', dir, 'clip', clipId, '--reverb', reverb, '--compressor', compressor, '--multiband', multiband, '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    type FxClip = {
      reverb: { send: number; decay: number; predelay: number } | null;
      compressor: { threshold: number; ratio: number; attack: number; release: number; makeup: number } | null;
      multiband: { lowHz: number; highHz: number; low: { ratio: number }; mid: { ratio: number }; high: { ratio: number } } | null;
    };
    const updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: FxClip[] }> };
    const clip = updated.tracks[0]!.clips[0]!;
    expect(clip.reverb).toMatchObject({ send: 0.5, decay: 2, predelay: 20 });
    expect(clip.compressor).toMatchObject({ threshold: -24, ratio: 6, attack: 5, release: 120, makeup: 3 });
    expect(clip.multiband).toMatchObject({ lowHz: 200, highHz: 4000, low: { ratio: 4 }, mid: { ratio: 3 }, high: { ratio: 2 } });

    const reverbFile = join(dir, 'reverb.json');
    await writeFile(reverbFile, JSON.stringify({ send: 0.8, decay: 3 }), 'utf8');
    const compressorFile = join(dir, 'compressor.json');
    await writeFile(compressorFile, JSON.stringify({ threshold: -12, ratio: 8 }), 'utf8');
    const multibandFile = join(dir, 'multiband.json');
    await writeFile(multibandFile, JSON.stringify({ lowHz: 150, highHz: 5000, high: { ratio: 5 } }), 'utf8');
    expect(
      await run(
        ['set', dir, 'clip', clipId, '--reverb-file', reverbFile, '--compressor-file', compressorFile, '--multiband-file', multibandFile, '--json'],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    const replaced = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: FxClip[] }> };
    expect(replaced.tracks[0]!.clips[0]!.reverb).toMatchObject({ send: 0.8, decay: 3 });
    expect(replaced.tracks[0]!.clips[0]!.compressor).toMatchObject({ threshold: -12, ratio: 8 });
    expect(replaced.tracks[0]!.clips[0]!.multiband).toMatchObject({ lowHz: 150, highHz: 5000, high: { ratio: 5 } });

    expect(await run(['set', dir, 'clip', clipId, '--reverb', 'null', '--compressor', 'null', '--multiband', 'null', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: FxClip[] }> };
    expect(cleared.tracks[0]!.clips[0]).toMatchObject({ reverb: null, compressor: null, multiband: null });

    const badReverb: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--reverb', 'not json'], makeIo(badReverb))).toBe(2);
    expect(badReverb.err.join('\n')).toContain('--reverb must be JSON');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--compressor', compressor, '--compressor-file', compressorFile], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('not both');
    const badMultiband: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--multiband', '{"lowHz":4000,"highHz":200}', '--json'], makeIo(badMultiband))).toBe(1);
    expect(JSON.parse(badMultiband.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('lists the sound library by tag and BPM and imports a sound into a project', async () => {
    const listed: Lines = { out: [], err: [] };
    expect(await run(['library', 'list', '--tag', 'whoosh', '--json'], makeIo(listed))).toBe(0);
    const whooshes = JSON.parse(listed.out.at(-1)!) as { ok: boolean; items: Array<{ id: string; kind: string; tags: string[]; category: string }> };
    expect(whooshes.ok).toBe(true);
    expect(whooshes.items.length).toBeGreaterThanOrEqual(4);
    expect(whooshes.items.every((item) => item.kind === 'audio' && item.tags.includes('whoosh') && item.category === 'whoosh')).toBe(true);

    const drums: Lines = { out: [], err: [] };
    expect(await run(['library', 'list', '--category', 'drums', '--bpm-min', '100', '--bpm-max', '130', '--json'], makeIo(drums))).toBe(0);
    const loops = JSON.parse(drums.out.at(-1)!) as { items: Array<{ id: string; bpm: number; loop: boolean }> };
    expect(loops.items.map((item) => item.bpm)).toEqual([100, 120, 128]);
    expect(loops.items.every((item) => item.loop)).toBe(true);

    const text: Lines = { out: [], err: [] };
    expect(await run(['library', 'list', '--q', 'thunder'], makeIo(text))).toBe(0);
    expect(text.out.join('\n')).toContain('ambience-thunder');
    expect(text.out.at(-1)).toMatch(/^\d+ items?$/);

    await newProject();
    const imported: Lines = { out: [], err: [] };
    expect(await run(['library', 'import', dir, 'drums-120', '--json'], makeIo(imported))).toBe(0);
    const result = JSON.parse(imported.out.at(-1)!) as { ok: boolean; asset: { id: string; kind: string; path: string; duration: number | null; origin?: string } };
    expect(result.ok).toBe(true);
    expect(result.asset).toMatchObject({ kind: 'audio', origin: 'library' });
    expect(result.asset.duration).toBeGreaterThan(0);
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { assets: Array<{ id: string; kind: string }> };
    expect(document.assets.some((asset) => asset.id === result.asset.id && asset.kind === 'audio')).toBe(true);

    const missing: Lines = { out: [], err: [] };
    expect(await run(['library', 'import', dir, 'no-such-sound', '--json'], makeIo(missing))).toBe(1);
    expect(JSON.parse(missing.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const usage: Lines = { out: [], err: [] };
    expect(await run(['library', 'bogus'], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('library takes list or import');
  }, 60_000);

  it('searches the block registry and installs a composite block into a project', async () => {
    const listed: Lines = { out: [], err: [] };
    expect(await run(['registry', 'list', '--q', 'lower third', '--json'], makeIo(listed))).toBe(0);
    const search = JSON.parse(listed.out.at(-1)!) as { ok: boolean; count: number; entries: Array<{ id: string; kind: string }> };
    expect(search.ok).toBe(true);
    expect(search.entries[0]!.id).toBe('lower-third');
    expect(search.entries[0]!.kind).toBe('block');

    const glitch: Lines = { out: [], err: [] };
    expect(await run(['registry', 'list', '--kind', 'component', '--category', 'glitch', '--json'], makeIo(glitch))).toBe(0);
    const glitchEntries = JSON.parse(glitch.out.at(-1)!) as { entries: Array<{ kind: string; category: string }> };
    expect(glitchEntries.entries.length).toBeGreaterThan(5);
    expect(glitchEntries.entries.every((entry) => entry.kind === 'component' && entry.category === 'glitch')).toBe(true);

    const text: Lines = { out: [], err: [] };
    expect(await run(['registry', 'list', '--tag', 'social', '--kind', 'block'], makeIo(text))).toBe(0);
    expect(text.out.join('\n')).toContain('subscribe-bug');
    expect(text.out.at(-1)).toMatch(/^\d+ entr(y|ies)$/);

    await newProject();
    const installed: Lines = { out: [], err: [] };
    expect(await run(['registry', 'install', dir, 'lower-third', '--at', '1', '--duration', '2', '--text', 'Maya', '--json'], makeIo(installed))).toBe(0);
    const result = JSON.parse(installed.out.at(-1)!) as { ok: boolean; id: string; ops: number; clipId: string; trackId: string };
    expect(result.ok).toBe(true);
    expect(result.id).toBe('lower-third');
    expect(result.ops).toBeGreaterThan(1);
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; clips: Array<{ id: string; start: number; text: { value: string } | null; shape: unknown }> }>;
    };
    const caption = document.tracks.find((track) => track.kind === 'caption')!;
    const title = caption.clips.find((clip) => clip.id === result.clipId)!;
    expect(title.text!.value).toBe('Maya');
    expect(title.start).toBe(1);
    const video = document.tracks.find((track) => track.kind === 'video')!;
    expect(video.clips.some((clip) => clip.shape !== null && clip.start === 1)).toBe(true);

    const missing: Lines = { out: [], err: [] };
    expect(await run(['registry', 'install', dir, 'no-such-block', '--json'], makeIo(missing))).toBe(1);
    expect(JSON.parse(missing.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const usage: Lines = { out: [], err: [] };
    expect(await run(['registry', 'bogus'], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('registry takes list or install');
  }, 60_000);

  it('lists, describes and executes control commands against a project', async () => {
    const listed: Lines = { out: [], err: [] };
    expect(await run(['control', 'list', '--json'], makeIo(listed))).toBe(0);
    const catalog = JSON.parse(listed.out.at(-1)!) as { ok: boolean; count: number; commands: Array<{ id: string }> };
    expect(catalog.ok).toBe(true);
    expect(catalog.count).toBeGreaterThanOrEqual(29);
    expect(catalog.commands.map((command) => command.id)).toContain('clip.add');

    const readers: Lines = { out: [], err: [] };
    expect(await run(['control', 'list', '--read-only', '--json'], makeIo(readers))).toBe(0);
    expect((JSON.parse(readers.out.at(-1)!) as { commands: Array<{ id: string }> }).commands.map((command) => command.id)).toEqual([
      'project.status',
      'project.state',
    ]);

    const described: Lines = { out: [], err: [] };
    expect(await run(['control', 'describe', 'clip.add', '--json'], makeIo(described))).toBe(0);
    const schema = JSON.parse(described.out.at(-1)!) as { command: { id: string }; schema: { required: string[] } };
    expect(schema.command.id).toBe('clip.add');
    expect(schema.schema.required).toEqual(['trackId', 'start', 'duration']);

    const text: Lines = { out: [], err: [] };
    expect(await run(['control', 'describe', 'clip.add'], makeIo(text))).toBe(0);
    expect(text.out.join('\n')).toContain('clip.add — Add clip');

    await newProject();
    const executed: Lines = { out: [], err: [] };
    expect(
      await run(['control', 'execute', dir, 'track.add', '--params', '{"kind":"video","name":"B-roll"}', '--json'], makeIo(executed)),
    ).toBe(0);
    const outcome = JSON.parse(executed.out.at(-1)!) as { ok: boolean; command: string; ops: number; revision: number };
    expect(outcome).toMatchObject({ ok: true, command: 'track.add', ops: 1, revision: 1 });

    const state: Lines = { out: [], err: [] };
    expect(await run(['control', 'state', dir, '--json'], makeIo(state))).toBe(0);
    const snapshot = JSON.parse(state.out.at(-1)!) as { ok: boolean; state: { tracks: Array<{ name: string }> } };
    expect(snapshot.ok).toBe(true);
    expect(snapshot.state.tracks.some((track) => track.name === 'B-roll')).toBe(true);

    const missing: Lines = { out: [], err: [] };
    expect(await run(['control', 'execute', dir, 'no.such.command', '--json'], makeIo(missing))).toBe(1);
    expect(JSON.parse(missing.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });

    const usage: Lines = { out: [], err: [] };
    expect(await run(['control', 'bogus'], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('control takes list, describe, execute, state or screenshot');
  }, 60_000);

  it('lints a project and gates on errors and strict warnings', async () => {
    await newProject();
    const clean: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--json'], makeIo(clean))).toBe(0);
    const cleanReport = JSON.parse(clean.out.at(-1)!) as { ok: boolean; passed: boolean; ready: boolean; errors: number; warnings: number; issues: Array<{ rule: string }> };
    expect(cleanReport.ok).toBe(true);
    expect(cleanReport.passed).toBe(true);
    expect(cleanReport.ready).toBe(true);
    expect(cleanReport.errors).toBe(0);
    expect(cleanReport.issues.map((issue) => issue.rule)).toContain('empty-timeline');

    const readyCheck: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--ready', '--json'], makeIo(readyCheck))).toBe(0);
    const readyReport = JSON.parse(readyCheck.out.at(-1)!) as { ready: boolean; blocking: unknown[]; warnings: unknown[]; counts: { clips: number; assets: number; missingFiles: number; unbundledFonts: number } };
    expect(readyReport.ready).toBe(true);
    expect(readyReport.blocking).toEqual([]);
    expect(readyReport.counts).toMatchObject({ clips: 0, assets: 0, missingFiles: 0, unbundledFonts: 0 });
    const readyText: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--ready'], makeIo(readyText))).toBe(0);
    expect(readyText.out.join('\n')).toContain('Ready to render');

    const strict: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--strict', '--json'], makeIo(strict))).toBe(1);
    expect(JSON.parse(strict.out.at(-1)!)).toMatchObject({ ok: true, passed: false, strict: true });

    const path = join(dir, 'project.json');
    const document = JSON.parse(await readFile(path, 'utf8')) as {
      background: string;
      tracks: Array<{ id: string; kind: string; clips: Array<Record<string, unknown>> }>;
    };
    document.background = '#FFFFFF';
    document.tracks.push(
      { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_bad', assetId: 'ast_missing', start: 0, duration: 2 }] },
      {
        id: 'trk_cap',
        kind: 'caption',
        clips: [{ id: 'clp_text', start: 0, duration: 2, text: { value: 'Low contrast', fontSize: 48, color: '#FFFFFF', x: 0.5, y: 0.5 } }],
      },
    );
    await writeFile(path, JSON.stringify(document, null, 2), 'utf8');
    const broken: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--json'], makeIo(broken))).toBe(1);
    const brokenReport = JSON.parse(broken.out.at(-1)!) as { ok: boolean; passed: boolean; errors: number; warnings: number; issues: Array<{ rule: string; severity: string }> };
    expect(brokenReport.ok).toBe(false);
    expect(brokenReport.passed).toBe(false);
    expect(brokenReport.errors).toBe(1);
    expect(brokenReport.issues.map((issue) => issue.rule)).toEqual(expect.arrayContaining(['missing-asset', 'low-contrast']));

    const text: Lines = { out: [], err: [] };
    expect(await run(['lint', dir], makeIo(text))).toBe(1);
    expect(text.out.join('\n')).toContain('error missing-asset');
    expect(text.out.join('\n')).toContain('warning low-contrast');

    const blocked: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--ready', '--json'], makeIo(blocked))).toBe(1);
    const blockedReport = JSON.parse(blocked.out.at(-1)!) as { ready: boolean; blocking: Array<{ rule: string }> };
    expect(blockedReport.ready).toBe(false);
    expect(blockedReport.blocking.map((issue) => issue.rule)).toContain('missing-asset');
    const blockedText: Lines = { out: [], err: [] };
    expect(await run(['lint', dir, '--ready'], makeIo(blockedText))).toBe(1);
    expect(blockedText.out.join('\n')).toContain('Not ready to render');

    const usage: Lines = { out: [], err: [] };
    expect(await run(['lint'], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('lint needs a project directory');
  }, 60_000);

  it('formats and parses timecode with rational rates and drop-frame', async () => {
    const formatted: Lines = { out: [], err: [] };
    expect(await run(['timecode', '60', '--fps', '29.97', '--json'], makeIo(formatted))).toBe(0);
    const report = JSON.parse(formatted.out.at(-1)!) as {
      ok: boolean;
      frames: number;
      timecode: string;
      dropFrame: boolean;
      rate: { num: number; den: number };
    };
    expect(report.ok).toBe(true);
    expect(report.frames).toBe(1798);
    expect(report.timecode).toBe('00;00;59;28');
    expect(report.dropFrame).toBe(true);
    expect(report.rate).toEqual({ num: 30000, den: 1001 });

    const parsed: Lines = { out: [], err: [] };
    expect(await run(['timecode', '00;01;00;02', '--fps', '29.97', '--parse', '--json'], makeIo(parsed))).toBe(0);
    const back = JSON.parse(parsed.out.at(-1)!) as { frames: number; seconds: number };
    expect(back.frames).toBe(1800);
    expect(back.seconds).toBeCloseTo(1800 / 29.97, 6);

    const text: Lines = { out: [], err: [] };
    expect(await run(['timecode', '2', '--fps', '30'], makeIo(text))).toBe(0);
    expect(text.out.join('\n')).toContain('00:00:02:00');

    const usage: Lines = { out: [], err: [] };
    expect(await run(['timecode'], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('timecode needs seconds or a timecode');
  }, 60_000);

  it('writes a share page and a publish folder from the newest render', async () => {
    await newProject();
    const outDir = join(dir, 'out');
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'film-1080p-1.mp4'), 'fake-film');
    await writeFile(join(outDir, 'poster.jpg'), 'fake-poster');
    await writeFile(join(dir, 'captions.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n');

    const shared: Lines = { out: [], err: [] };
    expect(
      await run(['share', dir, '-o', join(dir, 'share.html'), '--poster', 'out/poster.jpg', '--captions', 'captions.srt', '--json'], makeIo(shared)),
    ).toBe(0);
    const share = JSON.parse(shared.out.at(-1)!) as { ok: boolean; page: string; video: string; poster: string; captions: string };
    expect(share.ok).toBe(true);
    expect(share.video).toBe('out/film-1080p-1.mp4');
    expect(share.captions).toBe('captions.vtt');
    const html = await readFile(join(dir, 'share.html'), 'utf8');
    expect(html).toContain('<xuemint-player src="out/film-1080p-1.mp4" poster="out/poster.jpg" captions="captions.vtt" controls>');
    expect(html).toContain("customElements.define('xuemint-player'");
    expect(await readFile(join(dir, 'captions.vtt'), 'utf8')).toContain('WEBVTT');

    const pubDir = join(dir, 'site');
    const published: Lines = { out: [], err: [] };
    expect(
      await run(['publish', dir, '--out', pubDir, '--poster', 'out/poster.jpg', '--captions', 'captions.srt', '--title', 'Trip', '--json'], makeIo(published)),
    ).toBe(0);
    const publish = JSON.parse(published.out.at(-1)!) as { ok: boolean; dir: string; files: string[]; video: string; poster: string; captions: string };
    expect(publish.ok).toBe(true);
    expect(publish.files).toEqual(expect.arrayContaining(['index.html', 'player.js', 'film.mp4', 'poster.jpg', 'captions.vtt', 'share.json']));
    const index = await readFile(join(pubDir, 'index.html'), 'utf8');
    expect(index).toContain('<script src="player.js"></script>');
    expect(index).toContain('<xuemint-player src="film.mp4" poster="poster.jpg" captions="captions.vtt" controls>');
    expect(await readFile(join(pubDir, 'film.mp4'), 'utf8')).toBe('fake-film');
    expect(await readFile(join(pubDir, 'player.js'), 'utf8')).toContain("customElements.define('xuemint-player'");
    const manifest = JSON.parse(await readFile(join(pubDir, 'share.json'), 'utf8')) as {
      title: string;
      video: string;
      poster: string;
      captions: string;
      generator: string;
    };
    expect(manifest).toMatchObject({ title: 'Trip', video: 'film.mp4', poster: 'poster.jpg', captions: 'captions.vtt', generator: 'xuemint' });

    const missing: Lines = { out: [], err: [] };
    await rm(outDir, { recursive: true, force: true });
    expect(await run(['share', dir, '--json'], makeIo(missing))).toBe(2);
    expect(missing.err.join('\n')).toContain('No rendered film was found');
  }, 60_000);

  it('inspects a WASM effect module and an external effect helper through plugin', async () => {
    const helperPath = fileURLToPath(new URL('../../render/test/fixtures/echo-helper.mjs', import.meta.url));
    const described: Lines = { out: [], err: [] };
    expect(
      await run(['plugin', 'helper', '--command', process.execPath, '--args', JSON.stringify([helperPath]), '--json'], makeIo(described)),
    ).toBe(0);
    const report = JSON.parse(described.out.at(-1)!) as { ok: boolean; hello: { name: string }; effects: Array<{ manifest: { id: string } }> };
    expect(report.ok).toBe(true);
    expect(report.hello.name).toBe('Echo Helper');
    expect(report.effects[0]!.manifest.id).toBe('test.invert');

    const badFile = join(root, 'bad.wasm');
    await writeFile(badFile, 'not wasm');
    const bad: Lines = { out: [], err: [] };
    expect(await run(['plugin', 'wasm', badFile, '--json'], makeIo(bad))).toBe(1);
    expect(JSON.parse(bad.out.at(-1)!)).toMatchObject({ ok: false, code: 'PLUGIN_INVALID' });
  }, 60_000);

  it('analyses a reference video into a reverse plan and a style sheet', async () => {
    await newProject();
    const ref = join(root, 'ref.mp4');
    const { ffmpeg } = await resolveFfmpeg();
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'smptebars=s=160x120:r=20:d=1[a];testsrc2=s=160x120:r=20:d=1[b];[a][b]concat=n=2:v=1:a=0',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'mpeg4',
          '-q:v',
          '4',
          ref,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const planLines: Lines = { out: [], err: [] };
    expect(await run(['reverse', dir, '--file', ref, '--fps', '20', '--threshold', '20', '--write', '--json'], makeIo(planLines))).toBe(0);
    const plan = JSON.parse(planLines.out.at(-1)!) as {
      ok: boolean;
      shots: unknown[];
      cuts: unknown[];
      newProject: { width: number; height: number; fps: number };
      written: string;
    };
    expect(plan.ok).toBe(true);
    expect(plan.shots).toHaveLength(2);
    expect(plan.cuts).toHaveLength(1);
    expect(plan.newProject).toMatchObject({ width: 160, height: 120, fps: 20 });
    expect(plan.written).toBe('REVERSE.md');
    expect(await readFile(join(dir, 'REVERSE.md'), 'utf8')).toContain('# Reverse plan');

    const styleLines: Lines = { out: [], err: [] };
    expect(await run(['style-sample', dir, '--file', ref, '--fps', '20', '--threshold', '20', '--write', '--json'], makeIo(styleLines))).toBe(0);
    const sheet = JSON.parse(styleLines.out.at(-1)!) as {
      ok: boolean;
      pacing: { shots: number };
      suggestions: { registry: string[] };
      written: string;
    };
    expect(sheet.ok).toBe(true);
    expect(sheet.pacing.shots).toBe(2);
    expect(sheet.suggestions.registry.length).toBeGreaterThan(0);
    expect(sheet.written).toBe('STYLE.md');
    expect(await readFile(join(dir, 'STYLE.md'), 'utf8')).toContain('# Style sheet');

    const usage: Lines = { out: [], err: [] };
    expect(await run(['reverse', dir], makeIo(usage))).toBe(2);
    expect(usage.err.join('\n')).toContain('reverse needs --file');
  }, 60_000);

  it('imports SRT captions and recuts a clip by removing pauses', async () => {
    await newProject();
    const srt = join(root, 'captions.srt');
    await writeFile(srt, '1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line\n', 'utf8');
    const imported: Lines = { out: [], err: [] };
    expect(await run(['captions', dir, 'import', '--file', srt, '--style', 'caption-clean', '--json'], makeIo(imported))).toBe(0);
    const result = JSON.parse(imported.out.at(-1)!) as { ok: boolean; trackId: string; cues: number; clipIds: string[] };
    expect(result.ok).toBe(true);
    expect(result.cues).toBe(2);
    expect(result.clipIds).toHaveLength(2);
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; kind: string; caption: { fontFamily: string } | null; clips: Array<{ text: { value: string } | null }> }>;
    };
    const caption = document.tracks.find((track) => track.kind === 'caption')!;
    expect(caption.clips.map((clip) => clip.text!.value)).toEqual(['Hello there', 'Second line']);
    expect(caption.caption!.fontFamily).toBe('Arial');

    const media = join(root, 'talk.mp4');
    const { ffmpeg } = await resolveFfmpeg();
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x224466:s=160x120:r=10:d=4',
          '-f',
          'lavfi',
          '-i',
          'aevalsrc=0.8*sin(2*PI*440*t)*(lt(t\\,1)+gte(t\\,2.5)):d=4:s=16000',
          '-shortest',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          media,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const added: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--asset', media, '--at', '0', '--duration', '4', '--json'], makeIo(added))).toBe(0);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; clips: Array<{ id: string; assetId: string | null }> }>;
    };
    const clipId = placed.tracks.find((track) => track.kind === 'video')!.clips.find((clip) => clip.assetId !== null)!.id;
    const dry: Lines = { out: [], err: [] };
    expect(await run(['recut', dir, '--clip', clipId, '--min-pause', '0.5', '--dry-run', '--json'], makeIo(dry))).toBe(0);
    const dryResult = JSON.parse(dry.out.at(-1)!) as { ok: boolean; removed: number; ranges: Array<{ start: number; end: number }>; applied: boolean };
    expect(dryResult.ok).toBe(true);
    expect(dryResult.applied).toBe(false);
    expect(dryResult.removed).toBeGreaterThan(0.8);
    expect(dryResult.ranges.length).toBe(2);
    const recut: Lines = { out: [], err: [] };
    expect(await run(['recut', dir, '--clip', clipId, '--min-pause', '0.5', '--json'], makeIo(recut))).toBe(0);
    const recutResult = JSON.parse(recut.out.at(-1)!) as { ok: boolean; applied: boolean; pieces: string[]; removed: number };
    expect(recutResult.applied).toBe(true);
    expect(recutResult.pieces.length).toBe(2);
    expect(recutResult.pieces[0]).toBe(clipId);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; clips: Array<{ id: string; start: number; duration: number }> }>;
    };
    const pieces = after.tracks.find((track) => track.kind === 'video')!.clips.filter((clip) => recutResult.pieces.includes(clip.id));
    expect(pieces).toHaveLength(2);
    expect(pieces[0]!.start).toBe(0);
    expect(pieces[1]!.start).toBeCloseTo(pieces[0]!.duration, 3);
  }, 60_000);

  it('lists and applies audio FX presets, carves under voice and levels a clip', async () => {
    const listed: Lines = { out: [], err: [] };
    expect(await run(['audio-fx', 'list', '--json'], makeIo(listed))).toBe(0);
    const presets = JSON.parse(listed.out.at(-1)!) as { ok: boolean; presets: Array<{ id: string }>; profiles: Array<{ name: string }> };
    expect(presets.ok).toBe(true);
    expect(presets.presets.some((preset) => preset.id === 'voice-clean')).toBe(true);
    expect(presets.profiles.map((profile) => profile.name).sort()).toEqual(['music', 'sfx', 'voice']);

    await newProject();
    const { ffmpeg } = await resolveFfmpeg();
    const voice = join(root, 'voice.wav');
    const music = join(root, 'music.wav');
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'aevalsrc=0.05*sin(2*PI*440*t):d=2:s=22050[a];aevalsrc=0.6*sin(2*PI*440*t):d=2:s=22050[b];[a][b]concat=n=2:v=0:a=1',
          voice,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*220*t):d=4:s=22050', music],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    expect(await run(['track', dir, 'add', 'audio', '--name', 'Voice', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['track', dir, 'add', 'audio', '--name', 'Music', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string; kind: string; name: string }> };
    const audioTracks = doc.tracks.filter((track) => track.kind === 'audio');
    const voiceTrack = audioTracks.find((track) => track.name === 'Voice')!;
    const musicTrack = audioTracks.find((track) => track.name === 'Music')!;
    expect(await run(['add', dir, '--asset', voice, '--track', voiceTrack.id, '--at', '0', '--duration', '4', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['add', dir, '--asset', music, '--track', musicTrack.id, '--at', '0', '--duration', '4', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const placed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string; clips: Array<{ id: string }> }> };
    const voiceClipId = placed.tracks.find((track) => track.id === voiceTrack.id)!.clips[0]!.id;
    const musicClipId = placed.tracks.find((track) => track.id === musicTrack.id)!.clips[0]!.id;

    const applied: Lines = { out: [], err: [] };
    expect(await run(['audio-fx', 'apply', dir, 'voice-clean', '--clip', voiceClipId, '--profile', 'voice', '--json'], makeIo(applied))).toBe(0);
    const appliedResult = JSON.parse(applied.out.at(-1)!) as { ok: boolean; preset: string; clipIds: string[] };
    expect(appliedResult.ok).toBe(true);
    expect(appliedResult.clipIds).toEqual([voiceClipId]);

    const carved: Lines = { out: [], err: [] };
    expect(await run(['carve', dir, '--voice', voiceTrack.id, '--music', musicTrack.id, '--amount', '14', '--json'], makeIo(carved))).toBe(0);
    const carvedResult = JSON.parse(carved.out.at(-1)!) as { ok: boolean; clipIds: string[]; duck: { by: string; amount: number } };
    expect(carvedResult.clipIds).toEqual([musicClipId]);
    expect(carvedResult.duck).toMatchObject({ by: voiceTrack.id, amount: 14 });

    const levelled: Lines = { out: [], err: [] };
    expect(await run(['leveller', dir, '--clip', voiceClipId, '--strength', '0.5', '--json'], makeIo(levelled))).toBe(0);
    const levelledResult = JSON.parse(levelled.out.at(-1)!) as { ok: boolean; applied: boolean; points: number; summary: string };
    expect(levelledResult.ok).toBe(true);
    expect(levelledResult.applied).toBe(true);
    expect(levelledResult.points).toBeGreaterThan(3);
    expect(levelledResult.summary).toContain('lifting');

    const sections: Lines = { out: [], err: [] };
    expect(await run(['sections', dir, '--file', voice, '--min-length', '1', '--no-snap', '--json'], makeIo(sections))).toBe(0);
    const sectionsResult = JSON.parse(sections.out.at(-1)!) as { ok: boolean; spans: Array<{ label: string }> };
    expect(sectionsResult.ok).toBe(true);
    expect(sectionsResult.spans.length).toBeGreaterThanOrEqual(1);

    const analyzed: Lines = { out: [], err: [] };
    expect(await run(['audio-analyze', dir, '--file', voice, '--json'], makeIo(analyzed))).toBe(0);
    const analyzedResult = JSON.parse(analyzed.out.at(-1)!) as { ok: boolean; loudness: { peakDb: number }; sections: unknown[] };
    expect(analyzedResult.ok).toBe(true);
    expect(analyzedResult.loudness.peakDb).toBeLessThan(0);
  }, 60_000);

  it('renders a batch of rows, resumes it and distributes a render through the queue', async () => {
    await newProject();
    expect(await run(['text', dir, '--text', 'Hello {{name}}', '--at', '0', '--duration', '1', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const rows = join(root, 'rows.json');
    await writeFile(rows, JSON.stringify([{ name: 'Ada' }, { name: 'Grace' }]), 'utf8');
    const batched: Lines = { out: [], err: [] };
    expect(await run(['batch', dir, '--rows', rows, '--out', 'renders/{index}-{name}.mp4', '--format', 'h264', '--json'], makeIo(batched))).toBe(0);
    const manifest = JSON.parse(batched.out.at(-1)!) as {
      ok: boolean;
      completed: number;
      failed: number;
      rows: Array<{ status: string; outputPath: string }>;
    };
    expect(manifest.ok).toBe(true);
    expect(manifest.completed).toBe(2);
    expect(manifest.failed).toBe(0);
    expect(manifest.rows.map((row) => row.status)).toEqual(['completed', 'completed']);
    expect((await stat(manifest.rows[0]!.outputPath)).size).toBeGreaterThan(500);

    const resumed: Lines = { out: [], err: [] };
    expect(await run(['batch', dir, '--rows', rows, '--out', 'renders/{index}-{name}.mp4', '--format', 'h264', '--resume', '--json'], makeIo(resumed))).toBe(0);
    const resumedManifest = JSON.parse(resumed.out.at(-1)!) as { skipped: number; completed: number };
    expect(resumedManifest.skipped).toBe(2);
    expect(resumedManifest.completed).toBe(0);

    const distributed: Lines = { out: [], err: [] };
    expect(await run(['distribute', dir, '-o', 'dist/out.mp4', '--queue', 'dist/queue', '--chunks', '2', '--format', 'h264', '--local', '--json'], makeIo(distributed))).toBe(0);
    const distResult = JSON.parse(distributed.out.at(-1)!) as { ok: boolean; chunks: number; outPath: string; results: Array<{ ok: boolean }> };
    expect(distResult.ok).toBe(true);
    expect(distResult.chunks).toBe(2);
    expect(distResult.results.every((entry) => entry.ok)).toBe(true);
    expect((await stat(distResult.outPath)).size).toBeGreaterThan(500);

    const queue = join(root, 'wq');
    await mkdir(queue, { recursive: true });
    await writeFile(
      join(queue, 'job-1.job.json'),
      JSON.stringify({ id: 'job-1', projectDir: dir, outPath: join(root, 'worker.mp4'), range: { start: 0, end: 1 }, format: 'h264', createdAt: new Date().toISOString() }),
      'utf8',
    );
    const worked: Lines = { out: [], err: [] };
    expect(await run(['worker', '--queue', queue, '--max-jobs', '1', '--json'], makeIo(worked))).toBe(0);
    const workerResult = JSON.parse(worked.out.at(-1)!) as { ok: boolean; results: Array<{ ok: boolean; id: string }> };
    expect(workerResult.ok).toBe(true);
    expect(workerResult.results[0]).toMatchObject({ id: 'job-1', ok: true });
    expect((await stat(join(root, 'worker.mp4'))).size).toBeGreaterThan(500);
  }, 120_000);

  it('refuses malformed selective JSON before touching the project', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--selective', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--selective must be JSON');
  });

  it('sets frame bars inline and from a file and clears them with zeros', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const bars = JSON.stringify({ top: 0.12, bottom: 0.12, color: '#FFFFFF' });
    expect(await run(['set', dir, 'clip', clipId, '--bars', bars, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const barred = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ bars: { top: number; right: number; bottom: number; left: number; color: string } }> }>;
    };
    expect(barred.tracks[0]!.clips[0]!.bars).toEqual({ top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' });

    const file = join(dir, 'bars.json');
    await writeFile(file, JSON.stringify({ left: 0.1, right: 0.1 }), 'utf8');
    expect(await run(['set', dir, 'clip', clipId, '--bars-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const replaced = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ bars: { top: number; right: number; bottom: number; left: number; color: string } }> }>;
    };
    expect(replaced.tracks[0]!.clips[0]!.bars).toEqual({ top: 0, right: 0.1, bottom: 0, left: 0.1, color: '#000000' });

    expect(
      await run(['set', dir, 'clip', clipId, '--bars', JSON.stringify({ top: 0, right: 0, bottom: 0, left: 0 }), '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ bars: { top: number; right: number; bottom: number; left: number; color: string } }> }>;
    };
    expect(cleared.tracks[0]!.clips[0]!.bars).toEqual({ top: 0, right: 0, bottom: 0, left: 0, color: '#000000' });
  });

  it('sets and clears above-text layering on a clip', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const above: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--above-text', '--json'], makeIo(above))).toBe(0);
    const on = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ aboveText: boolean }> }>;
    };
    expect(on.tracks[0]!.clips[0]!.aboveText).toBe(true);
    expect(JSON.parse(above.out.at(-1)!)).toMatchObject({ ok: true });

    const under: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--no-above-text', '--json'], makeIo(under))).toBe(0);
    const off = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ aboveText: boolean }> }>;
    };
    expect(off.tracks[0]!.clips[0]!.aboveText).toBe(false);
  });

  it('places a null object, parents clips to it, clears the parent and refuses cycles', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(CLI_VERBS.null?.ops).toEqual(['clip.add', 'track.add']);
    expect(CLI_VERBS.null?.usage).toContain('--rotation');
    type Doc = {
      tracks: Array<{
        id: string;
        kind: string;
        clips: Array<{ id: string; nullObject: boolean; assetId: string | null; parentId: string | null; x: number; rotation: number }>;
      }>;
    };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const placed: Lines = { out: [], err: [] };
    expect(await run(['null', dir, '--at', '0', '--duration', '2', '--x', '0.3', '--rotation', '15', '--json'], makeIo(placed))).toBe(0);
    const doc = await read();
    const controller = doc.tracks[0]!.clips.find((clip) => clip.nullObject)!;
    expect(controller).toBeTruthy();
    expect(controller).toMatchObject({ assetId: null, x: 0.3, rotation: 15 });
    const nullId = controller.id;

    expect(await run(['set', dir, 'clip', clipId, '--parent', nullId, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.parentId).toBe(nullId);

    const cycle: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', nullId, '--parent', clipId], makeIo(cycle))).toBe(1);
    expect(cycle.err.join('\n')).toContain('cycle');

    expect(await run(['set', dir, 'clip', clipId, '--parent', 'none'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.parentId).toBeNull();

    expect(await run(['set', dir, 'clip', nullId, '--no-null'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === nullId)!.nullObject).toBe(false);
    expect(await run(['set', dir, 'clip', nullId, '--null'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === nullId)!.nullObject).toBe(true);
  });

  it('adds a vector shape layer, replaces its shapes and shows them', async () => {
    await newProject();
    expect(CLI_VERBS.shape?.ops).toEqual(['clip.add', 'clip.setShape', 'track.add']);
    expect(CLI_VERBS.shape?.usage).toContain('--kind rect|ellipse|polygon|path');
    type Doc = {
      tracks: Array<{
        id: string;
        kind: string;
        clips: Array<{
          id: string;
          assetId: string | null;
          shape: { shapes: Array<{ kind: string; operators: Array<{ kind: string }> }> } | null;
        }>;
      }>;
    };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const added: Lines = { out: [], err: [] };
    expect(await run(['shape', dir, 'add', '--kind', 'ellipse', '--at', '1', '--duration', '2', '--json'], makeIo(added))).toBe(0);
    const doc = await read();
    const clip = doc.tracks.flatMap((track) => track.clips).find((candidate) => candidate.shape !== null)!;
    expect(clip.assetId).toBeNull();
    expect(clip.shape!.shapes[0]!.kind).toBe('ellipse');
    const clipId = clip.id;

    const layer = JSON.stringify({
      shapes: [
        {
          kind: 'rect',
          center: { x: 0.5, y: 0.5 },
          size: { w: 0.4, h: 0.4 },
          fill: { enabled: true, color: '#00FF00', opacity: 1, gradient: null },
          operators: [{ kind: 'repeater', copies: 3, offsetX: 0.2, offsetY: 0, rotation: 0, scale: 1, opacity: 1 }],
        },
      ],
    });
    expect(await run(['shape', dir, 'set', clipId, '--shape', layer], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId)!.shape!.shapes[0]!.kind).toBe('rect');

    const shown: Lines = { out: [], err: [] };
    expect(await run(['shape', dir, 'show', clipId], makeIo(shown))).toBe(0);
    const printed = JSON.parse(shown.out.join('\n')) as { shapes: Array<{ kind: string; operators: Array<{ kind: string }> }> };
    expect(printed.shapes[0]!.kind).toBe('rect');
    expect(printed.shapes[0]!.operators[0]!.kind).toBe('repeater');

    const bad: Lines = { out: [], err: [] };
    expect(await run(['shape', dir, 'set', clipId, '--shape', '{"shapes":[{"kind":"rect","center":{"x":0.5,"y":0.5}}]}'], makeIo(bad))).toBe(1);
    expect(bad.err.join('\n')).toContain('ERROR INVALID_ARGS');

    const media = await placeFixture('0', '1');
    const notShape: Lines = { out: [], err: [] };
    expect(await run(['shape', dir, 'set', media, '--shape', layer], makeIo(notShape))).toBe(1);
    expect(notShape.err.join('\n')).toContain('NOT_SHAPE_CLIP');
    expect(await run(['shape', dir, 'add', '--kind', 'star'], makeIo({ out: [], err: [] }))).toBe(2);
  });

  it('adds, lists, updates and removes a property link', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(CLI_VERBS.link?.ops).toEqual(['link.add', 'link.update', 'link.remove']);
    expect(CLI_VERBS.link?.usage).toContain('--target clip:<clipId>:<property>');
    type Doc = { links: Array<{ id: string; enabled: boolean; source: { kind: string }; map: { scale: number } }> };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const added: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:x`, '--source', '{"kind":"wiggle","frequency":2}', '--id', 'lnk_w', '--json'], makeIo(added))).toBe(0);
    const doc = await read();
    expect(doc.links).toHaveLength(1);
    expect(doc.links[0]).toMatchObject({ id: 'lnk_w', enabled: true, source: { kind: 'wiggle' }, map: { scale: 1 } });

    const listed: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain('lnk_w: ' + clipId + '.x ← wiggle 2Hz ±0.05 seed 1');

    expect(await run(['link', dir, 'update', 'lnk_w', '--source', '{"kind":"ramp","from":0.2,"to":0.8,"start":0,"end":2}', '--map', '{"scale":1,"offset":0.1}', '--disabled', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const updated = (await read()).links[0]!;
    expect(updated.enabled).toBe(false);
    expect(updated.source.kind).toBe('ramp');
    expect(updated.map.scale).toBe(1);

    const badTarget: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'add', '--target', 'nope', '--source', '{"kind":"wiggle"}'], makeIo(badTarget))).toBe(2);
    expect(badTarget.err.join('\n')).toContain('--target must be');
    const badSource: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:x`, '--source', 'not-json'], makeIo(badSource))).toBe(2);
    expect(badSource.err.join('\n')).toContain('--source must be JSON');
    const dup: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:x`, '--source', '{"kind":"oscillate"}'], makeIo(dup))).toBe(1);
    expect(dup.err.join('\n')).toContain('already has a link');

    expect(await run(['link', dir, 'rm', 'lnk_w', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).links).toEqual([]);
    const missing: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'rm', 'lnk_w'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('No link lnk_w');
  });

  it('stores, lists and removes data series and links counter and data sources', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(CLI_VERBS.data?.ops).toEqual(['data.set', 'data.remove']);
    type Doc = { data: Array<{ key: string; values: number[] }>; links: Array<{ id: string; source: { kind: string } }> };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const set: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'set', 'levels', '[0.2, 0.8, 0.5, 1]'], makeIo(set))).toBe(0);
    expect(set.out.join('\n')).toContain('Stored data series levels (4 values).');
    expect((await read()).data).toEqual([{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }]);
    const listed: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain('levels: [0.2, 0.8, 0.5, 1]');

    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:opacity`, '--source', '{"kind":"data","key":"levels","hold":0.5}', '--id', 'lnk_d', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:scale`, '--source', '{"kind":"counter","from":0,"to":100,"start":0,"end":2,"step":10}', '--id', 'lnk_c', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const links: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'list'], makeIo(links))).toBe(0);
    expect(links.out.join('\n')).toContain('lnk_d: ' + clipId + '.opacity ← data levels hold 0.5s loop');
    expect(links.out.join('\n')).toContain('lnk_c: ' + clipId + '.scale ← counter 0→100 0→2s step 10');

    const busy: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'rm', 'levels'], makeIo(busy))).toBe(1);
    expect(busy.err.join('\n')).toContain('read by 1 link');
    const missing: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'rm', 'nope'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('not in this project');
    const badLink: Lines = { out: [], err: [] };
    expect(await run(['link', dir, 'add', '--target', `clip:${clipId}:x`, '--source', '{"kind":"data","key":"missing"}'], makeIo(badLink))).toBe(1);
    expect(badLink.err.join('\n')).toContain('not in the project data table');
    const badJson: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'set', 'levels', 'nope'], makeIo(badJson))).toBe(2);
    expect(badJson.err.join('\n')).toContain('JSON array of numbers');
    const noKey: Lines = { out: [], err: [] };
    expect(await run(['data', dir, 'set'], makeIo(noKey))).toBe(2);
    expect(noKey.err.join('\n')).toContain('data set needs a key');

    expect(await run(['link', dir, 'rm', 'lnk_d', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['data', dir, 'rm', 'levels'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).data).toEqual([]);
  });

  it('creates a layer group, updates it, assigns clips and removes it', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(CLI_VERBS.group?.ops).toEqual(['group.add', 'group.update', 'group.assign', 'group.remove']);
    expect(CLI_VERBS.group?.usage).toContain('--collapsed');
    type Doc = {
      groups: Array<{ id: string; name: string; collapsed: boolean; x: number; opacity: number; look: string; motion: string; keyframes: { x?: unknown[] } }>;
      tracks: Array<{ clips: Array<{ id: string; groupId: string | null }> }>;
    };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const added: Lines = { out: [], err: [] };
    expect(await run(['group', dir, 'add', '--name', 'Rig', '--clips', clipId, '--json'], makeIo(added))).toBe(0);
    const doc = await read();
    expect(doc.groups).toHaveLength(1);
    const group = doc.groups[0]!;
    expect(group).toMatchObject({ name: 'Rig', collapsed: false, x: 0.5, opacity: 1, look: 'none', motion: 'none' });
    expect(doc.tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBe(group.id);

    const listed: Lines = { out: [], err: [] };
    expect(await run(['group', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain('Rig');
    expect(listed.out.join('\n')).toContain('1 clip(s)');

    expect(
      await run(
        ['group', dir, 'update', group.id, '--name', 'Hero rig', '--x', '0.3', '--opacity', '0.5', '--look', 'warm', '--motion', 'pan-right', '--collapsed', '--keyframes', '{"x":[{"at":0,"value":0.3},{"at":2,"value":0.7}]}', '--json'],
        makeIo({ out: [], err: [] }),
      ),
    ).toBe(0);
    const updated = (await read()).groups[0]!;
    expect(updated).toMatchObject({ name: 'Hero rig', collapsed: true, x: 0.3, opacity: 0.5, look: 'warm', motion: 'pan-right' });
    expect(updated.keyframes.x).toHaveLength(2);

    expect(await run(['set', dir, 'clip', clipId, '--group', 'none', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBeNull();
    expect(await run(['set', dir, 'clip', clipId, '--group', group.id, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBe(group.id);

    expect(await run(['group', dir, 'assign', 'none', clipId, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBeNull();
    expect(await run(['group', dir, 'assign', group.id, clipId, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBe(group.id);

    const badGroup: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--group', 'grp_nope'], makeIo(badGroup))).toBe(1);
    expect(badGroup.err.join('\n')).toContain('was not found');
    const badUpdate: Lines = { out: [], err: [] };
    expect(await run(['group', dir, 'update', 'grp_nope', '--x', '0.4'], makeIo(badUpdate))).toBe(1);
    expect(badUpdate.err.join('\n')).toContain('was not found');
    const noFlags: Lines = { out: [], err: [] };
    expect(await run(['group', dir, 'update', group.id], makeIo(noFlags))).toBe(2);
    expect(noFlags.err.join('\n')).toContain('group update needs one of');

    expect(await run(['group', dir, 'rm', group.id, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const removed = await read();
    expect(removed.groups).toEqual([]);
    expect(removed.tracks[0]!.clips.find((clip) => clip.id === clipId)!.groupId).toBeNull();
  });

  it('places an adjustment layer, grades it, bypasses it and refuses bad targets', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(CLI_VERBS.adjust?.ops).toEqual(['clip.add', 'track.add']);
    expect(CLI_VERBS.adjust?.usage).toContain('--above-text');
    type Doc = {
      tracks: Array<{
        id: string;
        kind: string;
        clips: Array<{
          id: string;
          adjustment: boolean;
          assetId: string | null;
          start: number;
          duration: number;
          grade: { exposure: number };
          invert: number;
          aboveText: boolean;
        }>;
      }>;
    };
    const read = async () => JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;

    const placed: Lines = { out: [], err: [] };
    expect(await run(['adjust', dir, '--at', '0', '--duration', '0.5', '--above-text', '--json'], makeIo(placed))).toBe(0);
    const doc = await read();
    const adj = doc.tracks[0]!.clips.find((clip) => clip.adjustment)!;
    expect(adj).toBeTruthy();
    expect(adj).toMatchObject({ assetId: null, start: 0, duration: 0.5, aboveText: true });
    const adjustId = adj.id;

    expect(
      await run(['set', dir, 'clip', adjustId, '--grade', '{"exposure":0.5}', '--invert', '0.5', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const styled = (await read()).tracks[0]!.clips.find((clip) => clip.id === adjustId)!;
    expect(styled.grade.exposure).toBe(0.5);
    expect(styled.invert).toBe(0.5);

    expect(await run(['set', dir, 'clip', adjustId, '--no-adjustment'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === adjustId)!.adjustment).toBe(false);
    expect(await run(['set', dir, 'clip', adjustId, '--adjustment'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await read()).tracks[0]!.clips.find((clip) => clip.id === adjustId)!.adjustment).toBe(true);

    const notEmpty: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--adjustment'], makeIo(notEmpty))).toBe(1);
    expect(notEmpty.err.join('\n')).toContain('no media');

    expect(await run(['track', dir, 'add', 'caption', '--name', 'Titles', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const caption = (await read()).tracks.find((track) => track.kind === 'caption')!;
    const wrongTrack: Lines = { out: [], err: [] };
    expect(await run(['adjust', dir, '--track', caption.id], makeIo(wrongTrack))).toBe(1);
    expect(wrongTrack.err.join('\n')).toContain('video track');

    const badAt: Lines = { out: [], err: [] };
    expect(await run(['adjust', dir, '--at', 'soon'], makeIo(badAt))).toBe(2);
    const none: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', adjustId], makeIo(none))).toBe(2);
    expect(none.err.join('\n')).toContain('--adjustment or --no-adjustment');
  });

  it('sets clip masks inline and from a file and clears them with an empty list', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    type Doc = {
      tracks: Array<{
        clips: Array<{ masks: Array<{ x: number; y: number; width: number; height: number; mode: string; color: string; strength: number }> }>;
      }>;
    };
    const masks = JSON.stringify([{ x: 0.6, y: 0.8, width: 0.4, height: 0.15, mode: 'paint', color: '#112233', strength: 20 }]);
    expect(await run(['set', dir, 'clip', clipId, '--masks', masks, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const painted = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(painted.tracks[0]!.clips[0]!.masks).toEqual([
      { x: 0.6, y: 0.8, width: 0.4, height: 0.15, mode: 'paint', color: '#112233', strength: 20 },
    ]);

    const file = join(dir, 'masks.json');
    await writeFile(file, JSON.stringify([{ x: 0, y: 0, width: 0.5, height: 0.5 }]), 'utf8');
    expect(await run(['set', dir, 'clip', clipId, '--masks-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const blurred = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(blurred.tracks[0]!.clips[0]!.masks).toEqual([
      { x: 0, y: 0, width: 0.5, height: 0.5, mode: 'blur', color: '#000000', strength: 12 },
    ]);

    expect(await run(['set', dir, 'clip', clipId, '--masks', '[]', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(cleared.tracks[0]!.clips[0]!.masks).toEqual([]);
  });

  it('refuses malformed masks JSON, both mask flags and out-of-bounds regions', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--masks', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--masks must be JSON');

    const file = join(dir, 'masks.json');
    await writeFile(file, JSON.stringify([]), 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--masks', '[]', '--masks-file', file], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('either --masks or --masks-file');

    const bad: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--masks', '[{"x":0.8,"y":0,"width":0.4,"height":0.2}]', '--json'], makeIo(bad))).toBe(1);
    expect(JSON.parse(bad.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('sets shape masks inline and from a file and clears them with an empty list', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    type Shape = { shape: string; mode: string; color: string; invert: boolean; feather: number; opacity: number; blurRadius: number; keyframes: unknown[] };
    type Doc = { tracks: Array<{ clips: Array<{ mask: Shape[] }> }> };
    const inline = JSON.stringify([
      { shape: 'ellipse', points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }], mode: 'blur', feather: 0.1, blurRadius: 24 },
    ]);
    expect(await run(['set', dir, 'clip', clipId, '--mask', inline, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const blurred = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(blurred.tracks[0]!.clips[0]!.mask).toHaveLength(1);
    expect(blurred.tracks[0]!.clips[0]!.mask[0]).toMatchObject({
      shape: 'ellipse',
      mode: 'blur',
      feather: 0.1,
      blurRadius: 24,
      invert: false,
      opacity: 1,
      color: '#000000',
    });

    const file = join(dir, 'mask.json');
    await writeFile(
      file,
      JSON.stringify([
        {
          shape: 'polygon',
          points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.1 }, { x: 0.3, y: 0.6 }],
          mode: 'paint',
          color: '#ffcc00',
          keyframes: [
            { at: 0, points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.1 }, { x: 0.3, y: 0.6 }] },
            { at: 1, points: [{ x: 0.2, y: 0.2 }, { x: 0.7, y: 0.2 }, { x: 0.4, y: 0.7 }] },
          ],
        },
      ]),
      'utf8',
    );
    expect(await run(['set', dir, 'clip', clipId, '--mask-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const painted = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(painted.tracks[0]!.clips[0]!.mask[0]).toMatchObject({
      shape: 'polygon',
      mode: 'paint',
      color: '#ffcc00',
      feather: 0.04,
      invert: false,
      opacity: 1,
    });
    expect(painted.tracks[0]!.clips[0]!.mask[0]!.keyframes).toHaveLength(2);

    const inpaint = JSON.stringify([
      { shape: 'rect', points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }], mode: 'inpaint', inpaintRadius: 0.3 },
    ]);
    expect(await run(['set', dir, 'clip', clipId, '--mask', inpaint, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const filled = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(filled.tracks[0]!.clips[0]!.mask[0]).toMatchObject({ shape: 'rect', mode: 'inpaint', inpaintRadius: 0.3 });

    expect(await run(['set', dir, 'clip', clipId, '--mask', '[]', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(cleared.tracks[0]!.clips[0]!.mask).toEqual([]);
  });

  it('refuses malformed shape mask JSON, both mask flags and bad geometry', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--mask', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--mask must be JSON');

    const file = join(dir, 'mask.json');
    await writeFile(file, JSON.stringify([]), 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--mask', '[]', '--mask-file', file], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('either --mask or --mask-file');

    const bad: Lines = { out: [], err: [] };
    expect(
      await run(
        ['set', dir, 'clip', clipId, '--mask', '[{"shape":"ellipse","points":[{"x":0.3,"y":0.3},{"x":0.4,"y":0.4},{"x":0.7,"y":0.7}]}]', '--json'],
        makeIo(bad),
      ),
    ).toBe(1);
    expect(JSON.parse(bad.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  });

  it('refuses malformed bars JSON and passing both --bars and --bars-file', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--bars', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--bars must be JSON');

    const file = join(dir, 'bars.json');
    await writeFile(file, JSON.stringify({ top: 0.1 }), 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--bars', '{"top":0.1}', '--bars-file', file], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('either --bars or --bars-file');
  });

  it('sets an advanced grade inline and from a file, and resets it with null', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    type Doc = { tracks: Array<{ clips: Array<{ grade: { exposure: number; vibrance: number; effects: { vignette: number; glowRadius: number } } }> }> };
    expect(
      await run(['set', dir, 'clip', clipId, '--grade', '{"exposure":0.5,"effects":{"vignette":0.4}}', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const first = (JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc).tracks[0]!.clips[0]!.grade;
    expect(first.exposure).toBe(0.5);
    expect(first.effects.vignette).toBe(0.4);

    const file = join(dir, 'grade.json');
    await writeFile(file, JSON.stringify({ vibrance: 0.3, effects: { glowRadius: 20 } }), 'utf8');
    expect(await run(['set', dir, 'clip', clipId, '--grade-file', file, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const merged = (JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc).tracks[0]!.clips[0]!.grade;
    expect(merged.exposure).toBe(0.5);
    expect(merged.vibrance).toBe(0.3);
    expect(merged.effects).toMatchObject({ vignette: 0.4, glowRadius: 20 });

    expect(await run(['set', dir, 'clip', clipId, '--grade', 'null', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const reset = (JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc).tracks[0]!.clips[0]!.grade;
    expect(reset).toMatchObject({ exposure: 0, vibrance: 0, effects: { vignette: 0, glowRadius: 12 } });
  });

  it('refuses malformed grade JSON and passing both --grade and --grade-file', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--grade', 'not json'], makeIo(lines))).toBe(2);
    expect(lines.err.join('\n')).toContain('--grade must be JSON');

    const file = join(dir, 'grade.json');
    await writeFile(file, '{"exposure":0.2}', 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--grade', '{"exposure":0.1}', '--grade-file', file], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('either --grade or --grade-file');
  });

  it('refuses an edit on a locked track with the operation code', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const trackId = (JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ id: string }> }).tracks[0]!.id;
    expect(await run(['set', dir, 'track', trackId, '--locked'], makeIo({ out: [], err: [] }))).toBe(0);
    const lines: Lines = { out: [], err: [] };
    expect(await run(['mv', dir, '--clip', clipId, '--to', '1', '--json'], makeIo(lines))).toBe(1);
    expect(JSON.parse(lines.out.at(-1)!)).toMatchObject({ ok: false, code: 'TRACK_LOCKED' });
  });

  it('duplicates a clip after itself', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    expect(await run(['dup', dir, clipId, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await statusJson()).project.clips).toBe(2);
  });

  it('removes an asset only when forced or unused', async () => {
    await newProject();
    await placeFixture('0', '2');
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { assets: Array<{ id: string }> };
    const assetId = document.assets[0]!.id;
    const refused: Lines = { out: [], err: [] };
    expect(await run(['asset', dir, 'rm', assetId, '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'ASSET_IN_USE' });
    expect(await run(['asset', dir, 'rm', assetId, '--force', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect((await statusJson()).project.clips).toBe(0);
  });

  it('renders at a preset', async () => {
    await newProject();
    await placeFixture('0', '2');
    const out = join(root, 'vertical.mp4');
    expect(await run(['render', dir, '-o', out, '--preset', 'vertical-1080', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const probe = await probeMedia(out);
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 1080, height: 1920 });
  });

  it('renders at the 1440x1600 portrait preset', async () => {
    await newProject();
    await placeFixture('0', '2');
    const out = join(root, 'portrait.mp4');
    expect(await run(['render', dir, '-o', out, '--preset', 'portrait-1440', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const probe = await probeMedia(out);
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 1440, height: 1600 });
  });

  it('renders a ProRes MOV and a PNG frame folder with --format and refuses an unknown format', async () => {
    await newProject();
    await placeFixture('0', '2');
    const mov = join(root, 'deliver.mov');
    expect(await run(['render', dir, '-o', mov, '--format', 'prores', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const probe = await probeMedia(mov);
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 320, height: 180 });

    const frames = join(root, 'frames');
    const pngLines: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', frames, '--format', 'png', '--json'], makeIo(pngLines))).toBe(0);
    const files = (await readdir(frames)).filter((name) => name.endsWith('.png')).sort();
    expect(files.length).toBe(20);
    expect(files[0]).toBe('frame-000001.png');
    expect(JSON.parse(pngLines.out.at(-1)!)).toMatchObject({ ok: true });

    const unknown: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'bad.mp4'), '--format', 'vp8', '--json'], makeIo(unknown))).toBe(2);
    expect(unknown.err.join('\n')).toContain('unknown format "vp8"; use h264, h265, av1, prores, prores4444, dnxhr, webm, hls, gif, png, exr, tiff, targa, jpeg');
  }, 120_000);

  it('applies an output module template, crop, resize and 3:2 pulldown on render', async () => {
    await newProject();
    await placeFixture('0', '2');
    const frames = join(root, 'rank3-frames');
    const lines: Lines = { out: [], err: [] };
    expect(
      await run(
        ['render', dir, '-o', frames, '--template', 'frames-png', '--crop', '0,0,160,90', '--resize', '160x90', '--no-cache', '--json'],
        makeIo(lines),
      ),
    ).toBe(0);
    const files = (await readdir(frames)).filter((name) => name.endsWith('.png')).sort();
    expect(files.length).toBe(20);
    const frame = await probeMedia(join(frames, files[0]!));
    expect({ width: frame.width, height: frame.height }).toEqual({ width: 160, height: 90 });

    const pulldownDir = join(root, 'pulldown');
    expect(await run(['new', pulldownDir, '--size', '320x180', '--fps', '24'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['add', pulldownDir, '--asset', fixture, '--at', '0', '--duration', '1', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const pulldownOut = join(root, 'pulldown.mp4');
    expect(
      await run(['render', pulldownDir, '-o', pulldownOut, '--fields', 'upper', '--pulldown', 'wwssw', '--no-cache', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const pulldownProbe = await probeMedia(pulldownOut);
    expect(pulldownProbe.fps).toBe(30);
    expect(pulldownProbe.duration ?? 0).toBeCloseTo(1, 1);

    const badTemplate: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'x.png'), '--template', 'web-vp8', '--json'], makeIo(badTemplate))).toBe(2);
    expect(badTemplate.err.join('\n')).toContain('unknown export template "web-vp8"');
    const badCrop: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'x.mp4'), '--crop', '10,10', '--json'], makeIo(badCrop))).toBe(2);
    expect(badCrop.err.join('\n')).toContain('--crop must be x,y,width,height in pixels');
    const badPulldown: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', join(root, 'x.mp4'), '--pulldown', 'wwssw', '--json'], makeIo(badPulldown))).toBe(1);
    expect(badPulldown.out.at(-1)!).toContain('3:2 pulldown needs field rendering');
    const overrideOut = join(root, 'override.mp4');
    expect(
      await run(['render', dir, '-o', overrideOut, '--template', 'master-prores4444-alpha', '--format', 'h264', '--no-cache', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
  }, 180_000);

  it('renders alpha-channel ProRes 4444, WebM and PNG with --alpha and starts a transparent project with --transparent', async () => {
    const clearDir = join(root, 'clear');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['new', clearDir, '--size', '320x180', '--fps', '10', '--transparent', '--json'], makeIo(lines))).toBe(0);
    const created = JSON.parse(await readFile(join(clearDir, 'project.json'), 'utf8')) as { transparentBackground: boolean };
    expect(created.transparentBackground).toBe(true);
    expect(await run(['add', clearDir, '--asset', fixture, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const pixFmt = (file: string): Promise<string> =>
      new Promise((resolve, reject) => {
        execFile(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', file],
          (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim())),
        );
      });
    const mov = join(root, 'alpha.mov');
    expect(await run(['render', clearDir, '-o', mov, '--format', 'prores4444', '--alpha', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await pixFmt(mov)).toBe('yuva444p12le');
    const webm = join(root, 'alpha.webm');
    expect(await run(['render', clearDir, '-o', webm, '--format', 'webm', '--alpha', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await pixFmt(webm)).toBe('yuv420p');
    const frames = join(root, 'alpha-frames');
    expect(await run(['render', clearDir, '-o', frames, '--format', 'png', '--alpha', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const files = (await readdir(frames)).filter((name) => name.endsWith('.png')).sort();
    expect(await pixFmt(join(frames, files[0]!))).toBe('rgba');
    const still = join(root, 'alpha-still.png');
    expect(await run(['still', clearDir, '--at', '0.5', '-o', still, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await pixFmt(still)).toBe('rgba');
    const refused: Lines = { out: [], err: [] };
    expect(await run(['render', clearDir, '-o', join(root, 'bad.mp4'), '--format', 'h264', '--alpha', '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    expect(refused.out.at(-1)!).toContain('Format h264 has no alpha channel; use prores4444, webm, png, exr, tiff, targa.');
  }, 120_000);

  it('sets managed colour with the color verb and new --color-working/--color-output/--float, and renders float and HDR outputs', async () => {
    const colourDir = join(root, 'colour');
    const lines: Lines = { out: [], err: [] };
    expect(
      await run(['new', colourDir, '--size', '320x180', '--fps', '10', '--color-working', 'acescg', '--color-output', 'hdr10', '--float', '--json'], makeIo(lines)),
    ).toBe(0);
    const created = JSON.parse(await readFile(join(colourDir, 'project.json'), 'utf8')) as { color: { workingSpace: string; output: string; float: boolean } };
    expect(created.color).toMatchObject({ workingSpace: 'acescg', output: 'hdr10', float: true });
    expect(await run(['add', colourDir, '--asset', fixture, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const pixFmt = (file: string): Promise<string> =>
      new Promise((resolve, reject) => {
        execFile(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', file],
          (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim())),
        );
      });
    const show: Lines = { out: [], err: [] };
    expect(await run(['color', colourDir, 'show'], makeIo(show))).toBe(0);
    expect(show.out.join('\n')).toContain('color: working acescg → output hdr10, float, MaxCLL 1000/400');
    const still = join(root, 'colour-still.png');
    expect(await run(['still', colourDir, '--at', '0.5', '-o', still, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await pixFmt(still)).toBe('rgb48be');
    const set: Lines = { out: [], err: [] };
    expect(await run(['color', colourDir, '--working', 'rec2020', '--output', 'rec709', '--no-float', '--max-cll', '2000', '--json'], makeIo(set))).toBe(0);
    const updated = JSON.parse(await readFile(join(colourDir, 'project.json'), 'utf8')) as {
      color: { workingSpace: string; output: string; float: boolean; hdr: { maxCll: number } };
    };
    expect(updated.color).toMatchObject({ workingSpace: 'rec2020', output: 'rec709', float: false });
    expect(updated.color.hdr.maxCll).toBe(2000);
    const plain = join(root, 'colour-plain.png');
    expect(await run(['still', colourDir, '--at', '0.5', '-o', plain, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await pixFmt(plain)).toBe('rgb24');
    const bad: Lines = { out: [], err: [] };
    expect(await run(['color', colourDir, '--output', 'dolby'], makeIo(bad))).toBe(2);
    expect(bad.err.join('\n')).toContain('--output must be one of');
    expect(await run(['color', colourDir, '--output', 'hdr10', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const refused: Lines = { out: [], err: [] };
    expect(await run(['render', colourDir, '-o', join(root, 'hdr-h264.mp4'), '--format', 'h264', '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    expect(refused.out.at(-1)!).toContain('Output hdr10 needs a 10-bit or 16-bit format');
  }, 120_000);

  it('builds, lists and clears proxies and the render cache, and renders with workers and --no-cache', async () => {
    const proxyDir = join(root, 'proxy-cli');
    expect(await run(['new', proxyDir, '--size', '320x180', '--fps', '10', '--proxies', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const created = JSON.parse(await readFile(join(proxyDir, 'project.json'), 'utf8')) as { proxies: boolean };
    expect(created.proxies).toBe(true);
    expect(await run(['add', proxyDir, '--asset', fixture, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const build: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'build'], makeIo(build))).toBe(0);
    expect(build.out.join('\n')).toContain('Built 1 proxy');
    const show: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'show'], makeIo(show))).toBe(0);
    expect(show.out.join('\n')).toContain('ast_');
    const again: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'build'], makeIo(again))).toBe(0);
    expect(again.out.join('\n')).toContain('Built 0 proxies (1 reused)');
    const badProxy: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'shrink'], makeIo(badProxy))).toBe(2);
    expect(badProxy.err.join('\n')).toContain('proxy needs build, show or clear');
    const clearProxies: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'clear'], makeIo(clearProxies))).toBe(0);
    const empty: Lines = { out: [], err: [] };
    expect(await run(['proxy', proxyDir, 'show'], makeIo(empty))).toBe(0);
    expect(empty.out.join('\n')).toContain('No proxies.');

    const first = join(root, 'cache-a.mp4');
    const second = join(root, 'cache-b.mp4');
    expect(await run(['render', proxyDir, '-o', first, '--workers', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cached: Lines = { out: [], err: [] };
    expect(await run(['render', proxyDir, '-o', second], makeIo(cached))).toBe(0);
    expect(cached.out.join('\n')).toContain('(cached)');
    const stats: Lines = { out: [], err: [] };
    expect(await run(['cache', proxyDir, 'show'], makeIo(stats))).toBe(0);
    expect(stats.out.join('\n')).toContain('renders: 1');
    const fresh: Lines = { out: [], err: [] };
    expect(await run(['render', proxyDir, '-o', join(root, 'cache-c.mp4'), '--no-cache'], makeIo(fresh))).toBe(0);
    expect(fresh.out.join('\n')).not.toContain('(cached)');
    const still: Lines = { out: [], err: [] };
    expect(await run(['still', proxyDir, '--at', '0.5', '-o', join(root, 'cache-still.png'), '--json'], makeIo(still))).toBe(0);
    const stillAgain: Lines = { out: [], err: [] };
    expect(await run(['still', proxyDir, '--at', '0.5', '-o', join(root, 'cache-still-2.png')], makeIo(stillAgain))).toBe(0);
    expect(stillAgain.out.join('\n')).toContain('(cached)');
    const withStill: Lines = { out: [], err: [] };
    expect(await run(['cache', proxyDir, 'show'], makeIo(withStill))).toBe(0);
    expect(withStill.out.join('\n')).toContain('stills: 1');
    const cleared: Lines = { out: [], err: [] };
    expect(await run(['cache', proxyDir, 'clear'], makeIo(cleared))).toBe(0);
    const after: Lines = { out: [], err: [] };
    expect(await run(['cache', proxyDir, 'show'], makeIo(after))).toBe(0);
    expect(after.out.join('\n')).toContain('renders: 0');
    const badCache: Lines = { out: [], err: [] };
    expect(await run(['cache', proxyDir, 'wipe'], makeIo(badCache))).toBe(2);
    const badWorkers: Lines = { out: [], err: [] };
    expect(await run(['render', proxyDir, '-o', join(root, 'bad-workers.mp4'), '--workers', '9', '--json'], makeIo(badWorkers))).toBe(2);
    expect(badWorkers.err.join('\n')).toContain('Render workers must be a whole number from 1 to 8.');
  }, 120_000);

  it('lists plugin VFX, applies one with --plugin-effects and renders it through the plugin host', async () => {
    const source = join(root, 'vfx-plugin');
    await mkdir(source, { recursive: true });
    await writeFile(
      join(source, 'plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'acme.fx',
        name: 'Acme FX',
        version: '1.0.0',
        main: 'index.mjs',
        vfx: [
          {
            id: 'red-gain',
            title: 'Red gain',
            category: 'stylize',
            kind: 'ffmpeg',
            params: { gain: { type: 'number', default: 2, minimum: 0, maximum: 4 } },
            graph: "{in}format=gbrp,lutrgb=r='clip(val*{gain},0,255)':g='val':b='val',format=rgba{out}",
          },
        ],
      }),
    );
    await writeFile(join(source, 'index.mjs'), 'export function activate() { return {}; }\n');
    const host = new PluginHost({ root });
    await host.install(source, { enable: true });
    await newProject();
    const clipId = await placeFixture('0', '2');
    const listed: Lines = { out: [], err: [] };
    expect(await run(['vfx', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain('acme.fx/red-gain  ffmpeg  stylize  Red gain  gain (number, default 2, 0..4)');
    const set: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--plugin-effects', '[{"plugin":"acme.fx","effect":"red-gain","params":{"gain":2}}]'], makeIo(set))).toBe(0);
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ pluginEffects: unknown[] }> }> };
    expect(document.tracks[0]!.clips[0]!.pluginEffects).toEqual([{ plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 2 } }]);
    const still = join(root, 'vfx-still.png');
    expect(await run(['still', dir, '--at', '0.5', '-o', still, '--no-cache', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const out = join(root, 'vfx-render.mp4');
    expect(await run(['render', dir, '-o', out, '--no-cache', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const probe = await probeMedia(out);
    expect(probe.duration).not.toBeNull();
    const bad: Lines = { out: [], err: [] };
    expect(await run(['vfx', dir, 'show'], makeIo(bad))).toBe(2);
    expect(bad.err.join('\n')).toContain('vfx needs list');
    const badJson: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--plugin-effects', 'not-json'], makeIo(badJson))).toBe(2);
    expect(badJson.err.join('\n')).toContain('--plugin-effects must be JSON');
  }, 120_000);

  it('exposes a composition as a template, sets its values and renders the instance', async () => {
    expect(await newProject()).toBe(0);
    const compLines: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'add', 'Title'], makeIo(compLines))).toBe(0);
    const docPath = join(dir, 'project.json');
    const doc = JSON.parse(await readFile(docPath, 'utf8')) as {
      compositions: Array<{ id: string; tracks: Array<{ id: string; clips: Array<Record<string, unknown>> }> }>;
      tracks: Array<{ id: string; kind: string; clips: Array<{ id: string; templateValues?: Record<string, unknown> }> }>;
      templates: Array<{ id: string; name: string; properties: Array<{ id: string }> }>;
    };
    const comp = doc.compositions[0]!;
    comp.tracks[0]!.clips.push({ id: 'clp_title', start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } });
    await writeFile(docPath, JSON.stringify(doc, null, 2));
    const props = JSON.stringify([
      { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
      { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
    ]);
    const added: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'add', comp.id, '--name', 'Title package', '--properties', props], makeIo(added))).toBe(0);
    expect(added.out.join('\n')).toContain('Created template tpl_');
    const afterAdd = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    expect(afterAdd.templates).toHaveLength(1);
    const template = afterAdd.templates[0]!;
    expect(template.name).toBe('Title package');
    expect(template.properties.map((prop) => prop.id)).toEqual(['title', 'accent']);
    const listed: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain(`${template.id} "Title package" comp ${comp.id} [title, accent] (title:text, accent:textColor)`);

    const placed: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--comp', comp.id, '--at', '0', '--duration', '2', '--json'], makeIo(placed))).toBe(0);
    const afterPlace = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    const instance = afterPlace.tracks.flatMap((track) => track.clips).find((clip) => (clip as { compId?: string }).compId === comp.id)!;
    expect(instance).toBeDefined();
    const setLines: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'set', instance.id, '--values', '{"title":"Hello","accent":"#00FF00"}'], makeIo(setLines))).toBe(0);
    expect(setLines.out.join('\n')).toContain(`Updated ${instance.id}.`);
    const afterSet = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    expect(afterSet.tracks.flatMap((track) => track.clips).find((clip) => clip.id === instance.id)!.templateValues).toEqual({ title: 'Hello', accent: '#00FF00' });
    const setFlag: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', instance.id, '--template-values', '{"title":"World"}'], makeIo(setFlag))).toBe(0);
    const afterFlag = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    expect(afterFlag.tracks.flatMap((track) => track.clips).find((clip) => clip.id === instance.id)!.templateValues).toEqual({ title: 'World' });
    const still = join(root, 'template-still.png');
    expect(await run(['still', dir, '--at', '0.5', '-o', still, '--no-cache', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const updated: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'update', template.id, '--name', 'Title v2'], makeIo(updated))).toBe(0);
    expect(updated.out.join('\n')).toContain(`Updated template ${template.id}.`);
    const afterUpdate = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    expect(afterUpdate.templates[0]!.name).toBe('Title v2');

    const refused: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'rm', template.id], makeIo(refused))).toBe(1);
    expect(refused.err.join('\n')).toContain('TEMPLATE_IN_USE');
    const forced: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'rm', template.id, '--force'], makeIo(forced))).toBe(0);
    const afterRemove = JSON.parse(await readFile(docPath, 'utf8')) as typeof doc;
    expect(afterRemove.templates).toEqual([]);
    expect(afterRemove.tracks.flatMap((track) => track.clips).find((clip) => clip.id === instance.id)!.templateValues).toEqual({});

    const badAction: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'bogus'], makeIo(badAction))).toBe(2);
    expect(badAction.err.join('\n')).toContain('template needs list');
    const badProps: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'add', comp.id, '--name', 'X', '--properties', 'not-json'], makeIo(badProps))).toBe(2);
    expect(badProps.err.join('\n')).toContain('--properties must be JSON');
    const badValues: Lines = { out: [], err: [] };
    expect(await run(['template', dir, 'set', instance.id, '--values', 'not-json'], makeIo(badValues))).toBe(2);
    expect(badValues.err.join('\n')).toContain('--values must be JSON');
    const badFlag: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', instance.id, '--template-values', 'not-json'], makeIo(badFlag))).toBe(2);
    expect(badFlag.err.join('\n')).toContain('--template-values must be JSON');
  }, 120_000);

  it('renders only a --range span of the film and refuses a malformed range', async () => {
    await newProject();
    await placeFixture('0', '2');
    const out = join(root, 'span.mp4');
    const lines: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--range', '0.5:1.2', '--json'], makeIo(lines))).toBe(0);
    const probe = await probeMedia(out);
    expect(probe.duration).not.toBeNull();
    expect(probe.duration!).toBeCloseTo(0.7, 1);
    const bad: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--range', '1.2', '--json'], makeIo(bad))).toBe(2);
  }, 60_000);


  it('passes mastering flags to the renderer and refuses out-of-range values', async () => {
    await newProject();
    await placeFixture('0', '2');
    const out = join(root, 'mastered.mp4');
    expect(
      await run(['render', dir, '-o', out, '--loudness', '-3.5', '--true-peak', '-1.5', '--master-gain', '4', '--loudness-range', '6', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const refused: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--true-peak', '-12', '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const refusedRange: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--loudness-range', '31', '--json'], makeIo(refusedRange))).toBe(1);
    expect(JSON.parse(refusedRange.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  }, 60_000);

  it('passes a master compressor to the renderer and refuses a bad one', async () => {
    await newProject();
    await placeFixture('0', '2');
    const out = join(root, 'compressed.mp4');
    expect(
      await run(['render', dir, '-o', out, '--compressor', '{"threshold":-24,"ratio":6,"attack":5,"release":120,"makeup":3}', '--json'], makeIo({ out: [], err: [] })),
    ).toBe(0);
    const probe = await probeMedia(out);
    expect(probe.duration).not.toBeNull();
    const refused: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--compressor', '{"ratio":99}', '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    const compressorFile = join(dir, 'compressor.json');
    await writeFile(compressorFile, JSON.stringify({ threshold: -18, ratio: 4 }), 'utf8');
    const both: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', out, '--compressor', '{"ratio":4}', '--compressor-file', compressorFile], makeIo(both))).toBe(2);
    expect(both.err.join('\n')).toContain('not both');
  }, 60_000);

  it('renders audio at the requested sample rate and refuses unsupported rates', async () => {
    const voiced = join(root, 'voiced.mp4');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=5:d=3',
          '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', voiced,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const audioRate = (file: string): Promise<number> =>
      new Promise((resolve, reject) => {
        execFile(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file],
          (error, stdout) => (error ? reject(error) : resolve(Number(String(stdout).trim()))),
        );
      });
    await newProject();
    expect(await run(['add', dir, '--asset', voiced, '--at', '0', '--duration', '2', '--volume', '1', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const low = join(root, 'rate-44100.mp4');
    expect(await run(['render', dir, '-o', low, '--sample-rate', '44100', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await audioRate(low)).toBe(44100);
    const plain = join(root, 'rate-default.mp4');
    expect(await run(['render', dir, '-o', plain, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await audioRate(plain)).toBe(48000);
    const refused: Lines = { out: [], err: [] };
    expect(await run(['render', dir, '-o', low, '--sample-rate', '22050', '--json'], makeIo(refused))).toBe(1);
    expect(JSON.parse(refused.out.at(-1)!)).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
  }, 60_000);

  it('writes a still and subtitle sidecars', async () => {
    await newProject();
    expect(await run(['text', dir, '--text', 'Hi', '--at', '0', '--duration', '2'], makeIo({ out: [], err: [] }))).toBe(0);
    const poster = join(root, 'poster.png');
    expect(await run(['still', dir, '--at', '0.5', '-o', poster, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const probe = await probeMedia(poster);
    expect({ width: probe.width, height: probe.height }).toEqual({ width: 320, height: 180 });

    const srt = join(root, 'captions.srt');
    expect(await run(['subs', dir, '-o', srt, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await readFile(srt, 'utf8')).toContain('00:00:00,000 --> 00:00:02,000');

    const lines: Lines = { out: [], err: [] };
    expect(await run(['subs', dir, '--format', 'vtt'], makeIo(lines))).toBe(0);
    expect(lines.out.join('\n')).toContain('WEBVTT');
  });

  it('renders a fresh still after a project edit while the still cache is on', async () => {
    await newProject();
    expect(await run(['text', dir, '--text', 'CACHE', '--at', '0', '--duration', '2', '--color', '#ffffff', '--font-size', '80'], makeIo({ out: [], err: [] }))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = doc.tracks[0]!.clips[0]!.id;
    const first = join(root, 'cache-a.png');
    const second = join(root, 'cache-b.png');
    expect(await run(['still', dir, '--at', '0.5', '-o', first, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['set', dir, 'clip', clipId, '--color', '#ff0000'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(await run(['still', dir, '--at', '0.5', '-o', second, '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    expect(Buffer.compare(await readFile(first), await readFile(second))).not.toBe(0);
  }, 60_000);

  it('lists the operations', async () => {
    const lines: Lines = { out: [], err: [] };
    expect(await run(['ops', '--json'], makeIo(lines))).toBe(0);
    const body = JSON.parse(lines.out[0]!) as { ok: boolean; ops: Array<{ name: string }> };
    expect(body.ok).toBe(true);
    expect(body.ops.map((op) => op.name)).toEqual(expect.arrayContaining(['clip.add', 'project.replace']));
  });

  it('sets camera motion and strength on a picture clip and refuses unknown motions', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');

    expect(await run(['set', dir, 'clip', clipId, '--motion', 'dutch-right', '--motion-strength', '1.4'], makeIo({ out: [], err: [] }))).toBe(0);
    let updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; clips: Array<{ motion: string; motionStrength: number; motionEdge: string }> }>;
    };
    let clip = updated.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.motion).toBe('dutch-right');
    expect(clip.motionStrength).toBe(1.4);
    expect(clip.motionEdge).toBe('none');

    expect(await run(['set', dir, 'clip', clipId, '--motion-edge', 'mirror'], makeIo({ out: [], err: [] }))).toBe(0);
    updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof updated;
    clip = updated.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.motionEdge).toBe('mirror');

    const errLines: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--motion', 'barrel-roll'], makeIo(errLines))).toBe(1);
    expect(errLines.err.join('\n')).toMatch(/invalid|enum|barrel-roll/i);
    const badEdge: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--motion-edge', 'reflect'], makeIo(badEdge))).toBe(1);
    expect(badEdge.err.join('\n')).toMatch(/invalid|enum|reflect/i);
  });

  it('sets shutter-angle motion blur on a picture clip and refuses out-of-range values', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');

    expect(await run(['set', dir, 'clip', clipId, '--shutter-angle', '180', '--shutter-samples', '12', '--shutter-phase', '0'], makeIo({ out: [], err: [] }))).toBe(0);
    let updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; clips: Array<{ shutterAngle: number; shutterSamples: number; shutterPhase: number }> }>;
    };
    let clip = updated.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.shutterAngle).toBe(180);
    expect(clip.shutterSamples).toBe(12);
    expect(clip.shutterPhase).toBe(0);

    expect(await run(['set', dir, 'clip', clipId, '--shutter-angle', '0'], makeIo({ out: [], err: [] }))).toBe(0);
    updated = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof updated;
    clip = updated.tracks.find((track) => track.kind === 'video')!.clips[0]!;
    expect(clip.shutterAngle).toBe(0);

    const badAngle: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--shutter-angle', '400'], makeIo(badAngle))).toBe(1);
    expect(badAngle.err.join('\n')).toMatch(/shutterAngle|400/);
    const badSamples: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--shutter-samples', '1'], makeIo(badSamples))).toBe(1);
    expect(badSamples.err.join('\n')).toMatch(/shutterSamples|1/);
  });

  it('adds a named track in one command', async () => {
    await newProject();
    const lines: Lines = { out: [], err: [] };
    expect(await run(['track', dir, 'add', 'caption', '--name', 'Titles', '--json'], makeIo(lines))).toBe(0);
    const document = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; name: string }>;
    };
    expect(document.tracks.at(-1)).toMatchObject({ kind: 'caption', name: 'Titles' });

    const plain: Lines = { out: [], err: [] };
    expect(await run(['track', dir, 'add', 'audio'], makeIo(plain))).toBe(0);
    expect(plain.out.join('\n')).toContain('Added a audio track.');
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ kind: string; name: string }>;
    };
    expect(after.tracks.at(-1)).toMatchObject({ kind: 'audio', name: '' });
  });

  it('clears the timeline in one revision and rebuilds it from one --ops file', async () => {
    await newProject();
    await placeFixture('0', '1');
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      revision: number;
      tracks: Array<{ id: string }>;
      assets: Array<{ id: string }>;
    };
    const assetId = before.assets[0]!.id;
    expect(before.tracks.length).toBeGreaterThan(0);

    const clearedLines: Lines = { out: [], err: [] };
    expect(await run(['clear', dir, '--json'], makeIo(clearedLines))).toBe(0);
    const cleared = JSON.parse(clearedLines.out.at(-1)!) as { project: { revision: number; tracks: number; clips: number } };
    expect(cleared.project).toMatchObject({ revision: before.revision + 1, tracks: 0, clips: 0 });
    const plainClear: Lines = { out: [], err: [] };
    expect(await run(['clear', dir], makeIo(plainClear))).toBe(0);
    expect(plainClear.out.join('\n')).toContain('Removed 0 clip(s) and 0 track(s)');

    const opsFile = join(root, 'ops.json');
    await writeFile(
      opsFile,
      JSON.stringify({
        ops: [
          { op: 'track.add', args: { id: 'trk_film', kind: 'video', name: 'Film' } },
          { op: 'track.add', args: { id: 'trk_titles', kind: 'caption', name: 'Titles' } },
          { op: 'clip.add', args: { trackId: 'trk_film', assetId, start: 0, duration: 1 } },
          { op: 'clip.add', args: { trackId: 'trk_titles', start: 0, duration: 1, text: { value: 'HELLO' } } },
        ],
      }),
      'utf8',
    );
    const appliedLines: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', opsFile, '--json'], makeIo(appliedLines))).toBe(0);
    const applied = JSON.parse(appliedLines.out.at(-1)!) as { project: { revision: number; tracks: number; clips: number } };
    expect(applied.project).toMatchObject({ revision: before.revision + 3, tracks: 2, clips: 2 });

    /* keepTracks empties the tracks and leaves their ids, names and flags in place. */
    const keptLines: Lines = { out: [], err: [] };
    expect(await run(['clear', dir, '--keep-tracks', '--json'], makeIo(keptLines))).toBe(0);
    const kept = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ id: string; name: string; clips: unknown[] }>;
    };
    expect(kept.tracks.map((track) => [track.id, track.name, track.clips.length])).toEqual([
      ['trk_film', 'Film', 0],
      ['trk_titles', 'Titles', 0],
    ]);

    /* Inline JSON works too and every refusal leaves the document untouched. */
    const revision = (await statusJson()).project.revision;
    const inlineLines: Lines = { out: [], err: [] };
    expect(
      await run(
        ['apply', dir, '--ops', '[{"op":"track.add","args":{"kind":"audio","name":"Music"}}]', '--base-revision', String(revision), '--json'],
        makeIo(inlineLines),
      ),
    ).toBe(0);
    expect((await statusJson()).project).toMatchObject({ revision: revision + 1, tracks: 3, clips: 0 });

    const missing: Lines = { out: [], err: [] };
    expect(await run(['apply', dir], makeIo(missing))).toBe(2);
    expect(missing.err.join('\n')).toContain('--ops');
    const noFile: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', join(root, 'missing.json')], makeIo(noFile))).toBe(2);
    const badShape: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', '{"ops":"nope"}'], makeIo(badShape))).toBe(2);
    const empty: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', '[]'], makeIo(empty))).toBe(2);
    const badRevision: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', '[]', '--base-revision', 'x'], makeIo(badRevision))).toBe(2);

    const unknownOp: Lines = { out: [], err: [] };
    expect(await run(['apply', dir, '--ops', '[{"op":"nope.op","args":{}}]'], makeIo(unknownOp))).toBe(1);
    expect(unknownOp.err.join('\n')).toContain('UNKNOWN_OP');
    const stale: Lines = { out: [], err: [] };
    expect(
      await run(
        ['apply', dir, '--ops', '[{"op":"track.add","args":{"kind":"audio"}}]', '--base-revision', '0'],
        makeIo(stale),
      ),
    ).toBe(1);
    expect(stale.err.join('\n')).toContain('STALE_REVISION');
    expect((await statusJson()).project).toMatchObject({ revision: revision + 1, tracks: 3, clips: 0 });
    expect(CLI_VERBS.clear?.ops).toEqual(['timeline.clear']);
    expect(CLI_VERBS.apply?.usage).toContain('--ops');
  });

  it('detects tempo, beats and onsets with beats and refuses bad input', async () => {
    expect(await newProject()).toBe(0);
    const before = await statusJson();
    const rate = 44100;
    const seconds = 8;
    const samples = new Int16Array(rate * seconds);
    for (let t = 0.25; t < seconds - 0.1; t += 0.5) {
      const start = Math.round(t * rate);
      for (let i = 0; i < Math.round(0.04 * rate); i += 1) {
        const x = i / rate;
        const value = Math.sin(2 * Math.PI * 1000 * x) * Math.exp(-x / 0.008) * 0.8;
        const index = start + i;
        if (index < samples.length) samples[index] = Math.round(Math.max(-1, Math.min(1, value)) * 32767);
      }
    }
    const wav = Buffer.alloc(44 + samples.length * 2);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(36 + samples.length * 2, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(samples.length * 2, 40);
    for (let i = 0; i < samples.length; i += 1) wav.writeInt16LE(samples[i]!, 44 + i * 2);
    const beatFile = join(root, 'beat-120.wav');
    await writeFile(beatFile, wav);

    const jsonLines: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile, '--json'], makeIo(jsonLines))).toBe(0);
    const report = JSON.parse(jsonLines.out.at(-1)!) as {
      ok: boolean;
      bpm: number | null;
      beatInterval: number | null;
      beats: number[];
      onsets: number[];
      duration: number;
    };
    expect(report.ok).toBe(true);
    expect(report.bpm!).toBeGreaterThan(117.5);
    expect(report.bpm!).toBeLessThan(122.5);
    expect(report.beatInterval).toBeCloseTo(60 / report.bpm!, 3);
    expect(report.beats.length).toBeGreaterThanOrEqual(14);
    expect(report.onsets.length).toBeGreaterThanOrEqual(14);
    expect(Math.min(...report.beats.map((beat) => Math.abs(beat - 0.25)))).toBeLessThan(0.05);

    /* A relative path resolves inside the project and a window keeps source-clock times. */
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, 'assets', 'beat.wav'), wav);
    const windowed: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', 'assets/beat.wav', '--start', '2', '--end', '5', '--json'], makeIo(windowed))).toBe(0);
    const window = JSON.parse(windowed.out.at(-1)!) as { start: number; end: number; duration: number; bpm: number | null; beats: number[] };
    expect(window).toMatchObject({ start: 2, end: 5, duration: 3 });
    expect(window.bpm!).toBeGreaterThan(117.5);
    expect(window.bpm!).toBeLessThan(122.5);
    for (const beat of window.beats) {
      expect(beat).toBeGreaterThanOrEqual(1.9);
      expect(beat).toBeLessThanOrEqual(5.05);
    }

    const textLines: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile], makeIo(textLines))).toBe(0);
    const text = textLines.out.join('\n');
    expect(text).toContain('BPM');
    expect(text).toContain('Beat times:');
    expect(text).toContain('Onsets:');

    /* --asset reads the project asset, and --store saves the analysis and energy envelope on the project. */
    expect(await run(['import', dir, beatFile], makeIo({ out: [], err: [] }))).toBe(0);
    const imported = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { revision: number; assets: Array<{ id: string; kind: string }> };
    const assetId = imported.assets[0]!.id;
    const stored: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--asset', assetId, '--store', '--json'], makeIo(stored))).toBe(0);
    const storedReport = JSON.parse(stored.out.at(-1)!) as {
      ok: boolean;
      asset: string;
      stored: boolean;
      revision: number;
      bpm: number | null;
      beats: number[];
      energy: { start: number; hop: number; values: number[] };
    };
    expect(storedReport).toMatchObject({ ok: true, asset: assetId, stored: true, revision: imported.revision + 1 });
    expect(storedReport.bpm!).toBeGreaterThan(117.5);
    expect(storedReport.energy.start).toBe(0);
    expect(storedReport.energy.hop).toBe(0.05);
    expect(storedReport.energy.values).toHaveLength(160);
    expect(Math.max(...storedReport.energy.values)).toBe(1);
    const saved = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      audio: Array<{ assetId: string; bpm: number | null; beats: number[]; onsets: number[]; energy: { values: number[] } | null }>;
    };
    expect(saved.audio).toHaveLength(1);
    expect(saved.audio[0]!.assetId).toBe(assetId);
    expect(saved.audio[0]!.beats).toEqual(storedReport.beats);
    expect(saved.audio[0]!.energy!.values).toHaveLength(160);
    const storedText: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--asset', assetId, '--store'], makeIo(storedText))).toBe(0);
    expect(storedText.out.join('\n')).toContain(`Stored on ${assetId}: energy 160@0.05s`);
    const plainAsset: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--asset', assetId, '--json'], makeIo(plainAsset))).toBe(0);
    const plainBody = JSON.parse(plainAsset.out.at(-1)!) as Record<string, unknown>;
    expect(plainBody).toMatchObject({ ok: true, asset: assetId, file: `assets/${assetId}.wav` });
    expect(plainBody).not.toHaveProperty('stored');
    expect(plainBody).not.toHaveProperty('energy');
    expect(await run(['import', dir, fixture], makeIo({ out: [], err: [] }))).toBe(0);
    const withVideo = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { assets: Array<{ id: string; kind: string }> };
    const videoId = withVideo.assets.find((asset) => asset.kind === 'video')!.id;
    const silentAsset: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--asset', videoId], makeIo(silentAsset))).toBe(1);
    expect(silentAsset.err.join('\n')).toContain('has no sound to analyse');
    const missingAsset: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--asset', 'ast_missing'], makeIo(missingAsset))).toBe(1);
    expect(missingAsset.err.join('\n')).toContain('ASSET_NOT_FOUND');
    const storeWithoutAsset: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile, '--store'], makeIo(storeWithoutAsset))).toBe(2);
    expect(storeWithoutAsset.err.join('\n')).toContain('--asset');
    const bothFlags: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile, '--asset', assetId], makeIo(bothFlags))).toBe(2);
    expect(bothFlags.err.join('\n')).toContain('not both');

    const missingFlag: Lines = { out: [], err: [] };
    expect(await run(['beats', dir], makeIo(missingFlag))).toBe(2);
    expect(missingFlag.err.join('\n')).toContain('--file');
    const badNumber: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile, '--start', 'soon'], makeIo(badNumber))).toBe(2);
    const missingFile: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', 'assets/nope.wav'], makeIo(missingFile))).toBe(1);
    expect(missingFile.err.join('\n')).toContain('ASSET_UNREADABLE');
    const badRange: Lines = { out: [], err: [] };
    expect(await run(['beats', dir, '--file', beatFile, '--start', '3', '--end', '2'], makeIo(badRange))).toBe(1);
    expect(badRange.err.join('\n')).toContain('INVALID_ARGS');
    expect(CLI_VERBS.beats?.usage).toContain('--file');
    expect(CLI_VERBS.beats?.usage).toContain('--store');
    expect((await statusJson()).project.revision).toBe(before.project.revision + 4);
  });

  it('imports a source trimmed and reframed without placing it', async () => {
    await newProject();
    const before = await statusJson();
    const lines: Lines = { out: [], err: [] };
    expect(
      await run(['import', dir, fixture, '--trim-start', '1', '--trim-end', '2', '--aspect', '9:16'], makeIo(lines)),
    ).toBe(0);
    expect(lines.out.join('\n')).toContain('trimmed, reframed');
    expect(CLI_VERBS.import?.usage).toContain('--aspect');
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      revision: number;
      tracks: Array<{ clips: unknown[] }>;
      assets: Array<{ id: string; path: string; kind: string }>;
    };
    expect(project.revision).toBe(before.project.revision + 1);
    expect(project.tracks.every((track) => track.clips.length === 0)).toBe(true);
    const asset = project.assets.at(-1)!;
    expect(asset.path).toMatch(/^assets\/ast_.+\.mp4$/);
    const stored = await probeMedia(join(dir, asset.path));
    expect(stored).toMatchObject({ kind: 'video', width: 36, height: 64 });
    expect(stored.duration!).toBeGreaterThan(0.7);
    expect(stored.duration!).toBeLessThan(1.3);

    /* A plain import of the original bytes adds a separate asset; the same bytes import once. */
    const plain: Lines = { out: [], err: [] };
    expect(await run(['import', dir, fixture], makeIo(plain))).toBe(0);
    const afterPlain = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      revision: number;
      assets: Array<{ id: string }>;
    };
    expect(afterPlain.revision).toBe(project.revision + 1);
    expect(afterPlain.assets).toHaveLength(2);
    const plainAgain: Lines = { out: [], err: [] };
    expect(await run(['import', dir, fixture], makeIo(plainAgain))).toBe(0);
    const afterAgain = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { revision: number };
    expect(afterAgain.revision).toBe(afterPlain.revision);

    /* Refusals leave the project untouched. */
    const noFile: Lines = { out: [], err: [] };
    expect(await run(['import', dir], makeIo(noFile))).toBe(2);
    const badRange: Lines = { out: [], err: [] };
    expect(await run(['import', dir, fixture, '--trim-start', '2', '--trim-end', '1'], makeIo(badRange))).toBe(1);
    expect(badRange.err.join('\n')).toContain('INVALID_ARGS');
    const badAspect: Lines = { out: [], err: [] };
    expect(await run(['import', dir, fixture, '--aspect', 'wide'], makeIo(badAspect))).toBe(1);
    expect(badAspect.err.join('\n')).toContain('INVALID_ARGS');
    const missing: Lines = { out: [], err: [] };
    expect(await run(['import', dir, join(root, 'nope.mp4'), '--trim-start', '0', '--trim-end', '1'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('IO_FAILED');
    expect((await statusJson()).project.revision).toBe(afterPlain.revision);
  }, 60_000);

  it('creates, lists, renames, places and removes compositions with the comp and add verbs', async () => {
    expect(await newProject()).toBe(0);
    const added: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'add', 'Intro'], makeIo(added))).toBe(0);
    expect(added.out.join('\n')).toContain('Created composition');
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      compositions: Array<{ id: string; name: string; tracks: Array<{ id: string; kind: string; clips: Array<{ id: string }> }> }>;
      tracks: Array<{ id: string; kind: string; clips: Array<{ id: string; compId: string | null; assetId: string | null }> }>;
    };
    const comp = doc.compositions[0]!;
    expect(comp.name).toBe('Intro');
    expect(comp.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    const compVideo = comp.tracks.find((track) => track.kind === 'video')!.id;
    const inner: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--asset', fixture, '--track', compVideo, '--at', '0', '--duration', '2'], makeIo(inner))).toBe(0);
    const listed: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain(comp.id);
    expect(listed.out.join('\n')).toContain('2.00s 1 clip(s)');
    const renamed: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'rename', comp.id, 'Opening'], makeIo(renamed))).toBe(0);
    const placed: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--comp', comp.id, '--at', '1', '--in', '0.5', '--duration', '1.5'], makeIo(placed))).toBe(0);
    const afterPlace = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      compositions: Array<{ name: string }>;
      tracks: Array<{ id: string; kind: string; clips: Array<{ id: string; compId: string | null; in: number; start: number; duration: number }> }>;
    };
    expect(afterPlace.compositions[0]!.name).toBe('Opening');
    const rootClip = afterPlace.tracks[0]!.clips[0]!;
    expect(rootClip).toMatchObject({ compId: comp.id, in: 0.5, start: 1, duration: 1.5 });
    const refused: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'rm', comp.id], makeIo(refused))).toBe(1);
    expect(refused.err.join('\n')).toContain('COMP_IN_USE');
    const switched: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', rootClip.id, '--comp-id', 'none'], makeIo(switched))).toBe(0);
    const afterSwitch = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ compId: string | null }> }>;
    };
    expect(afterSwitch.tracks[0]!.clips[0]!.compId).toBeNull();
    const placedAgain: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--comp', comp.id, '--at', '3', '--duration', '1'], makeIo(placedAgain))).toBe(0);
    const forced: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'rm', comp.id, '--force'], makeIo(forced))).toBe(0);
    const afterRemove = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { compositions: unknown[] };
    expect(afterRemove.compositions).toEqual([]);
    const missing: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--comp', 'cmp_missing', '--duration', '1'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('COMP_NOT_FOUND');
    const usage: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'add'], makeIo(usage))).toBe(2);
    const bogus: Lines = { out: [], err: [] };
    expect(await run(['comp', dir, 'bogus'], makeIo(bogus))).toBe(2);
  });

  it('sets the 2.5D camera, lights and clip depth with the camera command and set flags', async () => {
    await newProject();
    const clipId = await placeFixture('0', '2');
    const set: Lines = { out: [], err: [] };
    expect(await run(['set', dir, 'clip', clipId, '--z', '0.5', '--rotate-x', '15', '--rotate-y', '-25'], makeIo(set))).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      camera: { enabled: boolean; x: number; aperture: number; keys: unknown[] };
      lights: Array<{ id: string; intensity: number }>;
      tracks: Array<{ clips: Array<{ z: number; rotateX: number; rotateY: number }> }>;
    };
    expect(project.tracks[0]!.clips[0]).toMatchObject({ z: 0.5, rotateX: 15, rotateY: -25 });

    const camera: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, '--enabled', '--x', '0.4', '--aperture', '0.5', '--keys', '[{"at":0,"x":0.2},{"at":2,"x":0.8}]'], makeIo(camera))).toBe(0);
    const withCamera = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(withCamera.camera).toMatchObject({ enabled: true, x: 0.4, aperture: 0.5 });
    expect(withCamera.camera.keys).toHaveLength(2);

    const light: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, 'light', 'add', '--id', 'key', '--x', '0.5', '--y', '0.5', '--color', '#FFD0A0', '--intensity', '1.5'], makeIo(light))).toBe(0);
    const withLight = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(withLight.lights).toHaveLength(1);
    expect(withLight.lights[0]).toMatchObject({ id: 'key', intensity: 1.5 });

    const update: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, 'light', 'update', 'key', '--intensity', '0.5'], makeIo(update))).toBe(0);
    const shown: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, 'show'], makeIo(shown))).toBe(0);
    expect(shown.out.join('\n')).toContain('camera: on at 0.4,0.5,1');
    expect(shown.out.join('\n')).toContain('keys 2');
    expect(shown.out.join('\n')).toContain('light key: 0.5,0.5,1 #FFD0A0 intensity 0.5 radius 2');

    const removed: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, 'light', 'rm', 'key'], makeIo(removed))).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(after.lights).toEqual([]);

    const reset: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, '--reset'], makeIo(reset))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(cleared.camera).toMatchObject({ enabled: false, x: 0.5, aperture: 0 });
    expect(cleared.camera.keys).toEqual([]);

    const usage: Lines = { out: [], err: [] };
    expect(await run(['camera', dir], makeIo(usage))).toBe(2);
    const missing: Lines = { out: [], err: [] };
    expect(await run(['camera', dir, 'light', 'rm', 'nope'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('LIGHT_NOT_FOUND');
  });

  it('imports a 3D model, places it as a model clip and edits it with the model command', async () => {
    await newProject();
    const objFile = join(root, 'cube.obj');
    await writeFile(objFile, 'v -1 -1 -1\nv 1 -1 -1\nv 1 1 -1\nv -1 1 -1\nv -1 -1 1\nv 1 -1 1\nv 1 1 1\nv -1 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n');
    const imported: Lines = { out: [], err: [] };
    expect(await run(['import', dir, objFile], makeIo(imported))).toBe(0);
    expect(imported.out.join('\n')).toContain('model');
    const placed: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--asset', objFile, '--at', '0', '--duration', '2'], makeIo(placed))).toBe(0);
    const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      assets: Array<{ id: string; kind: string }>;
      tracks: Array<{ clips: Array<{ id: string; model: Record<string, unknown> | null }> }>;
    };
    expect(project.assets.some((asset) => asset.kind === 'model')).toBe(true);
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.model).toMatchObject({ yaw: 0, pitch: 0, roll: 0, spin: 0, size: 0.8, wireframe: false });

    const set: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'set', clip.id, '--yaw', '45', '--pitch', '10', '--spin', '90', '--size', '0.6', '--color', '#FF8800', '--wireframe'], makeIo(set))).toBe(0);
    const afterSet = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect(afterSet.tracks[0]!.clips[0]!.model).toMatchObject({ yaw: 45, pitch: 10, spin: 90, size: 0.6, color: '#ff8800', wireframe: true });

    const keyA: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'key', 'add', clip.id, '--at', '0', '--yaw', '0'], makeIo(keyA))).toBe(0);
    const keyB: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'key', 'add', clip.id, '--at', '1', '--yaw', '90'], makeIo(keyB))).toBe(0);
    const shown: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'show', clip.id], makeIo(shown))).toBe(0);
    const shownModel = JSON.parse(shown.out.join('\n')) as { keys: Array<{ at: number; yaw: number }> };
    expect(shownModel.keys).toHaveLength(2);
    expect(shownModel.keys[1]).toMatchObject({ at: 1, yaw: 90 });

    const removed: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'key', 'rm', clip.id, '0'], makeIo(removed))).toBe(0);
    const afterRm = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof project;
    expect((afterRm.tracks[0]!.clips[0]!.model as { keys: unknown[] }).keys).toHaveLength(1);

    const usage: Lines = { out: [], err: [] };
    expect(await run(['model', dir], makeIo(usage))).toBe(2);
    const noFlags: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'set', clip.id], makeIo(noFlags))).toBe(2);
    const missing: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'show', 'clp_nope'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('CLIP_NOT_FOUND');
    const badKey: Lines = { out: [], err: [] };
    expect(await run(['model', dir, 'key', 'rm', clip.id, '9'], makeIo(badKey))).toBe(2);
  });

  it('adds a particle layer, edits it with the particles command and shows it', async () => {
    await newProject();
    expect(CLI_VERBS.particles?.ops).toEqual(['clip.add', 'clip.setParticles', 'track.add']);
    expect(CLI_VERBS.particles?.usage).toContain('--preset dust|sparks|snow|confetti|smoke|trail|crowd');
    const media = await placeFixture('0', '2');
    const added: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'add', '--preset', 'snow', '--at', '0', '--duration', '2', '--json'], makeIo(added))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; start: number; particles: Record<string, unknown> | null }> }>;
    };
    const clip = doc.tracks.flatMap((track) => track.clips).find((candidate) => candidate.particles !== null)!;
    expect(clip.particles).toEqual({ preset: 'snow', seed: 1 });
    expect(clip.start).toBe(2);
    expect(await run(['particles', dir, 'set', clip.id, '--count', '40', '--seed', '7', '--speed', '0.5', '--shape', 'square', '--blend', 'add', '--fade', 'out', '--color', '#FF0000', '--emitter', '0.5,0.9,0.2,0.05', '--no-loop'], makeIo({ out: [], err: [] }))).toBe(0);
    const after = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    const edited = after.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.id)!;
    expect(edited.particles).toMatchObject({ preset: 'snow', seed: 7, count: 40, speed: 0.5, shape: 'square', blend: 'add', fade: 'out', color: '#ff0000', emitter: { x: 0.5, y: 0.9, width: 0.2, height: 0.05 }, loop: false });
    const shown: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'show', clip.id], makeIo(shown))).toBe(0);
    const printed = JSON.parse(shown.out.join('\n')) as { layer: { preset: string }; resolved: { count: number; shape: string } };
    expect(printed.layer.preset).toBe('snow');
    expect(printed.resolved.count).toBe(40);
    expect(printed.resolved.shape).toBe('square');
    const badPreset: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'add', '--preset', 'fire'], makeIo(badPreset))).toBe(2);
    const noFlags: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'set', clip.id], makeIo(noFlags))).toBe(2);
    const notParticle: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'set', media, '--count', '10'], makeIo(notParticle))).toBe(1);
    expect(notParticle.err.join('\n')).toContain('NOT_PARTICLE_CLIP');
    const missing: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'show', 'clp_nope'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('CLIP_NOT_FOUND');
  });

  it('adds a particle layer with a custom sprite image asset and clears it', async () => {
    await newProject();
    const png = join(root, 'bill.png');
    await new Promise<void>((resolve, reject) => {
      execFile(
        'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=40x20:d=0.1', '-frames:v', '1', png],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    expect(await run(['add', dir, '--asset', png, '--at', '0', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    type Doc = {
      assets: Array<{ id: string; kind: string }>;
      tracks: Array<{ clips: Array<{ id: string; particles: Record<string, unknown> | null }> }>;
    };
    const before = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const bill = before.assets.find((asset) => asset.kind === 'image')!;
    expect(await run(['particles', dir, 'add', '--preset', 'confetti', '--sprite', bill.id, '--at', '0', '--duration', '2', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const added = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    const clip = added.tracks.flatMap((track) => track.clips).find((candidate) => candidate.particles !== null)!;
    expect(clip.particles).toEqual({ preset: 'confetti', seed: 1, sprite: bill.id });
    expect(await run(['particles', dir, 'set', clip.id, '--sprite', 'none', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const cleared = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as Doc;
    expect(cleared.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clip.id)!.particles!.sprite).toBeNull();
    const missing: Lines = { out: [], err: [] };
    expect(await run(['particles', dir, 'set', clip.id, '--sprite', 'ast_missing', '--json'], makeIo(missing))).toBe(1);
    expect(JSON.parse(missing.out.at(-1)!).message).toContain('not in this project');
  });

  it('tracks a clip into a motion track, lists, shows, bakes and removes it', async () => {
    await newProject();
    expect(CLI_VERBS.tracking?.ops).toEqual(['motionTrack.add', 'motionTrack.update', 'motionTrack.remove', 'motionTrack.apply']);
    expect(CLI_VERBS.tracking?.usage).toContain('--kind point|planar|face|camera');
    const clipId = await placeFixture('0', '2');
    const added: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'add', clipId, '--kind', 'point', '--region', '0.2,0.2,0.4,0.4', '--name', 'Sign', '--json'], makeIo(added))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      motionTracks: Array<{ id: string; name: string; kind: string; start: number; duration: number; samples: Array<{ at: number; x: number; y: number }> }>;
      tracks: Array<{ clips: Array<{ id: string; keyframes: Record<string, unknown[]> }> }>;
    };
    expect(doc.motionTracks).toHaveLength(1);
    const track = doc.motionTracks[0]!;
    expect(track.id).toMatch(/^mtr_/);
    expect(track.name).toBe('Sign');
    expect(track.kind).toBe('point');
    expect(track.samples.length).toBeGreaterThanOrEqual(10);
    expect(track.samples[0]!.x).toBeCloseTo(0.4, 2);
    expect(track.samples[0]!.y).toBeCloseTo(0.4, 2);
    const listed: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'list'], makeIo(listed))).toBe(0);
    expect(listed.out.join('\n')).toContain(track.id);
    expect(listed.out.join('\n')).toContain('"Sign" point');
    const shown: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'show', track.id], makeIo(shown))).toBe(0);
    expect((JSON.parse(shown.out.join('\n')) as { id: string }).id).toBe(track.id);
    expect(await run(['tracking', dir, 'apply', track.id, clipId, '--property', 'position'], makeIo({ out: [], err: [] }))).toBe(0);
    const baked = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    const clip = baked.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!;
    expect(clip.keyframes.x!.length).toBeGreaterThanOrEqual(2);
    expect(clip.keyframes.y!.length).toBeGreaterThanOrEqual(2);
    expect(await run(['tracking', dir, 'add', clipId, '--kind', 'planar', '--no-store', '--json'], makeIo({ out: [], err: [] }))).toBe(0);
    const afterDry = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(afterDry.motionTracks).toHaveLength(1);
    expect(await run(['tracking', dir, 'rm', track.id], makeIo({ out: [], err: [] }))).toBe(0);
    const removed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(removed.motionTracks).toEqual([]);
    const missing: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'show', 'mtr_none'], makeIo(missing))).toBe(1);
    expect(missing.err.join('\n')).toContain('TRACK_NOT_FOUND');
    const badKind: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'add', clipId, '--kind', 'mesh'], makeIo(badKind))).toBe(2);
    const noClip: Lines = { out: [], err: [] };
    expect(await run(['tracking', dir, 'add', 'clp_none'], makeIo(noClip))).toBe(1);
    expect(noClip.err.join('\n')).toContain('CLIP_NOT_FOUND');
  });

  it('stabilises a clip, shows and removes the stabilisation', async () => {
    await newProject();
    expect(CLI_VERBS.stabilize?.ops).toEqual(['stabilize.set', 'stabilize.remove']);
    expect(CLI_VERBS.stabilize?.usage).toContain('--method position|similarity');
    const clipId = await placeFixture('0', '2');
    const applied: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'apply', clipId, '--smoothness', '0.5', '--crop', '0.1', '--method', 'position', '--json'], makeIo(applied))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; stabilize: { smoothness: number; crop: number; method: string; rollingShutter: number; path: Array<{ at: number; x: number; y: number; scale: number }> } | null }> }>;
    };
    const clip = doc.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!;
    expect(clip.stabilize).not.toBeNull();
    expect(clip.stabilize!.smoothness).toBe(0.5);
    expect(clip.stabilize!.crop).toBe(0.1);
    expect(clip.stabilize!.method).toBe('position');
    expect(clip.stabilize!.rollingShutter).toBe(0);
    expect(clip.stabilize!.path.length).toBeGreaterThanOrEqual(5);
    expect(clip.stabilize!.path[0]!.scale).toBeCloseTo(1 / (1 - 0.2), 4);
    const shown: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'show', clipId], makeIo(shown))).toBe(0);
    const printed = JSON.parse(shown.out.join('\n')) as { crop: number; path: unknown[] };
    expect(printed.crop).toBe(0.1);
    expect(printed.path.length).toBe(clip.stabilize!.path.length);
    const dry: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'apply', clipId, '--crop', '0.2', '--method', 'similarity', '--rolling-shutter', '0.5', '--no-store', '--json'], makeIo(dry))).toBe(0);
    const dryPrinted = JSON.parse(dry.out.join('\n')) as { method: string; rollingShutter: number; path: Array<{ scale: number }> };
    expect(dryPrinted.method).toBe('similarity');
    expect(dryPrinted.rollingShutter).toBe(0.5);
    expect(dryPrinted.path[0]!.scale).toBeCloseTo(1 / (1 - 0.4), 4);
    const afterDry = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(afterDry.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.stabilize!.crop).toBe(0.1);
    expect(await run(['stabilize', dir, 'rm', clipId], makeIo({ out: [], err: [] }))).toBe(0);
    const removed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(removed.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.stabilize).toBeNull();
    const notStabilised: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'show', clipId], makeIo(notStabilised))).toBe(0);
    expect(notStabilised.out.join('\n')).toContain('is not stabilised');
    const badMethod: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'apply', clipId, '--method', 'warp'], makeIo(badMethod))).toBe(2);
    const noClip: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir, 'apply', 'clp_none'], makeIo(noClip))).toBe(1);
    expect(noClip.err.join('\n')).toContain('CLIP_NOT_FOUND');
    const noAction: Lines = { out: [], err: [] };
    expect(await run(['stabilize', dir], makeIo(noAction))).toBe(2);
  });

  it('isolates a subject on a clip, shows and removes the isolation', async () => {
    await newProject();
    expect(CLI_VERBS.subject?.ops).toEqual(['subject.set', 'subject.remove']);
    expect(CLI_VERBS.subject?.usage).toContain('--mode show|hide');
    const subjectFile = join(root, 'subject.mp4');
    const { ffmpeg } = await resolveFfmpeg();
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x202020:s=64x36:r=5:d=2',
          '-f', 'lavfi', '-i', 'color=c=red:s=16x16:r=5:d=2',
          '-filter_complex', "[0:v][1:v]overlay=x='10+12*t':y='10':shortest=1",
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', subjectFile,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const added: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--asset', subjectFile, '--at', '0', '--duration', '2', '--json'], makeIo(added))).toBe(0);
    const doc0 = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = doc0.tracks[0]!.clips[0]!.id;
    const applied: Lines = { out: [], err: [] };
    expect(
      await run(
        ['subject', dir, 'apply', clipId, '--seed', '0.3,0.5', '--tolerance', '0.15', '--feather', '0.02', '--edge-snap', '0.5', '--mode', 'show', '--points', '12', '--json'],
        makeIo(applied),
      ),
    ).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; subject: { mode: string; points: number; sampleCount: number; coverage: number; path: Array<{ at: number; points: Array<{ x: number; y: number }> }> } | null }> }>;
    };
    const clip = doc.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!;
    expect(clip.subject).not.toBeNull();
    expect(clip.subject!.mode).toBe('show');
    expect(clip.subject!.points).toBe(12);
    expect(clip.subject!.sampleCount).toBeGreaterThanOrEqual(5);
    expect(clip.subject!.coverage).toBeGreaterThan(0.01);
    expect(clip.subject!.path).toHaveLength(clip.subject!.sampleCount);
    expect(clip.subject!.path[0]!.points).toHaveLength(12);
    const shown: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'show', clipId], makeIo(shown))).toBe(0);
    const printed = JSON.parse(shown.out.join('\n')) as { mode: string; sampleCount: number };
    expect(printed.mode).toBe('show');
    expect(printed.sampleCount).toBe(clip.subject!.sampleCount);
    const dry: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'apply', clipId, '--mode', 'hide', '--no-store', '--json'], makeIo(dry))).toBe(0);
    const dryPrinted = JSON.parse(dry.out.join('\n')) as { mode: string; sampleCount: number };
    expect(dryPrinted.mode).toBe('hide');
    expect(dryPrinted.sampleCount).toBeGreaterThanOrEqual(5);
    const afterDry = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(afterDry.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.subject!.mode).toBe('show');
    expect(await run(['subject', dir, 'rm', clipId], makeIo({ out: [], err: [] }))).toBe(0);
    const removed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(removed.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.subject).toBeNull();
    const notIsolated: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'show', clipId], makeIo(notIsolated))).toBe(0);
    expect(notIsolated.out.join('\n')).toContain('is not isolated');
    const badMode: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'apply', clipId, '--mode', 'blur'], makeIo(badMode))).toBe(2);
    const badSeed: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'apply', clipId, '--seed', '0.5'], makeIo(badSeed))).toBe(2);
    const noClip: Lines = { out: [], err: [] };
    expect(await run(['subject', dir, 'apply', 'clp_none'], makeIo(noClip))).toBe(1);
    expect(noClip.err.join('\n')).toContain('CLIP_NOT_FOUND');
    const noAction: Lines = { out: [], err: [] };
    expect(await run(['subject', dir], makeIo(noAction))).toBe(2);
  });

  it('warps a clip with pins, a mesh and liquify strokes, shows and removes the warp', async () => {
    await newProject();
    expect(CLI_VERBS.warp?.ops).toEqual(['warp.set', 'warp.remove']);
    expect(CLI_VERBS.warp?.usage).toContain('--pins JSON');
    const warpFile = join(root, 'warp.mp4');
    const { ffmpeg } = await resolveFfmpeg();
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x202020:s=64x36:r=5:d=2',
          '-f', 'lavfi', '-i', 'color=c=red:s=16x16:r=5:d=2',
          '-filter_complex', '[0:v][1:v]overlay=x=24:y=10:shortest=1',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', warpFile,
        ],
        (error) => (error ? reject(error) : resolve()),
      );
    });
    const added: Lines = { out: [], err: [] };
    expect(await run(['add', dir, '--asset', warpFile, '--at', '0', '--duration', '2', '--json'], makeIo(added))).toBe(0);
    const doc0 = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as { tracks: Array<{ clips: Array<{ id: string }> }> };
    const clipId = doc0.tracks[0]!.clips[0]!.id;
    const pins = JSON.stringify([{ x: 0.25, y: 0.5, keyframes: [] }, { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.65, y: 0.5 }] }]);
    const mesh = JSON.stringify({ cols: 3, rows: 3 });
    const liquify = JSON.stringify([{ mode: 'push', x: 0.5, y: 0.5, radius: 0.3, strength: 0.8, dx: 0.1, dy: 0 }]);
    const applied: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'apply', clipId, '--pins', pins, '--mesh', mesh, '--liquify', liquify, '--json'], makeIo(applied))).toBe(0);
    const doc = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as {
      tracks: Array<{ clips: Array<{ id: string; warp: { pins: Array<{ x: number; keyframes: Array<{ at: number; x: number }> }>; mesh: { cols: number; rows: number; points: Array<{ x: number; y: number }>; keyframes: unknown[] } | null; liquify: Array<{ mode: string; radius: number }> } | null }> }>;
    };
    const clip = doc.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!;
    expect(clip.warp).not.toBeNull();
    expect(clip.warp!.pins).toHaveLength(2);
    expect(clip.warp!.pins[1]!.keyframes[0]!.x).toBe(0.65);
    expect(clip.warp!.mesh!.cols).toBe(3);
    expect(clip.warp!.mesh!.points).toHaveLength(9);
    expect(clip.warp!.liquify[0]!.mode).toBe('push');
    expect(clip.warp!.liquify[0]!.radius).toBe(0.3);
    const shown: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'show', clipId], makeIo(shown))).toBe(0);
    const printed = JSON.parse(shown.out.join('\n')) as { pins: unknown[]; mesh: { cols: number } };
    expect(printed.pins).toHaveLength(2);
    expect(printed.mesh.cols).toBe(3);
    const dry: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'apply', clipId, '--liquify', JSON.stringify([{ mode: 'twirl', x: 0.5, y: 0.5, strength: 0.5 }]), '--no-store', '--json'], makeIo(dry))).toBe(0);
    const dryPrinted = JSON.parse(dry.out.join('\n')) as { liquify: Array<{ mode: string }>; pins: unknown[] };
    expect(dryPrinted.liquify[0]!.mode).toBe('twirl');
    expect(dryPrinted.pins).toEqual([]);
    const afterDry = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(afterDry.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.warp!.pins).toHaveLength(2);
    expect(await run(['warp', dir, 'rm', clipId], makeIo({ out: [], err: [] }))).toBe(0);
    const removed = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')) as typeof doc;
    expect(removed.tracks[0]!.clips.find((candidate) => candidate.id === clipId)!.warp).toBeNull();
    const noWarp: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'show', clipId], makeIo(noWarp))).toBe(0);
    expect(noWarp.out.join('\n')).toContain('has no warp');
    const badMesh: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'apply', clipId, '--mesh', '{"cols":9,"rows":3}'], makeIo(badMesh))).toBe(1);
    const badJson: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'apply', clipId, '--pins', 'not json'], makeIo(badJson))).toBe(2);
    const noClip: Lines = { out: [], err: [] };
    expect(await run(['warp', dir, 'apply', 'clp_none', '--pins', pins], makeIo(noClip))).toBe(1);
    expect(noClip.err.join('\n')).toContain('CLIP_NOT_FOUND');
    const noAction: Lines = { out: [], err: [] };
    expect(await run(['warp', dir], makeIo(noAction))).toBe(2);
  });
});
