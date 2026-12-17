import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import {
  loadManifest,
  saveManifest,
  scenePath,
  writeGeneratedSources,
  type Composition,
  type Manifest,
} from './manifest.js';
import { STARTER_SCENES } from './scenes.js';

/** What every tool hands back after touching a workspace: the list, in the caller's units. */
export type CompositionSummary = {
  id: string;
  src: string;
  export: string;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  /** Real time the composition covers, so a caller never has to divide. */
  seconds: number;
  /** The scene file is present and readable. A missing one renders as a failure, not a surprise. */
  scene: 'present' | 'missing';
  props?: Record<string, unknown>;
};

export type WorkspaceSummary = { dir: string; compositions: CompositionSummary[] };

function summarize(motionDir: string, manifest: Manifest, scenes: Set<string>): WorkspaceSummary {
  return {
    dir: motionDir,
    compositions: manifest.compositions.map((composition) => ({
      id: composition.id,
      src: composition.src,
      export: composition.export,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      durationInFrames: composition.durationInFrames,
      seconds: composition.durationInFrames / composition.fps,
      scene: scenes.has(composition.src) ? 'present' : 'missing',
      ...(composition.props === undefined ? {} : { props: composition.props }),
    })),
  };
}

async function existingScenes(manifest: Manifest, motionDir: string): Promise<Set<string>> {
  const present = new Set<string>();
  for (const composition of manifest.compositions) {
    try {
      await readFile(scenePath(motionDir, composition.src), 'utf8');
      present.add(composition.src);
    } catch {
      /* A scene that is gone is reported as missing, not thrown: the list stays readable. */
    }
  }
  return present;
}

/** Read the workspace. Works before `scaffold`, so asking first is always safe. */
export async function listCompositions(motionDir: string): Promise<WorkspaceSummary> {
  const manifest = await loadManifest(motionDir);
  return summarize(motionDir, manifest, await existingScenes(manifest, motionDir));
}

export type ScaffoldOptions = {
  /** Write the three starter compositions. Off leaves an empty workspace ready for `writeComposition`. */
  starters?: boolean;
};

/**
 * Prepare a motion workspace inside a project. Idempotent: a scene already on disk is left alone,
 * so running it twice never throws away work someone or the agent already put there.
 */
export async function scaffold(motionDir: string, options: ScaffoldOptions = {}): Promise<WorkspaceSummary> {
  const manifest = await loadManifest(motionDir);
  const known = new Map(manifest.compositions.map((composition) => [composition.id, composition]));

  if (options.starters !== false) {
    for (const starter of STARTER_SCENES) {
      const file = scenePath(motionDir, starter.composition.src);
      await mkdir(dirname(file), { recursive: true });
      try {
        await readFile(file, 'utf8');
      } catch {
        await writeFile(file, starter.code, 'utf8');
      }
      if (!known.has(starter.composition.id)) {
        known.set(starter.composition.id, starter.composition);
      }
    }
  }

  const next: Manifest = { compositions: [...known.values()] };
  const saved = await saveManifest(motionDir, next);
  await writeGeneratedSources(motionDir, saved);
  return summarize(motionDir, saved, await existingScenes(saved, motionDir));
}

/** One textual patch against the existing scene source. */
export type CompositionEdit = {
  /** Exact text to find in the current scene file. */
  find: string;
  /** Text that replaces it. */
  replace: string;
  /** Replace every occurrence instead of requiring a unique match. Defaults to false. */
  all?: boolean;
};

export type WriteCompositionOptions = {
  id: string;
  /** The whole scene source. Replaces whatever the file held before. Pass `code` or `edits`, not both. */
  code?: string;
  /** Patch edits applied to the existing scene source, in order. The scene file must already exist. */
  edits?: CompositionEdit[];
  /** Scene file relative to src/, for example `scenes/Burst.tsx`. Defaults to `scenes/<Id>.tsx`. */
  src?: string;
  /** Named export in that file. Defaults to `<PascalId>Scene`. */
  export?: string;
  width?: number;
  height?: number;
  fps?: number;
  durationInFrames?: number;
  props?: Record<string, unknown>;
};

/** The options `editComposition` takes: the id plus at least one edit, and optional manifest changes. */
export type EditCompositionOptions = Omit<WriteCompositionOptions, 'code' | 'edits'> & {
  edits: CompositionEdit[];
};

function previewText(value: string): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length <= 48 ? flat : `${flat.slice(0, 45)}…`;
}

/**
 * Apply patch edits to scene source. Every edit must match; a match that occurs more than once is
 * refused unless `all: true`, so a blind replace can never quietly rewrite the wrong place.
 */
export function applySceneEdits(source: string, edits: CompositionEdit[], id = 'scene'): string {
  let code = source;
  edits.forEach((edit, index) => {
    const label = `Edit #${index + 1} (find "${previewText(edit.find)}")`;
    if (edit.find === '') {
      throw new XuemintError('INVALID_ARGS', `Edit #${index + 1} has an empty find string: pass the exact text to replace.`, { id, index });
    }
    let count = 0;
    let at = code.indexOf(edit.find);
    while (at !== -1) {
      count += 1;
      at = code.indexOf(edit.find, at + edit.find.length);
    }
    if (count === 0) {
      throw new XuemintError(
        'INVALID_ARGS',
        `${label} did not match anything in composition "${id}". Read the scene (or a still) and pass text that appears exactly; find is case-sensitive and matches whitespace.`,
        { id, index, find: edit.find },
      );
    }
    if (count > 1 && edit.all !== true) {
      throw new XuemintError(
        'INVALID_ARGS',
        `${label} matched ${count} times in composition "${id}". Add more surrounding context to make it unique, or pass all: true to replace every occurrence.`,
        { id, index, matches: count },
      );
    }
    if (edit.all === true) {
      code = code.split(edit.find).join(edit.replace);
    } else {
      const first = code.indexOf(edit.find);
      code = code.slice(0, first) + edit.replace + code.slice(first + edit.find.length);
    }
  });
  return code;
}

/** `lower-third` becomes `LowerThird`: the default export name follows the composition id. */
export function defaultExportName(id: string): string {
  const pascal = id
    .split(/[^a-zA-Z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `${pascal === '' ? 'Scene' : pascal}Scene`;
}

/**
 * The names a scene file exports. Enough to tell a component written under another name from
 * one the generated root could never import; this is a textual check, not a parser.
 */
export function exportedNames(code: string): string[] {
  const names = new Set<string>();
  const declaration = /\bexport\s+(?:declare\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const match of code.matchAll(declaration)) names.add(match[1]!);
  const list = /\bexport\s*\{([^}]*)\}/g;
  for (const match of code.matchAll(list)) {
    for (const part of match[1]!.split(',')) {
      const piece = part.trim();
      if (piece === '') continue;
      const alias = piece.split(/\s+as\s+/);
      const name = (alias[1] ?? alias[0] ?? '').trim();
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) names.add(name);
    }
  }
  return [...names];
}

/**
 * The name the manifest should import for this file. An explicit or existing name is kept when
 * the code exports it; a new scene whose code exports one component under another name adopts
 * that name, so the generated root never points at `undefined`. Anything ambiguous is refused
 * with the names the file does export.
 */
function exportNameFor(code: string, wanted: string, explicit: boolean): string {
  const names = exportedNames(code);
  if (names.includes(wanted)) return wanted;
  const listed = names.length === 0 ? 'nothing' : names.join(', ');
  if (explicit) {
    throw new XuemintError(
      'INVALID_ARGS',
      `The scene code does not export "${wanted}". It exports ${listed}. Export "${wanted}" by name or pass export matching the code.`,
      { export: wanted, exports: names },
    );
  }
  if (names.length === 1) return names[0]!;
  const components = names.filter((name) => /^[A-Z]/.test(name));
  if (components.length === 1 && /\bexport\s+default\b/.test(code) === false) return components[0]!;
  if (/\bexport\s+default\b/.test(code) && names.length === 0) {
    throw new XuemintError(
      'INVALID_ARGS',
      'The scene uses `export default`; the generated root imports a named export. Write `export const YourScene = () => ...` (or pass export).',
      { exports: [] },
    );
  }
  throw new XuemintError(
    'INVALID_ARGS',
    `The scene must have one named component export: the manifest expects "${wanted}", and the file exports ${listed}. Export "${wanted}" by name or pass export matching the code.`,
    { export: wanted, exports: names },
  );
}

function defaultSrc(id: string): string {
  const file = id
    .split(/[^a-zA-Z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `scenes/${file === '' ? 'Scene' : file}.tsx`;
}

/**
 * Write one composition: its source file, its manifest entry, and the generated root that ties
 * them together. Everything the render needs is in place when this returns.
 */
export async function writeComposition(motionDir: string, options: WriteCompositionOptions): Promise<WorkspaceSummary> {
  if (options.code === undefined && (options.edits === undefined || options.edits.length === 0)) {
    throw new XuemintError('INVALID_ARGS', 'Pass code (the whole scene file) or edits (patches against the existing scene file).', {
      id: options.id,
    });
  }
  if (options.code !== undefined && options.edits !== undefined) {
    throw new XuemintError('INVALID_ARGS', 'Pass either code or edits, not both: replace the whole file, or patch it in place.', {
      id: options.id,
    });
  }

  const manifest = await loadManifest(motionDir);
  const existing = manifest.compositions.find((composition) => composition.id === options.id);

  const src = options.src ?? existing?.src ?? defaultSrc(options.id);
  /* Check the path before the code so a scene that leaves src/ is refused for that reason. */
  const file = scenePath(motionDir, src);

  let code: string;
  if (options.edits !== undefined) {
    let current: string;
    try {
      current = await readFile(file, 'utf8');
    } catch {
      throw new XuemintError(
        'INVALID_ARGS',
        `Cannot edit composition "${options.id}": no scene file exists at src/${src} yet. Pass code to create it first.`,
        { id: options.id, src },
      );
    }
    code = applySceneEdits(current, options.edits, options.id);
  } else {
    code = options.code!;
  }

  const wanted = options.export ?? existing?.export ?? defaultExportName(options.id);
  const exportName = exportNameFor(code, wanted, options.export !== undefined);

  const props = options.props ?? existing?.props;
  const composition: Composition = {
    id: options.id,
    src,
    export: exportName,
    width: options.width ?? existing?.width ?? 1920,
    height: options.height ?? existing?.height ?? 1080,
    fps: options.fps ?? existing?.fps ?? 30,
    durationInFrames: options.durationInFrames ?? existing?.durationInFrames ?? 150,
    ...(props === undefined ? {} : { props }),
  };

  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, code, 'utf8');

  const compositions = [...manifest.compositions.filter((entry) => entry.id !== composition.id), composition];
  const saved = await saveManifest(motionDir, { compositions });
  await writeGeneratedSources(motionDir, saved);
  return summarize(motionDir, saved, await existingScenes(saved, motionDir));
}

/** Patch an existing composition's scene source with find/replace edits, without resending the file. */
export async function editComposition(motionDir: string, options: EditCompositionOptions): Promise<WorkspaceSummary> {
  return writeComposition(motionDir, { ...options, edits: options.edits });
}

export type RemoveCompositionOptions = {
  id: string;
  /** Also delete the scene file when no other composition points at it. Defaults to false so drafts stay recoverable. */
  deleteScene?: boolean;
};

/** Drop a composition from the manifest, regenerate the root, and optionally remove its scene file. */
export async function removeComposition(motionDir: string, options: RemoveCompositionOptions): Promise<WorkspaceSummary> {
  const manifest = await loadManifest(motionDir);
  const found = manifest.compositions.find((composition) => composition.id === options.id);
  if (found === undefined) {
    const ids = manifest.compositions.map((composition) => composition.id);
    throw new XuemintError(
      'INVALID_ARGS',
      `No composition named "${options.id}" in this motion workspace. ${ids.length === 0 ? 'The workspace is empty.' : `Available: ${ids.join(', ')}.`}`,
      { composition: options.id, available: ids },
    );
  }
  const compositions = manifest.compositions.filter((composition) => composition.id !== options.id);
  const saved = await saveManifest(motionDir, { compositions });
  await writeGeneratedSources(motionDir, saved);
  if (options.deleteScene === true && !saved.compositions.some((composition) => composition.src === found.src)) {
    await rm(scenePath(motionDir, found.src), { force: true });
  }
  return summarize(motionDir, saved, await existingScenes(saved, motionDir));
}

/** The composition a render asked for, answered with the ids it can use instead. */
export function requireComposition(manifest: Manifest, id: string): Composition {
  const found = manifest.compositions.find((composition) => composition.id === id);
  if (found === undefined) {
    const ids = manifest.compositions.map((composition) => composition.id);
    throw new XuemintError(
      'INVALID_ARGS',
      `No composition named "${id}" in this motion workspace. ${ids.length === 0 ? 'The workspace is empty: run motion_init or motion_write first.' : `Available: ${ids.join(', ')}.`}`,
      { composition: id, available: ids },
    );
  }
  return found;
}