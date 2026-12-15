import { copyFile, mkdir } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { XuemintError, newId, type Project } from '@xuemint/schema';
import { z } from 'zod';
import type { MotionBridge, MotionRenderResult, MotionWorkspace } from '@xuemint/motion';
import type { ToolDefinition, ToolDeps, ToolResult } from './tools.js';
import { timelineOf, withStore } from './tools.js';

/**
 * Motion graphics over Remotion: the agent writes a composition, renders it to an mp4, and the
 * mp4 joins the project like any other source. Four tools, in the shape of the rest of the
 * surface, so a turn can move between editing and motion graphics without changing vocabulary.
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

const WRITE = z
  .object({
    project: PROJECT,
    composition: COMPOSITION,
    code: z
      .string()
      .min(1)
      .max(200_000)
      .describe(
        'The whole scene file: a React component exported by name, for example `export const OpenerScene = () => ...`. JSX needs `import React from "react"`. The manifest imports the component by name: the single component the file exports is adopted automatically, or pass `export` when the file exports more than one.',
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
  .strict();

const LIST = z.object({ project: PROJECT }).strict();

const STAGE = z
  .object({
    project: PROJECT,
    assetId: z.string().min(1).max(120).describe('The project media asset to copy into the motion workspace, for example `ast_a`.'),
    name: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('File name for the staged clip, without a folder. Derived from the asset id when omitted.'),
  })
  .strict();

const RENDER = z
  .object({
    project: PROJECT,
    baseRevision: BASE_REVISION,
    composition: COMPOSITION,
    out: z.string().min(1).optional().describe('Where to write the mp4, relative to the project. Defaults to motion/out/<id>.mp4.'),
    props: z.record(z.unknown()).optional().describe('Props for this render only; the ones in the manifest are the defaults.'),
    scale: z.number().finite().gt(0).max(1).optional().describe('Downscale factor. 0.5 is a draft at a quarter of the pixels.'),
    place: z.boolean().optional().describe('Put the rendered clip on the timeline. Defaults to true.'),
    trackId: z.string().min(1).optional().describe('The track it lands on. Defaults to the first unlocked video track.'),
    start: z.number().finite().nonnegative().optional().describe('Where it begins, in seconds. Defaults to after what the track already holds.'),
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

function initTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_init',
    title: 'motion.init',
    description:
      'Start motion graphics inside a project: a Remotion workspace with three starter compositions to copy and edit. Safe to call twice; scenes already on disk are kept.',
    inputSchema: INIT,
    annotations: { title: 'motion.init', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = INIT.parse(args);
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
      'Write one motion-graphics composition: its scene source and its place in the manifest. Creates the composition when the id is new, replaces the source when it is not. The scene exports a React component; use `import React from "react"`.',
    inputSchema: WRITE,
    annotations: { title: 'motion.write', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = WRITE.parse(args);
      const { export: exportName, project: _project, composition, ...rest } = parsed;
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace = await bridge.writeComposition(motionDirOf(store.dir), {
          ...rest,
          id: composition,
          ...(exportName === undefined ? {} : { export: exportName }),
        });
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
      const parsed = LIST.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const workspace = await bridge.listCompositions(motionDirOf(store.dir));
        return { ok: true, revision: store.read().revision, data: { workspace } };
      });
    },
  };
}

/** A safe file name for the clip: a sanitised base name, a single source extension, no dots up front. */
function clipFileName(given: string | undefined, assetId: string, ext: string): string {
  const sanitize = (value: string): string =>
    basename(value)
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^\.+/, '');
  let file = sanitize(given ?? '');
  if (file === '') file = sanitize(assetId);
  if (file === '') file = 'clip';
  if (!file.toLowerCase().endsWith(ext.toLowerCase())) file += ext;
  return file;
}

function stageTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_stage',
    title: 'motion.stage',
    description:
      "Copy a project media asset into the motion workspace's public folder so a scene can display it with `staticFile('clips/...')`, for example `<OffthreadVideo src={staticFile(result.data.publicPath)} />` or `<Img src={staticFile(result.data.publicPath)} />`. Call motion_init first so the workspace exists. Safe to repeat; the same asset lands at the same path and is overwritten with the same bytes.",
    inputSchema: STAGE,
    annotations: { title: 'motion.stage', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const parsed = STAGE.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const project = store.read();
        const asset = project.assets.find((candidate) => candidate.id === parsed.assetId);
        if (asset === undefined) {
          const available = project.assets.map((candidate) => candidate.id).join(', ');
          throw new XuemintError(
            'ASSET_NOT_FOUND',
            `No asset named "${parsed.assetId}".${available === '' ? ' The project has no assets.' : ` Available: ${available}.`}`,
            { assetId: parsed.assetId },
          );
        }

        const root = resolve(store.dir);
        const source = resolve(root, asset.path);
        if (!source.startsWith(root + sep)) {
          throw new XuemintError('INVALID_ARGS', `Asset "${asset.id}" points outside the project.`, {
            assetId: asset.id,
          });
        }

        const ext = extname(source) === '' ? '.bin' : extname(source);
        const file = clipFileName(parsed.name, asset.id, ext);
        const directory = join(root, 'motion', 'public', 'clips');
        await mkdir(directory, { recursive: true });
        await copyFile(source, join(directory, file));

        return {
          ok: true,
          revision: project.revision,
          data: {
            publicPath: `clips/${file}`,
            assetId: asset.id,
            kind: asset.kind,
            seconds: asset.duration,
            timeline: timelineOf(project),
          },
        };
      });
    },
  };
}

/** The end of a track is where a new clip goes by default; anywhere else is refused as an overlap. */
function endOfTrack(project: Project, trackId: string): number {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (track === undefined) return 0;
  return track.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

function renderTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'motion_render',
    title: 'motion.render',
    description:
      'Render one motion-graphics composition to mp4 with Remotion, import the result as an asset, and put it on the timeline. Set place to false to render and import without placing it.',
    inputSchema: RENDER,
    annotations: { title: 'motion.render', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args) => {
      const parsed = RENDER.parse(args);
      return withStore(deps, parsed.project, async (store) => {
        const bridge = await motionBridge(deps);
        const rendered = await bridge.renderComposition(motionDirOf(store.dir), {
          composition: parsed.composition,
          ...(parsed.out === undefined ? {} : { outPath: join(store.dir, parsed.out) }),
          ...(parsed.props === undefined ? {} : { inputProps: parsed.props }),
          ...(parsed.scale === undefined ? {} : { scale: parsed.scale }),
        });
        if (rendered.frames <= 0 || rendered.duration <= 0) {
          throw new XuemintError('RENDER_FAILED', `Composition "${parsed.composition}" rendered no frames.`, {
            composition: parsed.composition,
          });
        }

        /* What the caller last read, before this call writes anything of its own. */
        const read = store.read();

        /* The mp4 joins the project like any other source, so it shows up in the media list too. */
        const asset = await store.importAsset(rendered.outPath, deps.author ?? DEFAULT_AUTHOR);
        const after = store.read();

        if (parsed.place === false) {
          return {
            ok: true,
            revision: after.revision,
            data: changed(after, { rendered, assetId: asset.id }),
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
          data: changed(outcome.project, { rendered, assetId: asset.id, trackId, start }),
        };
      });
    },
  };
}

/** Motion graphics join the same tool list as everything else; the model never learns a second surface. */
export function motionTools(deps: ToolDeps): ToolDefinition[] {
  return [initTool(deps), writeTool(deps), listTool(deps), stageTool(deps), renderTool(deps)];
}

export type { MotionBridge, MotionRenderResult, MotionWorkspace };