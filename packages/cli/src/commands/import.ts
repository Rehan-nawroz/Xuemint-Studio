import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { prepMedia, probeMedia, type PrepReframe, type PrepTrim, type PreparedMedia } from '@xuemint/render';
import { XuemintError } from '@xuemint/schema';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

const PREP_EXTENSION: Record<PreparedMedia['kind'], string> = { video: '.mp4', audio: '.m4a', image: '.png', model: '.obj', html: '.html' };

/**
 * `import` copies a source file into the project without placing it. Optional trim and reframe
 * flags prepare a derived cut first, so the project only stores the reframed/trimmed file.
 */
export async function importCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const given = parsed.positionals[1];
  if (given === undefined) throw new UsageError('import needs a file: xuemint import <dir> <file> [--trim-start 0] [--aspect 9:16]');
  const source = resolve(io.cwd, given);

  const trim: PrepTrim = {};
  if (value(parsed, 'trim-start') !== undefined) trim.start = number(parsed, 'trim-start');
  if (value(parsed, 'trim-end') !== undefined) trim.end = number(parsed, 'trim-end');
  if (value(parsed, 'trim-duration') !== undefined) trim.duration = number(parsed, 'trim-duration');

  const reframe: PrepReframe = {};
  if (value(parsed, 'aspect') !== undefined) reframe.aspect = value(parsed, 'aspect');
  if (value(parsed, 'focus-x') !== undefined) reframe.focusX = number(parsed, 'focus-x');
  if (value(parsed, 'focus-y') !== undefined) reframe.focusY = number(parsed, 'focus-y');
  if (value(parsed, 'width') !== undefined) reframe.width = number(parsed, 'width');
  if (value(parsed, 'height') !== undefined) reframe.height = number(parsed, 'height');

  const hasTrim = Object.keys(trim).length > 0;
  const hasReframe = Object.keys(reframe).length > 0;
  let workDir: string | undefined;
  let prepared: PreparedMedia | undefined;
  try {
    let file = source;
    if (hasTrim || hasReframe) {
      try {
        await stat(source);
      } catch (error) {
        throw new XuemintError('IO_FAILED', `Could not read "${source}".`, { path: source, cause: String(error) });
      }
      const probe = await probeMedia(source);
      workDir = await mkdtemp(join(tmpdir(), 'xuemint-cli-import-'));
      file = join(workDir, `prepared${PREP_EXTENSION[probe.kind]}`);
      prepared = await prepMedia(source, file, {
        ...(hasTrim ? { trim } : {}),
        ...(hasReframe ? { reframe } : {}),
      });
    }
    const asset = await store.importAsset(file, author);
    const applied = prepared === undefined
      ? ''
      : ` (${[prepared.trimmed ? 'trimmed' : null, prepared.reframed ? 'reframed' : null].filter(Boolean).join(', ')})`;
    return {
      project: store.read(),
      note:
        asset.kind === 'model'
          ? `Imported ${basename(given)} as ${asset.id}: model.`
          : `Imported ${basename(given)} as ${asset.id}${applied}: ${asset.kind} ${asset.width ?? 0}x${asset.height ?? 0} ${asset.duration ?? 0}s.`,
    };
  } finally {
    if (workDir !== undefined) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
