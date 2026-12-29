import { isolateSubject } from '@xuemint/render';
import {
  SUBJECT_EDGE_DEFAULT,
  SUBJECT_FEATHER_DEFAULT,
  SUBJECT_MODES,
  SUBJECT_POINTS_DEFAULT,
  SUBJECT_TOLERANCE_DEFAULT,
  XuemintError,
  type Clip,
  type Project,
  type SubjectMode,
  type SubjectSeed,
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

function parseSeed(raw: string | undefined): SubjectSeed | null {
  if (raw === undefined) return null;
  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 2 || parts.some((part) => !Number.isFinite(part))) {
    throw new UsageError('--seed must be x,y in clip-box fractions (for example --seed 0.5,0.5)');
  }
  const [x, y] = parts as [number, number];
  if (x < 0 || x > 1 || y < 0 || y > 1) throw new UsageError('--seed coordinates must be between 0 and 1');
  return { x, y };
}

/**
 * `subject` isolates a clip's subject automatically and stores the outline on the clip: apply
 * (with seed, tolerance, feather, edge snap, mode and points), show and rm.
 */
export async function subjectCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed } = context;
  const action = parsed.positionals[1];
  if (action === 'apply') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) {
      throw new UsageError(
        'subject apply needs a clip id: subject <dir> apply <clipId> [--seed x,y] [--tolerance 0.15] [--feather 0.02] [--edge-snap 0.5] [--mode show|hide] [--points 24] [--model <onnx>] [--refine] [--helper <command>] [--no-store]',
      );
    }
    const project = store.read();
    const clip = findClip(project, clipId);
    const seed = parseSeed(value(parsed, 'seed'));
    const tolerance = value(parsed, 'tolerance') === undefined ? SUBJECT_TOLERANCE_DEFAULT : number(parsed, 'tolerance');
    const feather = value(parsed, 'feather') === undefined ? SUBJECT_FEATHER_DEFAULT : number(parsed, 'feather');
    const edgeSnap = value(parsed, 'edge-snap') === undefined ? SUBJECT_EDGE_DEFAULT : number(parsed, 'edge-snap');
    const points = value(parsed, 'points') === undefined ? SUBJECT_POINTS_DEFAULT : Math.round(number(parsed, 'points'));
    const modeRaw = value(parsed, 'mode') ?? 'show';
    if (!(SUBJECT_MODES as readonly string[]).includes(modeRaw)) {
      throw new UsageError(`--mode must be one of ${SUBJECT_MODES.join(', ')}`);
    }
    const mode = modeRaw as SubjectMode;
    const refine = parsed.switches.has('refine');
    const helperCommand = value(parsed, 'helper');
    const helperArgs = (value(parsed, 'helper-args') ?? '').split(' ').filter((part) => part !== '');
    const modelPath = value(parsed, 'model');
    const solved = await isolateSubject(project, store.dir, {
      clipId,
      seed,
      tolerance,
      feather,
      edgeSnap,
      mode,
      points,
      ...(refine ? { refine: true } : {}),
      ...(helperCommand === undefined ? {} : { helper: { command: helperCommand, args: helperArgs } }),
      ...(modelPath === undefined ? {} : { model: { path: modelPath } }),
    });
    const summary = `${solved.subject.mode}, ${solved.subject.sampleCount} samples, ${Math.round(solved.subject.coverage * 100)}% area, ${solved.subject.points} points`;
    if (parsed.switches.has('no-store')) {
      return { project, note: `Solved subject isolation for ${clipId} (${summary}, not stored).`, raw: JSON.stringify(solved.subject, null, 2) };
    }
    const outcome = await store.apply({
      author,
      ops: [
        {
          op: 'subject.set',
          args: {
            clipId,
            seed: solved.subject.seed,
            tolerance: solved.subject.tolerance,
            feather: solved.subject.feather,
            edgeSnap: solved.subject.edgeSnap,
            mode: solved.subject.mode,
            coverage: solved.subject.coverage,
            maskId: solved.subject.maskId,
            path: solved.subject.path,
          },
        },
      ],
    });
    return { project: outcome.project, note: `Isolated ${clipId} (${summary}).` };
  }
  if (action === 'show') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('subject show needs a clip id: subject <dir> show <clipId>');
    const project = store.read();
    const clip = findClip(project, clipId);
    if (clip.subject === null) return { project, note: `Clip ${clipId} is not isolated.` };
    return { project, note: '', raw: JSON.stringify(clip.subject, null, 2) };
  }
  if (action === 'rm') {
    const clipId = parsed.positionals[2];
    if (clipId === undefined) throw new UsageError('subject rm needs a clip id: subject <dir> rm <clipId>');
    const outcome = await store.apply({ author, ops: [{ op: 'subject.remove', args: { clipId } }] });
    return { project: outcome.project, note: `Removed subject isolation from ${clipId}.` };
  }
  throw new UsageError('subject needs apply <clipId>, show <clipId> or rm <clipId>');
}
