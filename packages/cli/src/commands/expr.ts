import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluateProjectExpression, runScript } from '@xuemint/render';
import { UsageError, number, value } from '../flags.js';
import type { CommandContext, CommandResult } from '../run.js';

function parseValue(raw: string | undefined): number | number[] | undefined {
  if (raw === undefined) return undefined;
  if (raw.includes(',')) return raw.split(',').map((part) => Number(part.trim()));
  return Number(raw);
}

/**
 * Evaluate a JavaScript expression against the project at a film time.
 * Operators are array-aware, the last statement is the result, and the expression object model and
 * helpers are exposed. Read-only: prints the number or vector the expression returns.
 */
export async function exprCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed } = context;
  const expression = value(parsed, 'expr');
  if (expression === undefined) throw new UsageError('expr needs --expr "<javascript>"');
  const time = number(parsed, 'time', 0);
  const clipId = value(parsed, 'clip');
  const property = value(parsed, 'property');
  const seed = value(parsed, 'seed') === undefined ? undefined : number(parsed, 'seed');
  const rawValue = parseValue(value(parsed, 'value'));
  const result = evaluateProjectExpression(project, expression, {
    time,
    ...(clipId === undefined ? {} : { clipId }),
    ...(property === undefined ? {} : { property }),
    ...(seed === undefined ? {} : { seed }),
    ...(rawValue === undefined ? {} : { value: rawValue }),
  });
  if (parsed.switches.has('json')) {
    return { project, note: '', raw: JSON.stringify({ ok: true, expression, time, result }) };
  }
  const text = typeof result === 'number' ? String(Number(result.toFixed(6))) : result.map((n) => Number(n.toFixed(6))).join(', ');
  return { project, note: '', raw: text };
}

/**
 * Run a script (`app.project`, comps, layers, properties) against the
 * project. Every `setValue` becomes a `clip.update` operation applied through the store unless
 * `--dry-run` is given.
 */
export async function scriptCommand(context: CommandContext): Promise<CommandResult> {
  const { project, parsed, store, author } = context;
  const file = value(parsed, 'file');
  const inline = value(parsed, 'code');
  if ((file === undefined) === (inline === undefined)) {
    throw new UsageError('script needs --file <script.js> or --code "<javascript>"');
  }
  const source = file === undefined ? inline! : await readFile(resolve(store.dir, file), 'utf8');
  const outcome = runScript(source, project);
  let next = project;
  if (outcome.ops.length > 0 && !parsed.switches.has('dry-run')) {
    const applied = await store.apply({ author, ops: outcome.ops });
    next = applied.project;
  }
  if (parsed.switches.has('json')) {
    return {
      project: next,
      note: '',
      raw: JSON.stringify({ ok: true, result: outcome.result, ops: outcome.ops, messages: outcome.messages, revision: next.revision }),
    };
  }
  const lines: string[] = [];
  if (outcome.result !== null && outcome.result !== undefined) lines.push(`result: ${JSON.stringify(outcome.result)}`);
  for (const message of outcome.messages) lines.push(`message: ${message}`);
  lines.push(`ops: ${outcome.ops.length}${parsed.switches.has('dry-run') ? ' (dry run)' : ''}`);
  return { project: next, note: '', raw: lines.join('\n') };
}
