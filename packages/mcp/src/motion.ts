import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { XuemintError, newId, type Project } from '@xuemint/schema';
import { z } from 'zod';
import {
  compareToReference,
  detectCuts,
  inspectFilm,
  matchReferenceShot,
  safeWavName,
  synthesizeScore,
  type ScoreCue,
  type ScoreKey,
  type ScoreMood,
} from '@xuemint/render';
import type { MotionBridge, MotionRenderResult, MotionWorkspace } from '@xuemint/motion';
import type { ToolDefinition, ToolDeps, ToolResult } from './tools.js';
import { timelineOf, withStore } from './tools.js';

/**
 * Motion graphics over Remotion: write a composition (whole file or patches), preview stills, score
 * it, render it to mp4, inspect the result, and drop the mp4 into the project like any other
 * source. Same vocabulary as the rest of the surface, so an MCP host can build a finished film
 * without leaving the protocol.
 */

const DEFAULT_AUTHOR = { kind: 'agent', name: 'mcp' } as const;

const PROJECT = z
  .string()
  .min(1)
  .describe('Project directory: absolute, or relative to the server working directory.');

const BASE_REVISION = z
  .number()
  .int()
  .nonnegative()
  .optional()
  .describe('The revision the caller read. A write built on an older revision is refused, not merged.');

const COMPOSITION = z
  .string()
  .min(1)
  .max(64)
  .describe('The composition id, for example `title`. A render names one from the manifest.');

const WIDTH = z.number().int().min(16).max(7680).optional();
const HEIGHT = z.number().int().min(16).max(4320).optional();
const FPS = z.number().int().min(1).max(120).optional();
const FRAMES = z.number().int().min(1).max(108_000).optional();
const PROPS = z
  .record(z.unknown())
  .optional()
  .describe('The scene reads these as props, for example {"title": "Opening night"}. A render can override them.');

const INIT = z
  .object({
    project: PROJECT,
    starters: z
      .boolean()
      .optional()
      .describe('Also write the three starter compositions to copy from. Defaults to true.'),
  })
  .strict();

const EDIT = z
  .object({
    find: z
      .string()
      .min(1)
      .max(4000)
      .describe('Exact text to find in the current scene file. Case- and whitespace-sensitive.'),
    replace: z.string().max(8000).describe('Text that replaces the match.'),
    all: z
      .boolean()
      .optional()
      .describe('Replace every occurrence. Defaults to false, where a find that matches more than once is refused as ambiguous.'),
  })
  .strict();

const WRITE_INPUT = z
  .object({
    project: PROJECT,
    composition: COMPOSITION,
    code: z
      .string()
      .min(1)
      .max(200_000)
      .optional()
      .describe(
        'The whole scene file: a React component exported by name, for example `export const OpenerScene = () => ...`. JSX needs `import React from "react"`. The manifest imports the component by name: the single component the file exports is adopted automatically, or pass `export` when the file exports more than one. Pass `code` or `edits`, not both.',
      ),
    edits: z
      .array(EDIT)
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Patch edits against the existing scene file, applied in order: [{ find, replace, all? }]. A find with no match or an ambiguous match (unless all: true) fails the whole call so nothing half-applies. Requires the scene to exist already.',
      ),
    src: z.string().min(1).max(200).optional().describe('Scene file under src/, for example `scenes/Burst.tsx`. Derived from the id when omitted.'),
    export: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('The named export the generated root imports. Derived from the id when omitted; when the code exports one component under another name, that name is used instead.'),
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    durationInFrames: FRAMES,
    props: PROPS,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.code === undefined && value.edits === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['code'], message: 'Pass code (the whole scene file) or edits (patches against the existing scene).' });
    }
    if (value.code !== undefined && value.edits !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['edits'], message: 'Pass either code or edits, not both: replace the whole file, or patch it in place.' });
    }
  });

const LIST = z.object({ project: PROJECT }).strict();

const REMOVE = z
  .object({
    project: PROJECT,
    composition: COMPOSITION,
    deleteScene: z
      .boolean()
      .optional()
      .describe('Also delete the scene file when no other composition uses it. Defaults to false so the file stays recoverable.'),
  })
  .strict();

const STAGE = z
  .object({
    project: PROJECT,
    assetId: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('A project media asset to copy into the motion workspace, for example `ast_a`. Pass assetId or path, not both.'),
    path: z
      .string()
      .min(1)
      .max(400)
      .optional()
      .describe('Any file to stage by path: project-relative (for example `assets/logo.png`) or an absolute path (for example `/path/to/song.wav`). Secret and credential files are refused.'),
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('Destination name under motion/public, optionally with subfolders, for example `brand/logo.png` or `song.wav`. Sanitised; the source extension is appended when missing.'),
    folder: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('Destination folder under motion/public, for example `brand`, `audio` or `clips/brand`. Defaults to the folder in `name`, or `clips`.'),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.assetId === undefined && value.path === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['assetId'], message: 'Pass assetId (a project media asset) or path (any file).' });
    }
    if (value.assetId !== undefined && value.path !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['path'], message: 'Pass either assetId or path, not both.' });
    }
  });

const STILL = z
  .object({
    project: PROJECT,
    composition: COMPOSITION,
    frames: z
      .array(z.number().int().min(0))
      .min(1)
      .max(12)
      .optional()
      .describe('0-based frame numbers to render, for example [0, 45, 89].'),
    times: z
      .array(z.number().finite().nonnegative())
      .min(1)
      .max(12)
      .optional()
      .describe('Timestamps in seconds to render, for example [0.5, 2, 4.9]. Each resolves to the nearest frame.'),
    format: z.enum(['png', 'jpeg', 'webp']).optional().describe('Image format. Defaults to png.'),
    outDir: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('Folder for the still files, inside the project. Defaults to motion/out/stills.'),
    scale: z.number().finite().gt(0).max(1).optional().describe('Downscale factor, 0 < scale <= 1. Defaults to 1.'),
    props: z.record(z.unknown()).optional().describe('Props for these stills only; the manifest defaults stay untouched.'),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.frames === undefined || value.frames.length === 0) && (value.times === undefined || value.times.length === 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['frames'], message: 'Pass frames (0-based) or times (seconds) to render stills.' });
    }
  });

const SCORE_CUE = z
  .object({
    at: z.number().finite().nonnegative().describe('When the cue lands, in seconds on the film clock.'),
    kind: z
      .enum(['hit', 'whoosh', 'click', 'type', 'chime', 'riser', 'drop'])
      .describe('Sound kind: hit/drop for cuts and reveals, whoosh for camera moves, click/type for UI interactions, chime for confirmations, riser for build-ups leading into `at`.'),
    gain: z.number().finite().gt(0).max(2).optional().describe('Relative loudness, 0.2 to 1.5; defaults to 1.'),
  })
  .strict();

const SCORE = z
  .object({
    project: PROJECT,
    duration: z.number().finite().min(2).max(120).describe('Total length of the score in seconds, matching the film.'),
    bpm: z.number().finite().min(60).max(180).optional().describe('Tempo in beats per minute; defaults to 118.'),
    key: z.enum(['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb']).optional().describe('Musical key; defaults to C.'),
    mood: z
      .enum(['warm-pulse', 'crisp-minimal', 'cinematic-swell', 'kinetic-groove'])
      .optional()
      .describe('Musical texture and groove; defaults to warm-pulse.'),
    cues: z
      .array(SCORE_CUE)
      .max(120)
      .optional()
      .describe('Frame-synced sound cues (hits, whooshes, clicks, typing taps, chimes, risers) placed on the same clock as the picture.'),
    name: z.string().min(1).max(80).optional().describe('Output WAV name, for example score.wav. Defaults to score.wav.'),
    stage: z
      .boolean()
      .optional()
      .describe('Also copy into motion/public/audio/ so a scene can play it with staticFile("audio/..."). Defaults to true.'),
  })
  .strict();

const RENDER = z
  .object({
    project: PROJECT,
    baseRevision: BASE_REVISION,
    composition: COMPOSITION,
    out: z.string().min(1).optional().describe('Where to write the mp4, relative to the project. Defaults to motion/out/<id>.mp4.'),
    props: z.record(z.unknown()).optional().describe('Props for this render only; the ones in the manifest are the defaults.'),
    scale: z.number().finite().gt(0).max(1).optional().describe('Downscale factor. 0.5 is a draft at a quarter of the pixels; the result reports the actual output size.'),
    place: z
      .boolean()
      .optional()
      .describe('Put the rendered clip on the timeline. Defaults to true. Set false to render only: no asset import, no timeline change, same project revision.'),
    importAsset: z
      .boolean()
      .optional()
      .describe('For place: false — also import the rendered mp4 into the project media library (adds an asset, no timeline change). Defaults to false. A placed render always imports.'),
    trackId: z.string().min(1).optional().describe('The track it lands on. Defaults to the first unlocked video track.'),
    start: z.number().finite().nonnegative().optional().describe('Where it begins, in seconds. Defaults to after what the track already holds.'),
  })
  .strict();

const INSPECT = z
  .object({
    project: PROJECT,
    file: z
      .string()
      .min(1)
      .max(400)
      .describe('Rendered video file inside the project, relative to it: for example `motion/out/promo.mp4` or `out/film.mp4`.'),
    times: z
      .array(z.number().finite().nonnegative())
      .min(1)
      .max(12)
      .optional()
      .describe('Timestamps in seconds to sample. Omit to check the first frame, the last frame, and evenly spaced interior frames.'),
    sheet: z
      .boolean()
      .optional()
      .describe('Also write a contact sheet PNG (to out/inspect-sheet.png unless sheetPath says otherwise). Defaults to true.'),
    sheetPath: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe('Where to write the contact sheet PNG, relative to the project directory; defaults to out/inspect-sheet.png.'),
    reference: z
      .string()
      .min(1)
      .max(400)
      .optional()
      .describe('Optional reference video path inside the project to compare against frame by frame (reports grayscale Pearson correlation mean/min/max and weak stretches).'),
    compareFps: z
      .number()
      .finite()
      .min(1)
      .max(60)
      .optional()
      .describe('Sampling fps for reference comparison (1..60). Defaults to 10.'),
    detectCuts: z
      .boolean()
      .optional()
      .describe('Detect hard cuts in the video (or in `reference` when provided). Defaults to false.'),
    cutsFps: z
      .number()
      .finite()
      .min(1)
      .max(60)
      .optional()
      .describe('Sampling fps for cut detection (1..60). Defaults to 15.'),
    cutsThreshold: z
      .number()
      .finite()
      .min(1)
      .max(255)
      .optional()
      .describe('Frame-difference threshold for cut detection (1..255). Defaults to 22.'),
    matchSource: z
      .object({
        file: z.string().min(1).max(400).describe('Source video path inside the project to search.'),
        at: z.number().finite().nonnegative().describe('Reference timestamp in seconds to locate in the source.'),
        searchStart: z.number().finite().nonnegative().optional(),
        searchEnd: z.number().finite().nonnegative().optional(),
      })
      .strict()
      .optional()
      .describe('Find which timestamp in a source video best matches `reference` (or `file`) at `at` seconds.'),
  })
  .strict();

/** Remotion only loads when a motion tool runs; the type keeps the tool layer honest about it. */
export async function motionBridge(deps: ToolDeps): Promise<MotionBridge> {
  if (deps.motion !== undefined) return deps.motion;
  const module = await import('@xuemint/motion');
  return module;
}

function changed(project: Project, extra: Record<string, unknown>): Record<string, unknown> {
  return { ...extra, timeline: timelineOf(project) };
}

function motionDirOf(dir: string): string {
  return join(dir, 'motion');
}

/** Our own failures first, then zod validation, so a bad argument comes back as a coded answer. */
function failureResult(error: unknown): ToolResult {
  if (error instanceof XuemintError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  if (error instanceof z.ZodError) {
    return {
      ok: false,
      code: 'INVALID_ARGS',
      message: error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; '),
      details: { issues: error.issues },
    };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

function posixRelative(root: string, target: string): string {
  return relative(root, target).split(sep).join('/');
}

/** An absolute or relative path that must stay inside the project directory. */
function insideProject(root: string, given: string, label: string): string {
  const target = resolve(root, given);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `${label} "${given}" must stay inside the project directory.`, { [label]: given });
  }
  return target;
}

/* ---------------------------------------------------------------------------------------------- */
/* Staging                                                                                        */
/* ---------------------------------------------------------------------------------------------- */

const SECRET_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx', '.gpg', '.asc']);
const SECRET_BASENAMES = new Set(['.npmrc', '.netrc', '.pgpass', '.htpasswd', '.git-credentials']);
const SECRET_DIRS = new Set(['.git', '.ssh', '.aws', '.gnupg', '.kube', '.docker']);
const SECRET_WORDS = /(^|[._-])(secret|secrets|credential|credentials|private[-_]?key)([._-]|$)/i;

/** Why a file must not be staged, or null when it looks like an ordinary asset. */
function secretReason(filePath: string): string | null {
  const segments = filePath.split(/[\\/]+/).filter((segment) => segment !== '');
  if (segments.some((segment) => SECRET_DIRS.has(segment.toLowerCase()))) return 'it lives in a credential-style folder';
  const lower = (segments[segments.length - 1] ?? '').toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.')) return 'it is a .env file';
  if (SECRET_BASENAMES.has(lower)) return `it is a ${lower} credentials file`;
  const ext = extname(lower);
  if (SECRET_EXTENSIONS.has(ext)) return `it has a key or certificate extension (${ext})`;
  if (/^(id_rsa|id_ed25519|id_dsa|id_ecdsa)(\.pub)?$/.test(lower)) return 'it is an SSH key';
  if (lower.includes('service-account') || lower.includes('service_account')) return 'it looks like a service-account key';
  const stem = lower.replace(/\.[^.]+$/, '');
  if (SECRET_WORDS.test(stem)) return 'its name looks like a secret or credential';
  return null;
}

function sanitizeSegment(value: string): string {
  return value
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+/, '')
    .replace(/^-+|-+$/g, '');
}

type StageDestination = { folder: string; file: string; publicPath: string };

/**
 * Resolve where a staged file lands under motion/public. `name` may carry a folder (`brand/logo.png`);
 * `folder` overrides it. Both are sanitised segment by segment so no `..` can escape public/.
 */
function stageDestination(
  givenName: string | undefined,
  givenFolder: string | undefined,
  ext: string,
  fallbackBase: string,
): StageDestination {
  const nameSegments = (givenName ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '' && segment !== '.' && segment !== '..');
  const filePart = nameSegments.length > 0 ? nameSegments[nameSegments.length - 1]! : '';
  const rawFolder =
    givenFolder === undefined
      ? nameSegments.slice(0, -1)
      : givenFolder.replace(/\\/g, '/').split('/');
  const folderSegments = rawFolder
    .map(sanitizeSegment)
    .filter((segment) => segment !== '' && segment !== '.' && segment !== '..');

  let file = sanitizeSegment(filePart === '' ? fallbackBase : filePart);
  if (file === '') file = 'clip';
  if (!file.toLowerCase().endsWith(ext.toLowerCase())) file += ext;
  const folder = folderSegments.length === 0 ? 'clips' : folderSegments.join('/');
  return { folder, file, publicPath: `${folder}/${file}` };
}

function kindOf(file: string): 'video' | 'audio' | 'image' | 'file' {
  const ext = extname(file).toLowerCase();
  if (['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi'].includes(ext)) return 'video';
  if (['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus'].includes(ext)) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.bmp'].includes(ext)) return 'image';
  return 'file';
}

/* ---------------------------------------------------------------------------------------------- */
/* Tools                                                                                          */
/* ---------------------------------------------------------------------------------------------- */

function initTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_init',
    title: 'motion.init',
    description:
      'Start motion graphics inside a project: a Remotion workspace with three starter compositions to copy and edit. Safe to call twice; scenes already on disk are kept.',
    inputSchema: INIT,
    annotations: { title: 'motion.init', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof INIT>;
      try {
        parsed = INIT.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace = await bridge.scaffold(motionDirOf(store.dir), {
          ...(parsed.starters === undefined ? {} : { starters: parsed.starters }),
        });
        return { ok: true, revision: store.read().revision, data: changed(store.read(), { workspace }) };
      });
    },
  };
}

function writeTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_write',
    title: 'motion.write',
    description:
      'Write or patch one motion-graphics composition: its scene source and its place in the manifest. Pass `code` to write the whole file, or `edits` ([{ find, replace, all? }]) to patch the existing file in place — a find that misses or matches more than once (unless all: true) fails without changing anything. Creates the composition when the id is new, updates it when it is not. The scene exports a React component; use `import React from "react"`.',
    inputSchema: WRITE_INPUT,
    annotations: { title: 'motion.write', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof WRITE_INPUT>;
      try {
        parsed = WRITE_INPUT.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      const { export: exportName, project: _project, composition, code, edits, ...rest } = parsed;
      const common = { ...rest, id: composition, ...(exportName === undefined ? {} : { export: exportName }) };
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace =
          edits !== undefined
            ? await bridge.editComposition(motionDirOf(store.dir), { ...common, edits })
            : await bridge.writeComposition(motionDirOf(store.dir), { ...common, code: code! });
        return { ok: true, revision: store.read().revision, data: changed(store.read(), { workspace }) };
      });
    },
  };
}

function listTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_list',
    title: 'motion.list',
    description:
      'List the motion-graphics compositions in a project: ids, sizes, frame counts, real seconds, and whether the scene source is there. A read; nothing changes.',
    inputSchema: LIST,
    annotations: { title: 'motion.list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof LIST>;
      try {
        parsed = LIST.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace = await bridge.listCompositions(motionDirOf(store.dir));
        return { ok: true, revision: store.read().revision, data: { workspace } };
      });
    },
  };
}

function removeTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_remove',
    title: 'motion.remove',
    description:
      'Remove a composition from the motion manifest and regenerate the Remotion root. Set deleteScene to true to also delete the scene file when nothing else uses it (defaults to false, so the file stays on disk and can be re-registered with motion_write).',
    inputSchema: REMOVE,
    annotations: { title: 'motion.remove', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof REMOVE>;
      try {
        parsed = REMOVE.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace = await bridge.removeComposition(motionDirOf(store.dir), {
          id: parsed.composition,
          ...(parsed.deleteScene === undefined ? {} : { deleteScene: parsed.deleteScene }),
        });
        return { ok: true, revision: store.read().revision, data: changed(store.read(), { workspace }) };
      });
    },
  };
}

function stageTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_stage',
    title: 'motion.stage',
    description:
      "Copy an asset into the motion workspace's public folder so a scene can use it with `staticFile(...)`: an existing project asset by `assetId`, or any file by `path` (project-relative, relative to the server's working directory, or absolute — logos, fonts, music, recorded clips; secret and credential files are refused). A relative path is looked up inside the project first, then against the working directory. Land it under `motion/public/<folder>/<name>` with `name` and/or `folder` (for example `brand/logo.png` or `audio/song.wav`; defaults to the `clips` folder, extension derived from the source). Call motion_init first so the workspace exists. Safe to repeat; the same destination is overwritten.",
    inputSchema: STAGE,
    annotations: { title: 'motion.stage', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof STAGE>;
      try {
        parsed = STAGE.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const root = resolve(store.dir);

        let source: string;
        let ext: string;
        let fallbackBase: string;
        let stagedAsset: { id: string; kind: string; duration: number | null } | undefined;

        if (parsed.assetId !== undefined) {
          const asset = project.assets.find((candidate) => candidate.id === parsed.assetId);
          if (asset === undefined) {
            const available = project.assets.map((candidate) => candidate.id).join(', ');
            throw new XuemintError(
              'ASSET_NOT_FOUND',
              `No asset named "${parsed.assetId}".${available === '' ? ' The project has no assets.' : ` Available: ${available}.`}`,
              { assetId: parsed.assetId },
            );
          }
          source = resolve(root, asset.path);
          if (!source.startsWith(root + sep)) {
            throw new XuemintError('INVALID_ARGS', `Asset "${asset.id}" points outside the project.`, {
              assetId: asset.id,
            });
          }
          ext = extname(source) === '' ? '.bin' : extname(source);
          fallbackBase = asset.id;
          stagedAsset = { id: asset.id, kind: asset.kind, duration: asset.duration };
        } else {
          const given = parsed.path!;
          /* A relative path is looked up inside the project first, then against the working
             directory, so workspace files and project files both resolve with a plain relative
             path. Absolute paths are taken as given. */
          const candidates = isAbsolute(given)
            ? [resolve(given)]
            : Array.from(new Set([resolve(root, given), resolve(process.cwd(), given)]));
          /* Refuse secret-looking names before touching the disk, so a refused name cannot be
             used to probe whether it exists. */
          const namedSecret = candidates.map((candidate) => secretReason(candidate)).find((reason) => reason !== null) ?? null;
          if (namedSecret !== null) {
            throw new XuemintError(
              'INVALID_ARGS',
              `Refusing to stage "${basename(given)}": ${namedSecret}. Secret and credential files cannot be staged.`,
              { path: given },
            );
          }
          let found: string | undefined;
          for (const candidate of candidates) {
            try {
              const candidateInfo = await stat(candidate);
              if (candidateInfo.isFile()) {
                found = candidate;
                break;
              }
            } catch {
              // Try the next candidate; the error below names every place that was checked.
            }
          }
          if (found === undefined) {
            const checked = candidates.join(', ');
            throw new XuemintError(
              'ASSET_NOT_FOUND',
              `No file to stage at "${given}". Looked at ${checked}. Pass a project-relative path, a working-directory-relative path, or an absolute path that exists.`,
              { path: given, checked: candidates },
            );
          }
          source = found;
          ext = extname(source) === '' ? '.bin' : extname(source);
          fallbackBase = basename(source, extname(source)) || 'asset';
        }

        let info;
        try {
          info = await stat(source);
        } catch {
          throw new XuemintError(
            'ASSET_NOT_FOUND',
            parsed.assetId !== undefined
              ? `The file for asset "${parsed.assetId}" is missing.`
              : `No file to stage at "${parsed.path}".`,
            parsed.assetId !== undefined ? { assetId: parsed.assetId } : { path: parsed.path },
          );
        }
        if (!info.isFile()) {
          throw new XuemintError('INVALID_ARGS', `"${parsed.path ?? parsed.assetId}" is not a file; stage a single asset.`, {
            path: parsed.path,
            assetId: parsed.assetId,
          });
        }

        const destination = stageDestination(parsed.name, parsed.folder, ext, fallbackBase);
        const publicDir = join(root, 'motion', 'public');
        const directory = resolve(publicDir, destination.folder);
        if (directory !== publicDir && !directory.startsWith(publicDir + sep)) {
          throw new XuemintError('INVALID_ARGS', 'The staged destination must stay inside motion/public.', { folder: destination.folder });
        }
        await mkdir(directory, { recursive: true });
        await copyFile(source, join(directory, destination.file));

        return {
          ok: true,
          revision: project.revision,
          data: {
            publicPath: destination.publicPath,
            folder: destination.folder,
            name: destination.file,
            ...(stagedAsset === undefined
              ? { kind: kindOf(destination.file), source: parsed.path }
              : { assetId: stagedAsset.id, kind: stagedAsset.kind, seconds: stagedAsset.duration }),
            bytes: info.size,
            timeline: timelineOf(project),
          },
        };
      });
    },
  };
}

/** The end of a track is where a newly rendered clip goes by default. */
function endOfTrack(project: Project, trackId: string): number {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (track === undefined) return 0;
  return track.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

function stillTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_still',
    title: 'motion.still',
    description:
      'Render selected frames or timestamps of a composition to PNG/JPEG/WebP without rendering the whole film — the fast way to check a layout, frame 1, or the last frame. Pass `frames` (0-based numbers) and/or `times` (seconds). Returns each still path, its frame, time and actual output size.',
    inputSchema: STILL,
    annotations: { title: 'motion.still', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof STILL>;
      try {
        parsed = STILL.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const outDir =
          parsed.outDir === undefined ? join(root, 'motion', 'out', 'stills') : insideProject(root, parsed.outDir, 'outDir');
        const bridge = await motionBridge(deps);
        const result = await bridge.renderStills(motionDirOf(store.dir), {
          composition: parsed.composition,
          ...(parsed.frames === undefined ? {} : { frames: parsed.frames }),
          ...(parsed.times === undefined ? {} : { times: parsed.times }),
          ...(parsed.format === undefined ? {} : { format: parsed.format }),
          ...(parsed.scale === undefined ? {} : { scale: parsed.scale }),
          ...(parsed.props === undefined ? {} : { inputProps: parsed.props }),
          outDir,
        });
        return {
          ok: true,
          revision: store.read().revision,
          data: {
            composition: result.composition,
            format: result.format,
            width: result.width,
            height: result.height,
            scale: result.scale,
            stills: result.stills.map((still) => ({
              frame: still.frame,
              time: still.time,
              file: posixRelative(root, still.outPath),
              outPath: still.outPath,
              width: still.width,
              height: still.height,
            })),
          },
        };
      });
    },
  };
}

function scoreTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_score',
    title: 'motion.score',
    description:
      'Synthesize a broadcast-headroom stereo WAV score for the film: a musical bed (bpm, key, mood) plus frame-synced foley and impact cues (hit, whoosh, click, type, chime, riser, drop) on the same clock as the picture. Imports the WAV into the project media library and stages it to motion/public/audio/ by default so a scene can play it with `<Audio src={staticFile("audio/score.wav")} />`.',
    inputSchema: SCORE,
    annotations: { title: 'motion.score', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof SCORE>;
      try {
        parsed = SCORE.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const bpm = parsed.bpm ?? 118;
        const key = (parsed.key ?? 'C') as ScoreKey;
        const mood = (parsed.mood ?? 'warm-pulse') as ScoreMood;
        const cues = (parsed.cues ?? []) as ScoreCue[];
        const fileName = safeWavName(parsed.name);
        const { wav, peakDbfs, rmsDbfs } = synthesizeScore({ duration: parsed.duration, bpm, key, mood, cues });

        const assetsDir = join(root, 'assets');
        await mkdir(assetsDir, { recursive: true });
        const temporary = join(assetsDir, `score-${randomUUID()}.wav`);
        await writeFile(temporary, wav);
        let asset;
        try {
          asset = await store.importAsset(temporary, deps.author ?? DEFAULT_AUTHOR);
        } finally {
          await rm(temporary, { force: true }).catch(() => undefined);
        }

        let publicPath: string | null = null;
        if (parsed.stage !== false) {
          const audioDir = join(root, 'motion', 'public', 'audio');
          await mkdir(audioDir, { recursive: true });
          await copyFile(join(root, asset.path), join(audioDir, fileName));
          publicPath = `audio/${fileName}`;
        }

        const after = store.read();
        return {
          ok: true,
          revision: after.revision,
          data: {
            assetId: asset.id,
            publicPath,
            duration: parsed.duration,
            bpm,
            key,
            mood,
            cueCount: cues.length,
            peakDbfs,
            rmsDbfs,
            timeline: timelineOf(after),
          },
        };
      });
    },
  };
}

function inspectTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'film_inspect',
    title: 'film.inspect',
    description:
      'Inspect a rendered video file by measurement and frame sampling: confirms clean decode, checks duration/size/fps/codecs, measures per-frame brightness and contrast to catch blank or frozen frames (including the first and last frame), measures audio integrated loudness (LUFS) and true peak headroom (dBTP), and writes a contact sheet PNG (out/inspect-sheet.png by default; pass sheetPath to write it elsewhere inside the project). `headroomOk` is the true-peak check alone (truePeakDbtp <= -0.5); loudness has separate warnings. Optional reference comparison (reference + compareFps), cut detection (detectCuts + cutsFps/cutsThreshold) and source shot-matching (matchSource). A read of the project; nothing changes.',
    inputSchema: INSPECT,
    annotations: { title: 'film.inspect', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof INSPECT>;
      try {
        parsed = INSPECT.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const target = insideProject(root, parsed.file, 'file');
        try {
          const info = await stat(target);
          if (!info.isFile()) throw new Error('not a file');
        } catch {
          throw new XuemintError('ASSET_NOT_FOUND', `No rendered file at "${parsed.file}" inside the project.`, { file: parsed.file });
        }
        const sheetTarget =
          parsed.sheet === false ? undefined : insideProject(root, parsed.sheetPath ?? 'out/inspect-sheet.png', 'sheetPath');
        const report = await inspectFilm({
          file: target,
          ...(parsed.times === undefined ? {} : { times: parsed.times }),
          ...(sheetTarget === undefined ? {} : { sheetPath: sheetTarget }),
        });
        const refTarget = parsed.reference === undefined ? undefined : insideProject(root, parsed.reference, 'reference');
        const comparison =
          refTarget === undefined
            ? undefined
            : await compareToReference({
                file: target,
                reference: refTarget,
                ...(parsed.compareFps === undefined ? {} : { fps: parsed.compareFps }),
              });
        const cuts =
          parsed.detectCuts === true
            ? await detectCuts({
                file: refTarget ?? target,
                ...(parsed.cutsFps === undefined ? {} : { fps: parsed.cutsFps }),
                ...(parsed.cutsThreshold === undefined ? {} : { threshold: parsed.cutsThreshold }),
              })
            : undefined;
        const match =
          parsed.matchSource === undefined
            ? undefined
            : await matchReferenceShot({
                reference: refTarget ?? target,
                source: insideProject(root, parsed.matchSource.file, 'matchSource.file'),
                at: parsed.matchSource.at,
                ...(parsed.matchSource.searchStart === undefined ? {} : { searchStart: parsed.matchSource.searchStart }),
                ...(parsed.matchSource.searchEnd === undefined ? {} : { searchEnd: parsed.matchSource.searchEnd }),
              });
        const project = store.read();
        return {
          ok: true,
          revision: project.revision,
          data: {
            file: parsed.file,
            decodeOk: report.decodeOk,
            duration: report.duration,
            width: report.width,
            height: report.height,
            fps: report.fps,
            videoCodec: report.videoCodec,
            audioCodec: report.audioCodec,
            audio: report.audio,
            frames: report.frames,
            sheetPath: report.sheetPath === null || sheetTarget === undefined ? null : posixRelative(root, sheetTarget),
            warnings: report.warnings,
            ...(comparison === undefined ? {} : { comparison }),
            ...(cuts === undefined ? {} : { cuts }),
            ...(match === undefined ? {} : { match }),
          },
        };
      });
    },
  };
}

function renderTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_render',
    title: 'motion.render',
    description:
      'Render one motion-graphics composition to mp4 with Remotion. By default the mp4 is imported into the project and placed on the timeline. With place: false it renders only — no asset import, no timeline change, same project revision; add importAsset: true to import it into the media library without placing it. The result reports the actual output pixel size (width/height after scale) alongside the composition size.',
    inputSchema: RENDER,
    annotations: { title: 'motion.render', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      let parsed: z.infer<typeof RENDER>;
      try {
        parsed = RENDER.parse(args);
      } catch (error) {
        return failureResult(error);
      }
      const wantsPlace = parsed.place !== false;
      if (wantsPlace && parsed.importAsset === false) {
        return failureResult(
          new XuemintError(
            'INVALID_ARGS',
            'A placed render must be imported as an asset. Set place: false to render only, or leave importAsset unset.',
            {},
          ),
        );
      }
      return withStore(deps, parsed.project, async (store) => {
        const root = resolve(store.dir);
        const outPath = parsed.out === undefined ? undefined : insideProject(root, parsed.out, 'out');
        const bridge = await motionBridge(deps);
        const rendered = await bridge.renderComposition(motionDirOf(store.dir), {
          composition: parsed.composition,
          ...(outPath === undefined ? {} : { outPath }),
          ...(parsed.props === undefined ? {} : { inputProps: parsed.props }),
          ...(parsed.scale === undefined ? {} : { scale: parsed.scale }),
        });
        if (rendered.frames <= 0 || rendered.duration <= 0) {
          throw new XuemintError('RENDER_FAILED', `Composition "${parsed.composition}" rendered no frames.`, {
            composition: parsed.composition,
          });
        }
        const renderedInfo = { ...rendered, file: posixRelative(root, rendered.outPath) };

        /* The render-only path touches nothing: no import, no timeline change, revision unchanged. */
        const read = store.read();
        const wantsImport = parsed.importAsset ?? wantsPlace;
        if (!wantsImport) {
          return {
            ok: true,
            revision: read.revision,
            data: changed(read, { rendered: renderedInfo, placed: false }),
          };
        }

        /* The mp4 joins the project like any other source, so it shows up in the media list too. */
        const asset = await store.importAsset(rendered.outPath, deps.author ?? DEFAULT_AUTHOR);
        const after = store.read();

        if (!wantsPlace) {
          return {
            ok: true,
            revision: after.revision,
            data: changed(after, { rendered: renderedInfo, assetId: asset.id, placed: false }),
          };
        }

        const wanted = parsed.trackId;
        const track =
          wanted === undefined
            ? after.tracks.find((candidate) => candidate.kind === 'video' && !candidate.locked)
            : after.tracks.find((candidate) => candidate.id === wanted);
        if (wanted !== undefined && track === undefined) {
          throw new XuemintError('TRACK_NOT_FOUND', `No track named ${wanted}.`, { trackId: wanted });
        }
        const trackId = track?.id ?? newId('trk');
        const start = parsed.start ?? endOfTrack(after, trackId);
        const ops = [
          ...(track === undefined ? [{ op: 'track.add', args: { id: trackId, kind: 'video' } }] : []),
          {
            op: 'clip.add',
            args: { trackId, assetId: asset.id, start, duration: rendered.duration },
          },
        ];
        const outcome = await store.apply({
          ops,
          /* The import above is this step's own write, so it is not what makes the caller stale.
             Their baseRevision is measured against what they read; the import is added back so a
             caller who read the project correctly is never refused for work they just asked for. */
          baseRevision:
            parsed.baseRevision === undefined ? after.revision : parsed.baseRevision + (after.revision - read.revision),
          author: deps.author ?? DEFAULT_AUTHOR,
        });
        return {
          ok: true,
          revision: outcome.project.revision,
          data: changed(outcome.project, { rendered: renderedInfo, assetId: asset.id, trackId, start, placed: true }),
        };
      });
    },
  };
}

/** Motion graphics join the same tool list as everything else; the model never learns a second surface. */
export function motionTools(deps: ToolDeps): ToolDefinition[] {
  return [
    initTool(deps),
    writeTool(deps),
    listTool(deps),
    removeTool(deps),
    stageTool(deps),
    stillTool(deps),
    scoreTool(deps),
    renderTool(deps),
    inspectTool(deps),
  ];
}

export type { MotionBridge, MotionRenderResult, MotionWorkspace };
