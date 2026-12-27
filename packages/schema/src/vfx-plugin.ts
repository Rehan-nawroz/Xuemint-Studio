import { z } from 'zod';

/**
 * Visual-effect / shader plug-in host (A45): a plugin manifest may declare `vfx` contributions,
 * each with a parameter schema and either an FFmpeg filtergraph fragment template (`ffmpeg`) or
 * a sandboxed JavaScript pixel kernel (`kernel`). Clips reference them through `pluginEffects`
 * (`{ plugin, effect, strength, params }`), so a project stays declarative and portable: the
 * renderer resolves the contribution from the installed, enabled plugin at render time and
 * refuses a missing plugin or invalid parameters with INVALID_ARGS.
 */

export const PLUGIN_VFX_KINDS = ['ffmpeg', 'kernel'] as const;
export type PluginVfxKind = (typeof PLUGIN_VFX_KINDS)[number];

export const PLUGIN_VFX_CATEGORIES = ['optical', 'keying', 'particles', '3d', 'stylize', 'distort', 'other'] as const;
export type PluginVfxCategory = (typeof PLUGIN_VFX_CATEGORIES)[number];

export const MAX_PLUGIN_VFX = 32;
export const MAX_PLUGIN_VFX_PARAMS = 16;
export const MAX_PLUGIN_VFX_SOURCE = 4000;

const PLUGIN_ID = /^[a-z0-9][a-z0-9._-]{1,79}$/;
const VFX_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const VFX_PARAM_TYPES = ['number', 'integer', 'boolean', 'string'] as const;
export type VfxParamType = (typeof VFX_PARAM_TYPES)[number];

export type VfxParamValue = number | string | boolean;

export type VfxParamSpec = {
  type: VfxParamType;
  default?: VfxParamValue;
  minimum?: number;
  maximum?: number;
  enum?: string[];
  description?: string;
};

function paramDefaultProblem(name: string, spec: VfxParamSpec): string | null {
  const label = name === '' ? 'the parameter' : `parameter "${name}"`;
  if (spec.minimum !== undefined && spec.maximum !== undefined && spec.minimum > spec.maximum) {
    return `${label} has a minimum above its maximum`;
  }
  if ((spec.minimum !== undefined || spec.maximum !== undefined) && spec.type !== 'number' && spec.type !== 'integer') {
    return `${label} can only have a minimum or maximum when it is a number`;
  }
  if (spec.enum !== undefined && spec.type !== 'string') {
    return `${label} can only have an enum when it is a string`;
  }
  if (spec.default === undefined) return null;
  if (spec.type === 'number' || spec.type === 'integer') {
    if (typeof spec.default !== 'number' || !Number.isFinite(spec.default)) return `${label} default must be a number`;
    if (spec.type === 'integer' && !Number.isInteger(spec.default)) return `${label} default must be a whole number`;
    if (spec.minimum !== undefined && spec.default < spec.minimum) return `${label} default is below its minimum`;
    if (spec.maximum !== undefined && spec.default > spec.maximum) return `${label} default is above its maximum`;
    return null;
  }
  if (spec.type === 'boolean') {
    return typeof spec.default === 'boolean' ? null : `${label} default must be true or false`;
  }
  if (typeof spec.default !== 'string') return `${label} default must be a string`;
  if (spec.default.length > 200) return `${label} default is too long`;
  if (spec.enum !== undefined && !spec.enum.includes(spec.default)) return `${label} default is not one of its enum values`;
  return null;
}

export const VfxParamSchema = z
  .object({
    type: z.enum(VFX_PARAM_TYPES),
    default: z.union([z.number().finite(), z.string().max(200), z.boolean()]).optional(),
    minimum: z.number().finite().optional(),
    maximum: z.number().finite().optional(),
    enum: z.array(z.string().max(200)).min(1).max(32).optional(),
    description: z.string().max(300).optional(),
  })
  .strict()
  .superRefine((spec, context) => {
    const problem = paramDefaultProblem('', spec as VfxParamSpec);
    if (problem !== null) context.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  });

/* Characters an FFmpeg filtergraph fragment template may contain outside its `{placeholder}` tokens. */
const GRAPH_CHARS = /^[A-Za-z0-9_\-+*/%.,:=;()'[\] <>!]*$/;
const PLACEHOLDER = /\{([^{}]*)\}/g;

/**
 * Validate an FFmpeg graph fragment template. The template is data from a plugin manifest, so it
 * is kept to plain filtergraph syntax: letters, digits and the punctuation filters use, with
 * `{in}` (the input label), `{out}` (the output label), `{tag}` (a unique tag for labels) and
 * `{param}` (a declared parameter) as the only placeholders. No newlines, quotes, backslashes or
 * shell characters can reach the graph.
 */
export function vfxGraphProblem(graph: unknown, paramNames: readonly string[] = []): string | null {
  if (typeof graph !== 'string') return 'An ffmpeg effect needs a graph template string.';
  if (graph.trim() === '') return 'An ffmpeg effect needs a graph template.';
  if (graph.length > MAX_PLUGIN_VFX_SOURCE) return `The graph template is longer than ${MAX_PLUGIN_VFX_SOURCE} characters.`;
  if (/[\r\n\t]/.test(graph)) return 'The graph template must be a single line.';
  const allowed = new Set(['in', 'out', 'tag', 'clipStart', ...paramNames]);
  let inCount = 0;
  let outCount = 0;
  for (const match of graph.matchAll(PLACEHOLDER)) {
    const name = match[1]!;
    if (!allowed.has(name)) {
      return `The graph template uses "{${name}}", which is not {in}, {out}, {tag}, {clipStart} or a declared parameter.`;
    }
    if (name === 'in') inCount += 1;
    if (name === 'out') outCount += 1;
  }
  if (inCount !== 1) return 'The graph template must use {in} exactly once.';
  if (outCount !== 1) return 'The graph template must use {out} exactly once.';
  const stripped = graph.replace(PLACEHOLDER, '');
  if (stripped.includes('{') || stripped.includes('}')) return 'The graph template has an unbalanced brace.';
  if (!GRAPH_CHARS.test(stripped)) return 'The graph template contains characters outside plain filtergraph syntax.';
  if (!stripped.includes('=')) return 'The graph template must contain at least one filter with options.';
  return null;
}

/* Tokens a pixel kernel may never use: host access, constructors that escape the sandbox, and
   statements that could stall or throw past the per-frame timeout. */
const KERNEL_FORBIDDEN = [
  'require',
  'process',
  'globalThis',
  'global',
  'Function',
  'eval',
  'import',
  'constructor',
  '__proto__',
  'prototype',
  'this',
  'window',
  'document',
  'fetch',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'Buffer',
  'module',
  'exports',
  'console',
  'Reflect',
  'Proxy',
  'Symbol',
  'Object',
  'Array',
  'JSON',
  'Date',
  'RegExp',
  'Error',
  'Promise',
  'async',
  'await',
  'yield',
  'new',
  'class',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'with',
  'debugger',
  'while',
  'do',
  'try',
  'catch',
  'finally',
  'throw',
  'switch',
  'case',
  'default',
  'break',
  'continue',
];

const KERNEL_TOKEN = new RegExp(`(^|[^A-Za-z0-9_$])(${KERNEL_FORBIDDEN.join('|')})(?![A-Za-z0-9_$])`);

/**
 * Static check for a JavaScript pixel kernel. The kernel is a function body over
 * `x, y, w, h, t, r, g, b, a, p` (pixel coordinates, frame size, clip-local time, the pixel's
 * RGBA and the parameter object) that returns `[r, g, b, a]`. The renderer runs it inside a
 * `node:vm` context that exposes only `Math` and a `clamp` helper, with a per-frame timeout; this
 * check keeps host-access tokens, escapes and backslash unicode tricks out of the source.
 */
export function kernelSourceProblem(source: unknown): string | null {
  if (typeof source !== 'string') return 'A kernel effect needs a source string.';
  if (source.trim() === '') return 'A kernel effect needs a source body.';
  if (source.length > MAX_PLUGIN_VFX_SOURCE) return `The kernel source is longer than ${MAX_PLUGIN_VFX_SOURCE} characters.`;
  if (source.includes('\\')) return 'The kernel source may not contain backslashes.';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source)) return 'The kernel source contains control characters.';
  const forbidden = KERNEL_TOKEN.exec(source);
  if (forbidden !== null) return `The kernel source may not use "${forbidden[2]}".`;
  if (!/\breturn\b/.test(source)) return 'The kernel source must return [r, g, b, a].';
  return null;
}

export const VfxContributionSchema = z
  .object({
    id: z.string().regex(VFX_ID, 'an effect id must be lower-case letters, digits, dots, dashes or underscores'),
    title: z.string().min(1).max(80),
    description: z.string().max(500).default(''),
    category: z.enum(PLUGIN_VFX_CATEGORIES).default('other'),
    kind: z.enum(PLUGIN_VFX_KINDS),
    params: z.record(VfxParamSchema).default({}),
    graph: z.string().max(MAX_PLUGIN_VFX_SOURCE).optional(),
    source: z.string().max(MAX_PLUGIN_VFX_SOURCE).optional(),
  })
  .strict()
  .superRefine((contribution, context) => {
    const names = Object.keys(contribution.params);
    if (names.length > MAX_PLUGIN_VFX_PARAMS) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['params'], message: `an effect allows at most ${MAX_PLUGIN_VFX_PARAMS} parameters` });
    }
    for (const name of names) {
      if (!VFX_ID.test(name)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['params', name], message: 'a parameter name must be lower-case letters, digits, dots, dashes or underscores' });
      }
      const problem = paramDefaultProblem(name, contribution.params[name] as VfxParamSpec);
      if (problem !== null) context.addIssue({ code: z.ZodIssueCode.custom, path: ['params', name], message: problem });
    }
    if (contribution.kind === 'ffmpeg') {
      if (contribution.source !== undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['source'], message: 'an ffmpeg effect uses graph, not source' });
      }
      const problem = vfxGraphProblem(contribution.graph, names);
      if (problem !== null) context.addIssue({ code: z.ZodIssueCode.custom, path: ['graph'], message: problem });
    } else {
      if (contribution.graph !== undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['graph'], message: 'a kernel effect uses source, not graph' });
      }
      const problem = kernelSourceProblem(contribution.source);
      if (problem !== null) context.addIssue({ code: z.ZodIssueCode.custom, path: ['source'], message: problem });
    }
  });

export type VfxContribution = z.infer<typeof VfxContributionSchema>;

/** The parameter values a contribution starts with: each default, or a neutral value for its type. */
export function vfxParamDefaults(contribution: VfxContribution): Record<string, VfxParamValue> {
  const values: Record<string, VfxParamValue> = {};
  for (const [name, spec] of Object.entries(contribution.params)) {
    if (spec.default !== undefined) values[name] = spec.default;
    else if (spec.type === 'boolean') values[name] = false;
    else if (spec.type === 'string') values[name] = spec.enum?.[0] ?? '';
    else values[name] = spec.minimum ?? 0;
  }
  return values;
}

/** Check a clip's parameter values against the contribution's schema; null when they fit. */
export function vfxParamsProblem(contribution: VfxContribution, params: Record<string, unknown>): string | null {
  for (const key of Object.keys(params)) {
    if (!(key in contribution.params)) return `Unknown parameter "${key}" for ${contribution.id}.`;
  }
  for (const [name, spec] of Object.entries(contribution.params)) {
    const value = params[name];
    if (value === undefined) continue;
    if (spec.type === 'number' || spec.type === 'integer') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `Parameter "${name}" must be a number.`;
      if (spec.type === 'integer' && !Number.isInteger(value)) return `Parameter "${name}" must be a whole number.`;
      if (spec.minimum !== undefined && value < spec.minimum) return `Parameter "${name}" must be at least ${spec.minimum}.`;
      if (spec.maximum !== undefined && value > spec.maximum) return `Parameter "${name}" must be at most ${spec.maximum}.`;
    } else if (spec.type === 'boolean') {
      if (typeof value !== 'boolean') return `Parameter "${name}" must be true or false.`;
    } else {
      if (typeof value !== 'string') return `Parameter "${name}" must be a string.`;
      if (value.length > 200) return `Parameter "${name}" is too long.`;
      if (spec.enum !== undefined && !spec.enum.includes(value)) return `Parameter "${name}" must be one of ${spec.enum.join(', ')}.`;
    }
  }
  return null;
}

/** The registry key for one plugin effect: `pluginId/effectId`. */
export function vfxKey(plugin: string, effect: string): string {
  return `${plugin}/${effect}`;
}

export const PluginVfxRefSchema = z
  .object({
    plugin: z.string().regex(PLUGIN_ID, 'a plugin id must be lower-case letters, digits, dots, dashes or underscores'),
    effect: z.string().regex(VFX_ID, 'an effect id must be lower-case letters, digits, dots, dashes or underscores'),
    strength: z.number().finite().min(0).max(2).default(1),
    params: z.record(z.union([z.number().finite(), z.string().max(200), z.boolean()])).default({}),
  })
  .strict();

export type PluginVfxRef = z.infer<typeof PluginVfxRefSchema>;

export function isNeutralPluginEffects(refs: readonly PluginVfxRef[] | undefined): boolean {
  return !refs || refs.length === 0 || refs.every((ref) => ref.strength <= 0);
}

/** One-line description of a clip's plugin effect reference for timelines and tool output. */
export function describePluginVfx(ref: PluginVfxRef): string {
  const strength = ref.strength === 1 ? '' : ` x${Number(ref.strength.toFixed(3))}`;
  const params = Object.entries(ref.params)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : String(value)}`)
    .join(' ');
  return `${vfxKey(ref.plugin, ref.effect)}${strength}${params === '' ? '' : ` ${params}`}`;
}
