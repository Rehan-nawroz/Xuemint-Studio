import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  carryStudioSettings,
  readStoredRoot,
  studioRoot,
  studioUiDir,
  workspaceFile,
  writeStoredRoot,
} from '../src/paths.js';

const app = {
  getPath: (name: 'videos' | 'userData') => (name === 'userData' ? join('C:/Users/ana/AppData/Roaming/Xuemint Studio') : join('C:/Users/ana/Videos')),
};

describe('studio paths', () => {
  it('puts the studio root under the user videos folder', () => {
    expect(studioRoot(app)).toBe(join('C:/Users/ana/Videos', 'Xuemint'));
  });

  it('honours an explicit studio root', () => {
    expect(studioRoot(app, { XUEMINT_STUDIO_ROOT: ' C:/scratch/xuemint ' }))
      .toBe(resolve('C:/scratch/xuemint'));
  });

  it('uses the remembered projects folder before the Videos default, and the env override before both', () => {
    expect(studioRoot(app, {}, 'D:/Xuemint Projects')).toBe(resolve('D:/Xuemint Projects'));
    expect(studioRoot(app, { XUEMINT_STUDIO_ROOT: 'C:/scratch/xuemint' }, 'D:/Xuemint Projects'))
      .toBe(resolve('C:/scratch/xuemint'));
    expect(studioRoot(app, {}, '   ')).toBe(join('C:/Users/ana/Videos', 'Xuemint'));
    expect(studioRoot(app, {}, 'relative/path')).toBe(join('C:/Users/ana/Videos', 'Xuemint'));
  });

  it('reads the built UI from the package and from its sibling in development', () => {
    const packaged = { isPackaged: true, getAppPath: () => join('C:/Program Files/Xuemint/resources/app.asar') };
    const development = { isPackaged: false, getAppPath: () => join('C:/repo/packages/desktop') };

    expect(studioUiDir(packaged)).toBe(join('C:/Program Files/Xuemint/resources/app.asar', 'dist', 'ui'));
    expect(studioUiDir(development)).toBe(resolve('C:/repo/packages/ui/dist'));
  });

  it('lets an explicit UI directory win', () => {
    const development = { isPackaged: false, getAppPath: () => join('C:/repo/packages/desktop') };
    expect(studioUiDir(development, { XUEMINT_STUDIO_UI: ' C:/preview/ui ' }))
      .toBe(resolve('C:/preview/ui'));
  });
});

describe('remembered projects folder', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-workspace-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('lives beside the window state in the app user data folder', () => {
    expect(workspaceFile(app)).toBe(join('C:/Users/ana/AppData/Roaming/Xuemint Studio', 'workspace-root.txt'));
  });

  it('round-trips a chosen folder and answers null when nothing was saved', async () => {
    const file = join(dir, 'nested', 'workspace-root.txt');
    expect(readStoredRoot(file)).toBeNull();
    const chosen = join(dir, 'Films');
    writeStoredRoot(file, chosen);
    expect(readStoredRoot(file)).toBe(resolve(chosen));
    await expect(readFile(file, 'utf8')).resolves.toBe(`${resolve(chosen)}\n`);
  });

  it('reads the UTF-16 file the Windows installer writes', async () => {
    const file = join(dir, 'workspace-root.txt');
    const chosen = join(dir, 'Installer Choice');
    /* BOM + UTF-16LE, the shape FileWriteUTF16LE /BOM produces. */
    const payload = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(chosen, 'utf16le')]);
    await writeFile(file, payload);
    expect(readStoredRoot(file)).toBe(resolve(chosen));
  });

  it('ignores a file that holds a relative path', async () => {
    const file = join(dir, 'workspace-root.txt');
    await writeFile(file, 'not/absolute\n', 'utf8');
    expect(readStoredRoot(file)).toBeNull();
  });
});

describe('carrying studio preferences to a new projects folder', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xuemint-carry-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('copies providers and keys to an empty folder and leaves existing files alone', async () => {
    const from = join(dir, 'old');
    const to = join(dir, 'new');
    await mkdir(join(from, '.xuemint'), { recursive: true });
    await writeFile(join(from, '.xuemint', 'settings.json'), '{"defaultProvider":"openai"}', 'utf8');
    await writeFile(join(from, '.xuemint', 'secrets.json'), '{"openai":"sk-old"}', 'utf8');

    carryStudioSettings(from, to);
    await expect(readFile(join(to, '.xuemint', 'settings.json'), 'utf8')).resolves.toBe('{"defaultProvider":"openai"}');
    await expect(readFile(join(to, '.xuemint', 'secrets.json'), 'utf8')).resolves.toBe('{"openai":"sk-old"}');

    await writeFile(join(to, '.xuemint', 'settings.json'), '{"defaultProvider":"anthropic"}', 'utf8');
    await writeFile(join(from, '.xuemint', 'secrets.json'), '{"openai":"sk-newer"}', 'utf8');
    carryStudioSettings(from, to);
    await expect(readFile(join(to, '.xuemint', 'settings.json'), 'utf8')).resolves.toBe('{"defaultProvider":"anthropic"}');
    await expect(readFile(join(to, '.xuemint', 'secrets.json'), 'utf8')).resolves.toBe('{"openai":"sk-old"}');
  });

  it('does nothing when there is nothing to carry', async () => {
    const from = join(dir, 'empty');
    const to = join(dir, 'fresh');
    expect(() => carryStudioSettings(from, to)).not.toThrow();
    await expect(readFile(join(to, '.xuemint', 'settings.json'), 'utf8')).rejects.toThrow();
  });
});
