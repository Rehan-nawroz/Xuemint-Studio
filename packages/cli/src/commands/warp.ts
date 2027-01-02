import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  WARP_MESH_MAX,
  WARP_MESH_MIN,
  WarpSchema,
  XuemintError,
  regularMeshPoints,
  warpProblem,
  type Clip,
  type Project,
  type Warp,
} from '@xuemint/schema';
import { UsageError, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

function assertWarpable(project: Project, clip: Clip): void {
  if (
    clip.adjustment ||
    clip.nullObject ||
    clip.text !== null ||
    clip.shape !== null ||
    clip.model !== null ||
    clip.particles !== null ||
    clip.waveform !== null ||
    clip.compId !== null ||
    clip.assetId === null
  ) {
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to warp; warp is for asset picture clips.`, {
      clipId: clip.id,
    });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; warp deforms video or image assets.`, {
      assetId: asset.id,
    });
  }
}

/** JSON flags arrive inline or from a file; `null` clears the mesh. */
function jsonArg(context: CommandContext, name: string, example: string): unknown {
  const inline = value(context.parsed, name);
  const file = value(context.parsed, `${name}-file`);
  if (inline !== undefined && file !== undefined) {
    throw new UsageError(`pass either --${name} or --${name}-file, not both`);
  }
  if (inline === undefined && file === undefined) return undefined;
  let text = inline;
  if (file !== undefined) {
    try {
      text = readFileSync(resolve(context.io.cwd, file), 'utf8');
    } catch {
      throw new UsageError(`cannot read ${name} file "${file}"`);
    }
  }
  try {
    return JSON.parse(text!) as unknown;
  } catch {
    throw new UsageError(`--${name} must be JSON, for example '${example}'`);
  }
}

function parseMesh(raw: unknown): Warp['mesh'] {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new XuemintError('INVALID_ARGS', 'Invalid warp mesh: expected an object {cols, rows, points?, keyframes?}.');
  }
  const record = raw as Record<string, unknown>;
  const cols = Number(record.cols);
  const rows = Number(record.rows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < WARP_MESH_MIN || cols > WARP_MESH_MAX || rows < WARP_MESH_MIN || rows > WARP_MESH_MAX) {
    throw new XuemintError('INVALID_ARGS', `Invalid warp mesh: cols and rows must be integers ${WARP_MESH_MIN}..${WARP_MESH_MAX}.`);
  }
  const keyframes = Array.isArray(record.keyframes) ? record.keyframes : [];
  return { cols, rows, points: record.points ?? regularMeshPoints(cols, rows), keyframes } as Warp['mesh'];
}

/**
 * `warp` stores a control-point warp on a clip (puppet pins, control mesh and liquify strokes,
 * keyframed on the clip-local clock): apply (with --pins, --mesh and --liquify JSON), show and rm.
 */
export async function warpCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'apply') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'warp apply needs a clip id: warp <dir> apply <clipId> [--pins JSON] [--mesh JSON] [--liquify JSON] [--no-store]',
      );
    }
    const project = store.read();
    const clip = findClip(project, clipId);
    assertWarpable(project, clip);
    const pins = jsonArg(context, 'pins', '[{"x":0.5,"y":0.5,"keyframes":[{"at":0,"x":0.6,"y":0.5}]}]');
    const mesh = jsonArg(context, 'mesh', '{"cols":3,"rows":3,"keyframes":[{"at":0,"points":[...]}]}');
    const liquify = jsonArg(context, 'liquify', '[{"mode":"push","x":0.5,"y":0.5,"radius":0.2,"strength":0.5,"dx":0.1,"dy":0}]');
    const parsedWarp = WarpSchema.safeParse({
      pins: pins ?? [],
      mesh: parseMesh(mesh),
      liquify: liquify ?? [],
    });
    if (!parsedWarp.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid warp: ${parsedWarp.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId,
        issues: parsedWarp.error.issues,
      });
    }
    const warp = parsedWarp.data;
    const problem = warpProblem(warp, clip.duration);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId });
    const summary = `pins ${warp.pins.length}, mesh ${warp.mesh === null ? 'none' : `${warp.mesh.cols}x${warp.mesh.rows}`}, liquify ${warp.liquify.length}`;
    if (parsed.switches.has('no-store')) {
      return { project, note: `Solved warp for ${clipId} (${summary}, not stored).`, raw: JSON.stringify(warp, null, 2) };
    }
    const outcome = await store.apply({
      author,
      ops: [{ op: 'warp.set', args: { clipId, pins: warp.pins, mesh: warp.mesh, liquify: warp.liquify } }],
    });
    return { project: outcome.project, note: `Warped ${clipId} (${summary}).` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('warp show needs a clip id: warp <dir> show <clipId>');
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.warp === null) return { project, note: `Clip ${clipId} has no warp.` };
    return { project, note: '', raw: JSON.stringify(clip.warp, null, 2) };
  }
  if (action === 'rm') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('warp rm needs a clip id: warp <dir> rm <clipId>');
    const outcome = await store.apply({ author, ops: [{ op: 'warp.remove', args: { clipId } }] });
    return { project: outcome.project, note: `Removed warp from ${clipId}.` };
  }
  throw new UsageError('warp needs apply <clipId>, show <clipId> or rm <clipId>');
}
