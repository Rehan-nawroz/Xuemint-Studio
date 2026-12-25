import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { OpInvocation } from '@xuemint/core';
import { UsageError, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

/** `clear` resets the timeline in one revision: every track and clip, or just the clips with --keep-tracks. */
export async function clearCommand(context: CommandContext): Promise<CommandResult> {
  const { store, project, author, parsed } = context;
  const keepTracks = parsed.switches.has('keep-tracks');
  const tracks = project.tracks.length;
  const clips = project.tracks.reduce((total, track) => total + track.clips.length, 0);
  const result = await store.apply({ author, ops: [{ op: 'timeline.clear', args: { keepTracks } }] });
  const note = keepTracks
    ? `Emptied ${clips} clip(s) from ${tracks} track(s); the tracks are still there.`
    : `Removed ${clips} clip(s) and ${tracks} track(s) from the timeline.`;
  return { project: result.project, note };
}

type BatchDocument = { ops: OpInvocation[]; baseRevision?: number };

/** A batch arrives as a JSON array of `{op, args}` or `{ops, baseRevision}`; inline JSON or a file path works. */
function readBatch(raw: string, cwd: string): BatchDocument {
  let text = raw;
  const looksInline = raw.trimStart().startsWith('[') || raw.trimStart().startsWith('{');
  if (!looksInline) {
    try {
      text = readFileSync(resolve(cwd, raw), 'utf8');
    } catch {
      throw new UsageError(`cannot read ops file "${raw}"`);
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new UsageError('--ops must be a JSON file or inline JSON: [{"op":"track.add","args":{"kind":"video"}}]');
  }
  const container =
    Array.isArray(parsed) || (typeof parsed === 'object' && parsed !== null)
      ? parsed
      : null;
  if (container === null) throw new UsageError('--ops must be a JSON array of operations or {"ops":[...]}');
  const list = Array.isArray(container) ? container : (container as { ops?: unknown }).ops;
  if (!Array.isArray(list)) throw new UsageError('--ops must hold an "ops" array of {"op","args"} entries');
  const documentBase = Array.isArray(container) ? undefined : (container as { baseRevision?: unknown }).baseRevision;
  const ops: OpInvocation[] = list.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) throw new UsageError(`ops[${index}] must look like {"op":"clip.trim","args":{}}`);
    const record = entry as { op?: unknown; args?: unknown };
    if (typeof record.op !== 'string' || record.op === '') {
      throw new UsageError(`ops[${index}] needs an "op" name`);
    }
    const args = record.args ?? {};
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
      throw new UsageError(`ops[${index}] args must be an object`);
    }
    return { op: record.op, args };
  });
  if (ops.length === 0) throw new UsageError('the batch holds no operations');
  if (documentBase !== undefined && (typeof documentBase !== 'number' || !Number.isInteger(documentBase) || documentBase < 0)) {
    throw new UsageError('baseRevision must be a whole revision number');
  }
  return { ops, ...(documentBase === undefined ? {} : { baseRevision: documentBase as number }) };
}

/** `apply` runs a whole list of operations in one atomic revision, all or nothing. */
export async function applyCommand(context: CommandContext): Promise<CommandResult> {
  const { store, author, parsed, io } = context;
  const raw = value(parsed, 'ops');
  if (raw === undefined) {
    throw new UsageError('apply needs --ops <file.json> (or inline JSON): apply <dir> --ops ops.json [--base-revision <n>]');
  }
  const document = readBatch(raw, io.cwd);
  const flagRevision = value(parsed, 'base-revision');
  let baseRevision = document.baseRevision;
  if (flagRevision !== undefined) {
    const parsedRevision = Number(flagRevision);
    if (!Number.isInteger(parsedRevision) || parsedRevision < 0) {
      throw new UsageError(`--base-revision must be a whole revision number, not "${flagRevision}"`);
    }
    baseRevision = parsedRevision;
  }
  const result = await store.apply({
    author,
    ops: document.ops,
    ...(baseRevision === undefined ? {} : { baseRevision }),
  });
  const note = `Applied ${document.ops.length} operation(s) in one revision (${result.entry.revisionBefore} -> ${result.entry.revisionAfter}).`;
  return { project: result.project, note };
}
