import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  ProjectStore,
  describeControlCommand,
  listControlCommands,
  runControlCommand,
} from '@xuemint/core';
import { capturePageScreenshot, probeMedia } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import { resolveAuthor, type CliIo } from '../run.js';
import type { ParsedArgs } from '../flags.js';

async function paramsOf(parsed: ParsedArgs, io: CliIo): Promise<Record<string, unknown>> {
  const inline = value(parsed, 'params');
  const file = value(parsed, 'params-file');
  if (inline !== undefined && file !== undefined) throw new UsageError('Pass --params or --params-file, not both');
  let text: string | undefined;
  if (file !== undefined) text = await readFile(resolve(io.cwd, file), 'utf8');
  else if (inline !== undefined) text = inline;
  if (text === undefined) return {};
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new UsageError('Control params must be valid JSON');
  }
  if (typeof parsedJson !== 'object' || parsedJson === null || Array.isArray(parsedJson)) {
    throw new UsageError('Control params must be a JSON object');
  }
  return parsedJson as Record<string, unknown>;
}

/**
 * `control` is the scriptable command channel: list and describe the stable command catalog,
 * execute one command against a project, read the editor state, or screenshot a page.
 */
export async function controlCommand(parsed: ParsedArgs, io: CliIo, json: boolean): Promise<number> {
  const action = parsed.positionals[0];
  if (action === 'list') {
    const readOnly = parsed.switches.has('read-only') ? true : undefined;
    const q = value(parsed, 'q');
    const commands = listControlCommands({
      ...(q === undefined ? {} : { q }),
      ...(readOnly === undefined ? {} : { readOnly }),
    });
    if (json) {
      io.out(JSON.stringify({ ok: true, count: commands.length, commands }));
      return 0;
    }
    for (const command of commands) {
      io.out(`${command.id}  ${command.readOnly ? 'read' : 'edit'}  ${command.description}`);
    }
    io.out(`${commands.length} command${commands.length === 1 ? '' : 's'}`);
    return 0;
  }
  if (action === 'describe') {
    const id = parsed.positionals[1];
    if (id === undefined) throw new UsageError('control describe needs a command id: xuemint control describe clip.add');
    const described = describeControlCommand(id);
    if (described === undefined) throw new UsageError(`No control command "${id}". List them with xuemint control list.`);
    if (json) {
      io.out(JSON.stringify({ ok: true, ...described }));
      return 0;
    }
    const { command } = described;
    io.out(`${command.id} — ${command.label}`);
    io.out(command.description);
    io.out(`ops: ${command.ops.length === 0 ? '(none)' : command.ops.join(', ')}`);
    io.out(`readOnly: ${command.readOnly}  destructive: ${command.destructive}`);
    if (command.params.length === 0) io.out('params: (none)');
    else {
      io.out('params:');
      for (const param of command.params) {
        io.out(`  ${param.name}${param.required === true ? ' (required)' : ''}: ${param.type} — ${param.description}`);
      }
    }
    return 0;
  }
  if (action === 'execute') {
    const dir = parsed.positionals[1];
    const id = parsed.positionals[2];
    if (dir === undefined || id === undefined) {
      throw new UsageError('control execute needs a project directory and a command id: xuemint control execute ./film clip.add --params \'{"trackId":"trk_1","start":0,"duration":3}\'');
    }
    const params = await paramsOf(parsed, io);
    const author = resolveAuthor(io.env);
    const store = await ProjectStore.open(resolve(io.cwd, dir), { probe: probeMedia });
    try {
      const outcome = await runControlCommand(store, id, params, author);
      const report = {
        ok: true,
        command: outcome.command,
        result: outcome.result,
        ops: outcome.ops,
        revision: outcome.project.revision,
      };
      if (json) io.out(JSON.stringify(report));
      else {
        io.out(`${outcome.command}: ${outcome.ops} op${outcome.ops === 1 ? '' : 's'} applied`);
        io.out(JSON.stringify(outcome.result));
        io.out(`${outcome.project.name} (${outcome.project.id}) revision ${outcome.project.revision}`);
      }
      return 0;
    } finally {
      await store.close();
    }
  }
  if (action === 'state') {
    const dir = parsed.positionals[1];
    if (dir === undefined) throw new UsageError('control state needs a project directory: xuemint control state ./film');
    const store = await ProjectStore.open(resolve(io.cwd, dir), { probe: probeMedia });
    try {
      const outcome = await runControlCommand(store, 'project.state', {}, { kind: 'agent', name: 'control' });
      if (json) io.out(JSON.stringify({ ok: true, revision: outcome.project.revision, state: outcome.result }));
      else io.out(JSON.stringify(outcome.result, null, 2));
      return 0;
    } finally {
      await store.close();
    }
  }
  if (action === 'screenshot') {
    const url = value(parsed, 'url');
    const out = value(parsed, 'out');
    if (url === undefined || out === undefined) {
      throw new UsageError('control screenshot needs --url <url> and -o <file.png>');
    }
    const width = number(parsed, 'width', 1440);
    const height = number(parsed, 'height', 900);
    const waitMs = number(parsed, 'wait', 500);
    const shot = await capturePageScreenshot({
      url,
      outPath: resolve(io.cwd, out),
      width,
      height,
      waitMs,
      ...(value(parsed, 'chrome') === undefined ? {} : { chrome: value(parsed, 'chrome')! }),
    });
    if (json) io.out(JSON.stringify({ ok: true, ...shot }));
    else io.out(`Saved ${shot.width}×${shot.height} screenshot to ${shot.outPath}`);
    return 0;
  }
  throw new UsageError(
    'control takes list, describe, execute, state or screenshot: xuemint control list [--q words] [--read-only] [--json] | control describe <id> [--json] | control execute <dir> <id> [--params \'{...}\' | --params-file <file.json>] [--json] | control state <dir> [--json] | control screenshot --url <url> -o <file.png> [--width 1440] [--height 900] [--wait 500] [--json]',
  );
}
