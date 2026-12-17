import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadManifest, rootSource } from '../src/manifest.js';
import {
  applySceneEdits,
  defaultExportName,
  editComposition,
  listCompositions,
  removeComposition,
  requireComposition,
  scaffold,
  writeComposition,
} from '../src/scaffold.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xuemint-motion-scaffold-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('scaffold', () => {
  it('writes the three starters, their sources and a root that names them all', async () => {
    const workspace = await scaffold(dir);

    expect(workspace.compositions.map((entry) => entry.id)).toEqual(['title', 'lower-third', 'kinetic-text']);
    expect(workspace.compositions.every((entry) => entry.scene === 'present')).toBe(true);

    for (const entry of workspace.compositions) {
      const code = await readFile(join(dir, 'src', entry.src), 'utf8');
      /* Every generated scene needs React in scope: the bundler compiles JSX the classic way. */
      expect(code).toContain("import React from 'react';");
      expect(code).toContain(`export const ${entry.export}`);
    }

    const root = await readFile(join(dir, 'src', 'Root.tsx'), 'utf8');
    for (const entry of workspace.compositions) expect(root).toContain(`id="${entry.id}"`);
  });

  it('reports real seconds next to the frame count', async () => {
    const workspace = await scaffold(dir);
    const title = workspace.compositions.find((entry) => entry.id === 'title')!;
    expect(title).toMatchObject({ fps: 30, durationInFrames: 150, seconds: 5 });
  });

  it('keeps a scene someone already edited when it runs again', async () => {
    await scaffold(dir);
    await writeFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'export const TitleScene = () => null;', 'utf8');

    await scaffold(dir);

    expect(await readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).toContain('() => null');
    expect((await loadManifest(dir)).compositions).toHaveLength(3);
  });

  it('leaves an empty workspace when the starters are not wanted', async () => {
    const workspace = await scaffold(dir, { starters: false });
    expect(workspace.compositions).toEqual([]);
  });

  it('marks a scene the file system no longer has', async () => {
    const workspace = await scaffold(dir);
    await unlink(join(dir, 'src', workspace.compositions[0]!.src));
    const after = await listCompositions(dir);
    expect(after.compositions[0]).toMatchObject({ scene: 'missing' });
  });
});

describe('writeComposition', () => {
  it('derives the file name and export from the id when neither is given', async () => {
    const workspace = await writeComposition(dir, {
      id: 'end-card',
      code: 'export const EndCardScene = () => null;',
    });

    const written = workspace.compositions.find((entry) => entry.id === 'end-card')!;
    expect(written).toMatchObject({ src: 'scenes/EndCard.tsx', export: 'EndCardScene' });
    await expect(readFile(join(dir, 'src', 'scenes', 'EndCard.tsx'), 'utf8')).resolves.toContain('EndCardScene');
  });

  it('fills in a sensible canvas so a call can carry only the code', async () => {
    const workspace = await writeComposition(dir, { id: 'burst', code: 'export const BurstScene = () => null;' });
    expect(workspace.compositions[0]).toMatchObject({ width: 1920, height: 1080, fps: 30, durationInFrames: 150 });
  });

  it('replaces the source of an existing composition and leaves the others alone', async () => {
    await scaffold(dir);
    const workspace = await writeComposition(dir, {
      id: 'title',
      code: 'export const TitleScene = () => null; // second draft',
    });

    expect(workspace.compositions).toHaveLength(3);
    expect(workspace.compositions.find((entry) => entry.id === 'title')!.seconds).toBe(5);
    await expect(readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).resolves.toContain('second draft');
  });

  it('keeps the manifest and the generated root in step', async () => {
    await writeComposition(dir, { id: 'burst', code: 'export const BurstScene = () => null;' });
    const manifest = await loadManifest(dir);
    expect(rootSource(manifest)).toContain('id="burst"');
  });

  it('carries props through to the manifest so a render can drive the scene', async () => {
    const workspace = await writeComposition(dir, {
      id: 'burst',
      code: 'export const BurstScene = () => null;',
      props: { headline: 'Tonight' },
    });
    expect(workspace.compositions[0]!.props).toEqual({ headline: 'Tonight' });
  });

  it('refuses a scene path that leaves the workspace', async () => {
    await expect(
      writeComposition(dir, { id: 'burst', code: 'x', src: '../outside.tsx' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('adopts the single component the code exports when the id would name another', async () => {
    const workspace = await writeComposition(dir, {
      id: 'media1',
      code: 'export const MediaScene1 = () => null;',
    });
    expect(workspace.compositions[0]).toMatchObject({ src: 'scenes/Media1.tsx', export: 'MediaScene1' });
    expect(rootSource(await loadManifest(dir))).toContain('import { MediaScene1 } from \'./scenes/Media1\'');
  });

  it('picks the component out of a file that also exports helpers', async () => {
    const workspace = await writeComposition(dir, {
      id: 'media2',
      code: 'export const accent = "#4F46E5";\nexport function helper() { return 1; }\nexport const Hero = () => null;',
    });
    expect(workspace.compositions[0]).toMatchObject({ export: 'Hero' });
  });

  it('honours an explicit export and refuses one the code does not have', async () => {
    await expect(
      writeComposition(dir, {
        id: 'media3',
        code: 'export const MediaScene3 = () => null;',
        export: 'Media3Scene',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });

    const workspace = await writeComposition(dir, {
      id: 'media3',
      code: 'export const MediaScene3 = () => null;',
      export: 'MediaScene3',
    });
    expect(workspace.compositions[0]).toMatchObject({ export: 'MediaScene3' });
  });

  it('refuses ambiguous or default-only exports with the names it found', async () => {
    await expect(
      writeComposition(dir, { id: 'two', code: 'export const A = () => null;\nexport const B = () => null;' }),
    ).rejects.toThrow(/exports A, B/);
    await expect(
      writeComposition(dir, { id: 'default-only', code: 'export default () => null;' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });
});

describe('applySceneEdits', () => {
  it('replaces one unique match and leaves the rest of the file alone', () => {
    const source = 'const a = 1;\nconst b = 2;\n';
    expect(applySceneEdits(source, [{ find: 'const b = 2;', replace: 'const b = 3;' }])).toBe('const a = 1;\nconst b = 3;\n');
  });

  it('applies edits in order so a later find sees an earlier replacement', () => {
    const source = 'hello world';
    const out = applySceneEdits(source, [
      { find: 'hello', replace: 'goodbye' },
      { find: 'goodbye world', replace: 'farewell' },
    ]);
    expect(out).toBe('farewell');
  });

  it('refuses a find that matches nothing and refuses an ambiguous find unless all is true', () => {
    expect(() => applySceneEdits('const a = 1;', [{ find: 'const z = 9;', replace: '' }])).toThrow(/did not match/);
    expect(() => applySceneEdits('x\nx\n', [{ find: 'x', replace: 'y' }])).toThrow(/matched 2 times/);
    expect(applySceneEdits('x\nx\n', [{ find: 'x', replace: 'y', all: true }])).toBe('y\ny\n');
  });

  it('refuses an empty find', () => {
    expect(() => applySceneEdits('abc', [{ find: '', replace: 'x' }])).toThrow(/empty find/);
  });
});

describe('editComposition', () => {
  it('patches an existing scene in place and keeps the manifest geometry', async () => {
    await scaffold(dir);
    const workspace = await editComposition(dir, {
      id: 'title',
      edits: [{ find: "title = 'Xuemint Studio'", replace: "title = 'Opening Night'" }],
    });
    const title = workspace.compositions.find((entry) => entry.id === 'title')!;
    expect(title).toMatchObject({ width: 1920, height: 1080, fps: 30 });
    await expect(readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).resolves.toContain("title = 'Opening Night'");
  });

  it('refuses to patch a scene that does not exist yet', async () => {
    await expect(
      editComposition(dir, { id: 'ghost', edits: [{ find: 'a', replace: 'b' }] }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('refuses code and edits together, or neither', async () => {
    await expect(
      writeComposition(dir, { id: 'both', code: 'export const BothScene = () => null;', edits: [{ find: 'a', replace: 'b' }] }),
    ).rejects.toThrow(/either code or edits/);
    await expect(writeComposition(dir, { id: 'neither' })).rejects.toThrow(/Pass code.*or edits/);
  });

  it('leaves the file untouched when an edit fails partway through', async () => {
    await scaffold(dir);
    const before = await readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8');
    await expect(
      editComposition(dir, {
        id: 'title',
        edits: [
          { find: 'Xuemint Studio', replace: 'Changed', all: true },
          { find: 'does-not-exist-anywhere', replace: 'x' },
        ],
      }),
    ).rejects.toThrow(/did not match/);
    expect(await readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).toBe(before);
  });
});

describe('removeComposition', () => {
  it('drops the composition from the manifest and regenerates the root, keeping the scene file by default', async () => {
    await scaffold(dir);
    const workspace = await removeComposition(dir, { id: 'title' });
    expect(workspace.compositions.map((entry) => entry.id)).toEqual(['lower-third', 'kinetic-text']);
    expect(rootSource(await loadManifest(dir))).not.toContain('id="title"');
    await expect(readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).resolves.toContain('TitleScene');
  });

  it('deletes the scene file only when asked', async () => {
    await scaffold(dir);
    await removeComposition(dir, { id: 'title', deleteScene: true });
    await expect(readFile(join(dir, 'src', 'scenes', 'Title.tsx'), 'utf8')).rejects.toThrow();
  });

  it('answers a missing composition with the available ids', async () => {
    await scaffold(dir);
    await expect(removeComposition(dir, { id: 'nope' })).rejects.toThrow(/title, lower-third, kinetic-text/);
  });
});

describe('requireComposition', () => {
  it('names the ids that are available when the one asked for is not', async () => {
    await scaffold(dir);
    const manifest = await loadManifest(dir);
    expect(() => requireComposition(manifest, 'nope')).toThrow(/title, lower-third, kinetic-text/);
  });

  it('says the workspace is empty rather than listing nothing', async () => {
    expect(() => requireComposition({ compositions: [] }, 'nope')).toThrow(/run motion_init or motion_write/);
  });
});

describe('defaultExportName', () => {
  it('turns an id into an identifier', () => {
    expect(defaultExportName('title')).toBe('TitleScene');
    expect(defaultExportName('lower-third')).toBe('LowerThirdScene');
    expect(defaultExportName('logo3d')).toBe('Logo3dScene');
  });
});