/** A usage mistake: the CLI prints the message and exits 2 without touching a project. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export type ParsedArgs = {
  verb: string | undefined;
  positionals: string[];
  values: Map<string, string>;
  switches: Set<string>;
};

/* Flags that stand alone; every other flag needs a value. */
const SWITCHES = new Set([
  'json',
  'help',
  'force',
  'locked',
  'hidden',
  'muted',
  'no-locked',
  'no-hidden',
  'no-muted',
  'above-text',
  'no-above-text',
  'adjustment',
  'no-adjustment',
  'null',
  'no-null',
  'collapsed',
  'expanded',
  'enabled',
  'disabled',
  'cuts',
  'enable',
  'confirm',
  'keep-tracks',
  'store',
  'reset',
  'wireframe',
  'loop',
  'no-loop',
  'no-store',
  'alpha',
  'transparent',
  'float',
  'no-float',
  'proxies',
  'no-proxies',
  'no-cache',
  'dry-run',
  'hwaccel',
  'refine',
  'write',
  'replace',
  'no-ripple',
  'no-snap',
  'fail-fast',
  'resume',
  'local',
  'read-only',
  'strict',
  'ready',
  'drop-frame',
  'no-drop-frame',
  'parse',
  'lights',
  'missing',
  'pathtrace',
  'gpu',
  'shadows',
  'no-shadows',
  'sam',
  'detect',
  'sandbox',
  'strict-variables',
  'no-refine',
  'bold',
  'no-bold',
  'italic',
  'no-italic',
  'underline',
  'no-underline',
  'uppercase',
  'no-uppercase',
  'box',
  'no-box',
  'auto-fill',
]);

const FLAG_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Parse `--name value`, `--name=value`, `-o value` and bare positionals; nothing else. A hand-
 * written parser keeps the CLI dependency-free and the accepted grammar in one short file.
 */
export function parseArgv(argv: string[]): ParsedArgs {
  const [head, ...tail] = argv;
  /* `xuemint --help` names no verb, so a leading flag is parsed, not read as one. */
  const leading = head !== undefined && head.startsWith('-');
  const verb = leading ? undefined : head;
  const rest = leading ? argv : tail;
  const parsed: ParsedArgs = { verb, positionals: [], values: new Map(), switches: new Set() };

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (token === '-o') {
      const next = rest[index + 1];
      if (next === undefined) throw new UsageError('-o needs a path');
      parsed.values.set('out', next);
      index += 1;
      continue;
    }
    if (token.startsWith('--')) {
      const equals = token.indexOf('=');
      const name = token.slice(2, equals > 0 ? equals : undefined);
      if (!FLAG_NAME.test(name)) throw new UsageError(`unknown flag "${token}"`);
      if (SWITCHES.has(name)) {
        if (equals > 0) throw new UsageError(`--${name} takes no value`);
        parsed.switches.add(name);
        continue;
      }
      if (equals > 0) {
        parsed.values.set(name, token.slice(equals + 1));
        continue;
      }
      const next = rest[index + 1];
      /* A negative number is a value, not the next flag. */
      if (next === undefined || (next.startsWith('-') && !/^-\d/.test(next))) {
        throw new UsageError(`--${name} needs a value`);
      }
      parsed.values.set(name, next);
      index += 1;
      continue;
    }
    if (token.startsWith('-')) throw new UsageError(`unknown flag "${token}"`);
    parsed.positionals.push(token);
  }
  return parsed;
}

export function value(parsed: ParsedArgs, name: string): string | undefined {
  return parsed.values.get(name);
}

export function required(parsed: ParsedArgs, name: string): string {
  const found = parsed.values.get(name);
  if (found === undefined) throw new UsageError(`--${name} is required`);
  return found;
}

export function number(parsed: ParsedArgs, name: string, fallback?: number): number {
  const raw = parsed.values.get(name);
  if (raw === undefined) {
    if (fallback === undefined) throw new UsageError(`--${name} is required`);
    return fallback;
  }
  const parsedNumber = Number(raw);
  if (!Number.isFinite(parsedNumber)) throw new UsageError(`--${name} must be a number, not "${raw}"`);
  return parsedNumber;
}
