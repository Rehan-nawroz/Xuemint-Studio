import { trackClip } from '@xuemint/render';
import {
  STABILIZE_CROP_DEFAULT,
  STABILIZE_METHODS,
  STABILIZE_METHOD_DEFAULT,
  STABILIZE_ROLLING_SHUTTER_DEFAULT,
  STABILIZE_SMOOTHNESS_DEFAULT,
  StabilizeSchema,
  XuemintError,
  solveStabilize,
  stabilizeProblem,
  type CameraSample,
  type Clip,
  type Project,
  type StabilizeMethod,
} from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function findClip(project: Project, clipId: string): Clip {
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  throw new XuemintError('CLIP_NOT_FOUND', `No clip ${clipId} in this project.`, { clipId });
}

function assertStabilizable(project: Project, clip: Clip): void {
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
    throw new XuemintError('INVALID_ARGS', `Clip ${clip.id} has no source media to stabilise; stabilisation is for asset picture clips.`, {
      clipId: clip.id,
    });
  }
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${clip.assetId} in this project.`, { assetId: clip.assetId });
  }
  if (asset.kind !== 'video' && asset.kind !== 'image') {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} is not picture media; stabilisation reads video or image assets.`, {
      assetId: asset.id,
    });
  }
}

/**
 * `stabilize` measures a clip's camera shake, solves the smoothed correction path and stores it
 * on the clip: apply (with smoothness, crop, method and rolling shutter), show and rm.
 */
export async function stabilizeCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'apply') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'stabilize apply needs a clip id: stabilize <dir> apply <clipId> [--smoothness 0.5] [--crop 0.05] [--method position|similarity] [--rolling-shutter 0] [--no-store]',
      );
    }
    const project = store.read();
    const clip = findClip(project, clipId);
    assertStabilizable(project, clip);
    const smoothness = value(parsed, 'smoothness') === undefined ? STABILIZE_SMOOTHNESS_DEFAULT : number(parsed, 'smoothness');
    const crop = value(parsed, 'crop') === undefined ? STABILIZE_CROP_DEFAULT : number(parsed, 'crop');
    const rollingShutter =
      value(parsed, 'rolling-shutter') === undefined ? STABILIZE_ROLLING_SHUTTER_DEFAULT : number(parsed, 'rolling-shutter');
    const methodRaw = value(parsed, 'method') ?? STABILIZE_METHOD_DEFAULT;
    if (!(STABILIZE_METHODS as readonly string[]).includes(methodRaw)) {
      throw new UsageError(`--method must be one of ${STABILIZE_METHODS.join(', ')}`);
    }
    const method = methodRaw as StabilizeMethod;
    const speed = clip.speed > 0 ? clip.speed : 1;
    const tracked = await trackClip(project, store.dir, { clipId, kind: 'camera' });
    const camera: CameraSample[] = [];
    for (const sample of tracked.samples) {
      const at = (sample.at - clip.in) / speed;
      if (at < -1e-6 || at > clip.duration + 1e-6) continue;
      camera.push({
        at: Math.min(clip.duration, Math.max(0, at)),
        x: sample.x,
        y: sample.y,
        scale: sample.scale,
        rotation: sample.rotation,
      });
    }
    if (camera.length === 0) camera.push({ at: 0, x: 0, y: 0, scale: 1, rotation: 0 });
    const path = solveStabilize(camera, { smoothness, crop, method, rollingShutter, aspect: project.width / project.height });
    const parsedStabilize = StabilizeSchema.safeParse({ smoothness, crop, method, rollingShutter, path });
    if (!parsedStabilize.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid stabilisation: ${parsedStabilize.error.issues.map((issue) => issue.message).join('; ')}`, {
        clipId,
        issues: parsedStabilize.error.issues,
      });
    }
    const stabilize = parsedStabilize.data;
    const problem = stabilizeProblem(stabilize, clip.duration);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { clipId });
    const summary = `${stabilize.method}, smooth ${stabilize.smoothness}, crop ${stabilize.crop}, ${stabilize.path.length} samples`;
    if (parsed.switches.has('no-store')) {
      return { project, note: `Solved stabilisation for ${clipId} (${summary}, not stored).`, raw: JSON.stringify(stabilize, null, 2) };
    }
    const outcome = await store.apply({
      author,
      ops: [
        {
          op: 'stabilize.set',
          args: {
            clipId,
            smoothness: stabilize.smoothness,
            crop: stabilize.crop,
            method: stabilize.method,
            rollingShutter: stabilize.rollingShutter,
            path: stabilize.path,
          },
        },
      ],
    });
    return { project: outcome.project, note: `Stabilised ${clipId} (${summary}).` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('stabilize show needs a clip id: stabilize <dir> show <clipId>');
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.stabilize === null) return { project, note: `Clip ${clipId} is not stabilised.` };
    return { project, note: '', raw: JSON.stringify(clip.stabilize, null, 2) };
  }
  if (action === 'rm') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('stabilize rm needs a clip id: stabilize <dir> rm <clipId>');
    const outcome = await store.apply({ author, ops: [{ op: 'stabilize.remove', args: { clipId } }] });
    return { project: outcome.project, note: `Removed stabilisation from ${clipId}.` };
  }
  throw new UsageError('stabilize needs apply <clipId>, show <clipId> or rm <clipId>');
}
