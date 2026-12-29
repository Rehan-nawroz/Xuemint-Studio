import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { faceLandmarkerForClip, faceLandmarksForClip, trackClip } from '@xuemint/render';
import { TRACK_KINDS, TRACK_PROPERTIES, XuemintError, newId, type TrackKind, type TrackProperty } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function choice<T extends string>(flag: string, raw: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new UsageError(`--${flag} must be one of ${allowed.join(', ')}`);
  }
  return raw as T;
}

function parseRegion(raw: string): { x: number; y: number; width: number; height: number } {
  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new UsageError('--region must be four numbers: x,y,width,height (canvas fractions 0..1)');
  }
  return { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! };
}

/**
 * `tracking` measures motion tracks from a clip's media and manages them: add (track a clip into
 * a stored motion track, optionally baking it into keyframes), list, show, rm and apply.
 */
export async function trackingCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const action = parsed.positionals[1];
  if (action === 'add') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'tracking add needs a clip id: tracking <dir> add <clipId> [--kind point|planar|face|camera] [--region x,y,w,h] [--start s] [--end s] [--fps 10] [--name <name>] [--apply position|x|y|scale|rotation] [--no-store]',
      );
    }
    const project = store.read();
    const kind = choice('kind', value(parsed, 'kind') ?? 'point', TRACK_KINDS) as TrackKind;
    const regionRaw = value(parsed, 'region');
    const start = value(parsed, 'start') === undefined ? undefined : number(parsed, 'start');
    const end = value(parsed, 'end') === undefined ? undefined : number(parsed, 'end');
    const fps = value(parsed, 'fps') === undefined ? undefined : number(parsed, 'fps');
    const name = value(parsed, 'name');
    const applyRaw = value(parsed, 'apply');
    const apply = applyRaw === undefined ? undefined : choice('apply', applyRaw, ['position', ...TRACK_PROPERTIES] as const);
    const keep = !parsed.switches.has('no-store');
    if (!keep && apply !== undefined) throw new UsageError('--apply needs the track stored; drop --no-store');
    const result = await trackClip(project, store.dir, {
      clipId,
      kind,
      ...(regionRaw === undefined ? {} : { region: parseRegion(regionRaw) }),
      ...(start === undefined ? {} : { start }),
      ...(end === undefined ? {} : { end }),
      ...(fps === undefined ? {} : { fps }),
    });
    const summary = `${result.kind} track on ${result.assetId} ${result.start}→${Number((result.start + result.duration).toFixed(3))}s, ${result.samples.length} samples`;
    if (!keep) {
      return { project, note: `Tracked ${summary} (not stored).`, raw: JSON.stringify({ ...result }, null, 2) };
    }
    const id = newId('mtr');
    const ops: { op: string; args: Record<string, unknown> }[] = [
      {
        op: 'motionTrack.add',
        args: {
          id,
          ...(name === undefined ? {} : { name }),
          kind: result.kind,
          assetId: result.assetId,
          start: result.start,
          duration: result.duration,
          region: result.region,
          samples: result.samples,
        },
      },
    ];
    if (apply !== undefined) ops.push({ op: 'motionTrack.apply', args: { trackId: id, clipId, property: apply } });
    const outcome = await store.apply({ author, ops });
    const track = outcome.project.motionTracks.find((candidate) => candidate.id === id);
    return {
      project: outcome.project,
      note: `Stored ${summary} as ${id}${track === undefined ? '' : ` "${track.name}"`}${apply === undefined ? '' : ` and baked ${apply} into ${clipId}`}.`,
    };
  }
  if (action === 'list') {
    const project = store.read();
    const lines = project.motionTracks.map(
      (track) => `${track.id} "${track.name}" ${track.kind} ${track.samples.length} samples ${track.start}→${Number((track.start + track.duration).toFixed(3))}s`,
    );
    return { project, note: '', raw: lines.length === 0 ? '(no motion tracks)' : lines.join('\n') };
  }
  if (action === 'show') {
    const trackId = parsed.positionals[2];
    if (trackId === undefined) throw new UsageError('tracking show needs a track id: tracking <dir> show <trackId>');
    const project = store.read();
    const track = project.motionTracks.find((candidate) => candidate.id === trackId);
    if (track === undefined) throw new XuemintError('TRACK_NOT_FOUND', `No motion track ${trackId} in this project.`, { trackId });
    return { project, note: '', raw: JSON.stringify(track, null, 2) };
  }
  if (action === 'rm') {
    const trackId = parsed.positionals[2];
    if (trackId === undefined) throw new UsageError('tracking rm needs a track id: tracking <dir> rm <trackId>');
    const outcome = await store.apply({ author, ops: [{ op: 'motionTrack.remove', args: { trackId } }] });
    return { project: outcome.project, note: `Removed motion track ${trackId}.` };
  }
  if (action === 'apply') {
    const trackId = parsed.positionals[2];
    const clipId = parsed.positionals[3];
    if (trackId === undefined || clipId === undefined) {
      throw new UsageError('tracking apply needs a track id and a clip id: tracking <dir> apply <trackId> <clipId> [--property position|x|y|scale|rotation] [--tolerance 0.002]');
    }
    const property = choice('property', value(parsed, 'property') ?? 'position', ['position', ...TRACK_PROPERTIES] as const) as
      | 'position'
      | TrackProperty;
    const tolerance = value(parsed, 'tolerance') === undefined ? undefined : number(parsed, 'tolerance');
    const outcome = await store.apply({
      author,
      ops: [{ op: 'motionTrack.apply', args: { trackId, clipId, property, ...(tolerance === undefined ? {} : { tolerance }) } }],
    });
    return { project: outcome.project, note: `Baked ${property} of ${clipId} from motion track ${trackId}.` };
  }
  if (action === 'landmarks') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'tracking landmarks needs a clip id: tracking <dir> landmarks <clipId> --model <onnx> [--at 0] [--out <file.json>] | tracking <dir> landmarks <clipId> [--preset face-landmarker|face-mesh|<onnx>] [--detector <id|onnx>] [--no-refine] [--at 0] [--out <file.json>]',
      );
    }
    const modelPath = value(parsed, 'model');
    const preset = value(parsed, 'preset');
    const detect = parsed.switches.has('detect') || preset !== undefined;
    const at = value(parsed, 'at') === undefined ? 0 : number(parsed, 'at');
    const project = store.read();
    if (detect) {
      const detector = value(parsed, 'detector');
      const result = await faceLandmarkerForClip(project, store.dir, {
        clipId,
        at,
        ...(preset === undefined && modelPath !== undefined ? { mesh: modelPath } : {}),
        ...(preset === undefined ? {} : { mesh: preset }),
        ...(detector === undefined ? {} : { detector }),
        ...(parsed.switches.has('no-refine') ? { refine: false } : {}),
      });
      const out = value(parsed, 'out');
      if (out === undefined) return { project, note: '', raw: JSON.stringify(result, null, 2) };
      const target = resolve(io.cwd, out);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, JSON.stringify(result, null, 2), 'utf8');
      return { project, note: `Wrote ${result.count} face(s) and ${result.faces.reduce((sum, face) => sum + face.count, 0)} landmarks for ${clipId} to ${out}.` };
    }
    if (modelPath === undefined) throw new UsageError('tracking landmarks needs --model <onnx> or --preset <id> (an ONNX face-landmark model, for example the face-landmarker preset)');
    const result = await faceLandmarksForClip(project, store.dir, { clipId, model: { path: modelPath }, at });
    const out = value(parsed, 'out');
    if (out === undefined) return { project, note: '', raw: JSON.stringify(result, null, 2) };
    const target = resolve(io.cwd, out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(result, null, 2), 'utf8');
    return { project, note: `Wrote ${result.count} face landmarks for ${clipId} to ${out}.` };
  }
  throw new UsageError('tracking needs add <clipId>, list, show <trackId>, rm <trackId>, apply <trackId> <clipId> or landmarks <clipId> --model <onnx>');
}
