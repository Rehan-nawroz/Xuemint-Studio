import { z } from 'zod';
import { XuemintError } from './errors.js';

/**
 * Declared template variables, following HyperFrames' composition variables
 * (`docs/concepts/variables.mdx`, Apache-2.0): a project declares the inputs a template accepts
 * (string, number, color, boolean, enum, font or image), with labels, descriptions, roles,
 * `portrays` metadata and defaults. Batch rows and cloud render payloads are validated against
 * the declarations before a render starts.
 */

export const VARIABLE_KINDS = ['string', 'number', 'color', 'boolean', 'enum', 'font', 'image'] as const;
export type VariableKind = (typeof VARIABLE_KINDS)[number];

export const VARIABLE_ROLES = ['content', 'style', 'timing', 'motion', 'layout'] as const;
export type VariableRole = (typeof VARIABLE_ROLES)[number];

export const VARIABLE_PORTRAYS = [
  'subject_name',
  'subject_domain',
  'subject_tagline',
  'subject_logo',
  'recommended_position',
  'competitor_name',
  'authority_badge',
  'host_identity',
] as const;
export type VariablePortrays = (typeof VARIABLE_PORTRAYS)[number];

export const MAX_VARIABLES = 64;
export const MAX_VARIABLE_STRING = 2000;
export const MAX_VARIABLES_PAYLOAD_BYTES = 256 * 1024;

const COLOR = /^#[0-9A-Fa-f]{6}$/;
const VARIABLE_ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

export type ProjectVariable = {
  id: string;
  kind: VariableKind;
  label?: string;
  description?: string;
  default?: string | number | boolean;
  options?: string[];
  minimum?: number;
  maximum?: number;
  role?: VariableRole;
  portrays?: VariablePortrays[];
};

function labelOf(variable: Pick<ProjectVariable, 'id' | 'label'>): string {
  return variable.label ?? variable.id;
}

/** The first problem with one value against a variable's kind, options and bounds, or null. */
export function variableValueProblem(variable: ProjectVariable, value: unknown): string | null {
  const label = labelOf(variable);
  switch (variable.kind) {
    case 'string':
      if (typeof value !== 'string') return `${label} must be text.`;
      if (value.length > MAX_VARIABLE_STRING) return `${label} must be at most ${MAX_VARIABLE_STRING} characters.`;
      return null;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${label} must be a number.`;
      if (variable.minimum !== undefined && value < variable.minimum) return `${label} must be at least ${variable.minimum}.`;
      if (variable.maximum !== undefined && value > variable.maximum) return `${label} must be at most ${variable.maximum}.`;
      return null;
    }
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? null : `${label} must be a colour like #ff8800.`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${label} must be true or false.`;
    case 'enum': {
      const options = variable.options ?? [];
      if (typeof value !== 'string') return `${label} must be one of: ${options.join(', ')}.`;
      return options.includes(value) ? null : `${label} must be one of: ${options.join(', ')}.`;
    }
    case 'font':
      if (typeof value !== 'string' || value.trim() === '') return `${label} must be a font family or font path.`;
      if (value.length > MAX_VARIABLE_STRING) return `${label} must be at most ${MAX_VARIABLE_STRING} characters.`;
      return null;
    case 'image':
      if (typeof value !== 'string' || value.trim() === '') return `${label} must be an image path or URL.`;
      if (value.length > MAX_VARIABLE_STRING) return `${label} must be at most ${MAX_VARIABLE_STRING} characters.`;
      return null;
  }
}

/** The first problem with a variable declaration, or null when it is consistent. */
export function variableProblem(variable: ProjectVariable): string | null {
  const label = labelOf(variable);
  if (!VARIABLE_ID.test(variable.id)) {
    return 'Variable ids start with a letter and use letters, digits, dots, dashes or underscores (max 64).';
  }
  if (variable.kind === 'enum') {
    if (variable.options === undefined || variable.options.length === 0) return `${label} is an enum and needs options.`;
    if (variable.minimum !== undefined || variable.maximum !== undefined) return `${label} can only have a minimum or maximum when it is a number.`;
  } else if (variable.options !== undefined) {
    return `${label} can only have options when it is an enum.`;
  }
  if (variable.kind === 'number') {
    if (variable.minimum !== undefined && variable.maximum !== undefined && variable.minimum > variable.maximum) {
      return `${label} minimum is above its maximum.`;
    }
  } else if (variable.minimum !== undefined || variable.maximum !== undefined) {
    return `${label} can only have a minimum or maximum when it is a number.`;
  }
  if (variable.default !== undefined) {
    const problem = variableValueProblem(variable, variable.default);
    if (problem !== null) return `Default is invalid: ${problem}`;
  }
  return null;
}

/** The first duplicate id or inconsistent declaration in a variable table, or null. */
export function variableTableProblem(variables: readonly ProjectVariable[]): string | null {
  if (variables.length > MAX_VARIABLES) return `At most ${MAX_VARIABLES} variables are allowed.`;
  const seen = new Set<string>();
  for (const variable of variables) {
    const problem = variableProblem(variable);
    if (problem !== null) return problem;
    if (seen.has(variable.id)) return `Variable id "${variable.id}" is used more than once.`;
    seen.add(variable.id);
  }
  return null;
}

export const ProjectVariableSchema = z
  .object({
    id: z.string().max(64).describe('Variable id used in batch rows, template property values and {{id}} text placeholders.'),
    kind: z.enum(VARIABLE_KINDS).describe('Variable kind: string, number, color, boolean, enum, font or image.'),
    label: z.string().min(1).max(80).optional().describe('Human-readable name shown to editors and agents.'),
    description: z.string().max(300).optional().describe('What the variable means, for editors and agents.'),
    default: z.union([z.string().max(MAX_VARIABLE_STRING), z.number().finite(), z.boolean()]).optional().describe('Value used when a batch row omits the variable.'),
    options: z.array(z.string().max(200)).min(1).max(64).optional().describe('Approved values for an enum variable.'),
    minimum: z.number().finite().optional().describe('Smallest allowed number (number variables only).'),
    maximum: z.number().finite().optional().describe('Largest allowed number (number variables only).'),
    role: z.enum(VARIABLE_ROLES).optional().describe('Which aspect of the composition the variable affects.'),
    portrays: z.array(z.enum(VARIABLE_PORTRAYS)).max(8).optional().describe('What the slot stands for, so editing agents do not fill identity slots with invented copy.'),
  })
  .strict()
  .superRefine((variable, ctx) => {
    const problem = variableProblem(variable as ProjectVariable);
    if (problem !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['id'], message: problem });
  });

export type ResolvedVariables = {
  /** Declared values plus defaults; row values for declared variables take precedence. */
  values: Record<string, unknown>;
  declared: Set<string>;
  /** Row keys that are not declared variables (empty under strict validation). */
  unknown: string[];
};

/**
 * Validate a row of values against declared variables and fill missing declared defaults.
 * Strict mode rejects keys that are not declared; declared values are always type-checked.
 */
export function resolveVariableValues(
  variables: readonly ProjectVariable[],
  row: Record<string, unknown>,
  options: { strict?: boolean } = {},
): ResolvedVariables {
  const declared = new Map(variables.map((variable) => [variable.id, variable]));
  const values: Record<string, unknown> = {};
  for (const variable of variables) {
    if (Object.hasOwn(row, variable.id)) {
      const value = row[variable.id];
      const problem = variableValueProblem(variable, value);
      if (problem !== null) throw new XuemintError('INVALID_ARGS', `Variable "${variable.id}" is invalid: ${problem}`, { key: variable.id });
      values[variable.id] = value;
    } else if (variable.default !== undefined) {
      const problem = variableValueProblem(variable, variable.default);
      if (problem !== null) throw new XuemintError('INVALID_PROJECT', `Variable "${variable.id}" has an invalid default: ${problem}`, { key: variable.id });
      values[variable.id] = variable.default;
    }
  }
  const unknown: string[] = [];
  for (const key of Object.keys(row)) {
    if (declared.has(key)) continue;
    if (options.strict === true) {
      throw new XuemintError('INVALID_ARGS', `Variable "${key}" is not declared on this project.`, { key });
    }
    unknown.push(key);
  }
  return { values, declared: new Set(declared.keys()), unknown };
}

function jsonSafe(value: unknown, path: string): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : `${path} must be a finite number.`;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const problem = jsonSafe(value[index], `${path}[${index}]`);
      if (problem !== null) return problem;
    }
    return null;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return `${path} must be a plain JSON object.`;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const problem = jsonSafe(entry, `${path}.${key}`);
      if (problem !== null) return problem;
    }
    return null;
  }
  return `${path} must be a JSON value.`;
}

/** The first problem with a variables payload (plain JSON object, size cap), or null. */
export function variablesPayloadProblem(values: unknown, options: { maxBytes?: number } = {}): string | null {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) return 'Variables must be a JSON object of values.';
  const prototype = Object.getPrototypeOf(values) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return 'Variables must be a plain JSON object.';
  const safe = jsonSafe(values, 'variables');
  if (safe !== null) return safe;
  const maxBytes = options.maxBytes ?? MAX_VARIABLES_PAYLOAD_BYTES;
  const bytes = new TextEncoder().encode(JSON.stringify(values)).length;
  if (bytes > maxBytes) return `Variables are ${bytes} bytes; at most ${maxBytes} bytes are allowed.`;
  return null;
}

/** One row of a JSONL batch file for cloud renders (outputKey, optional variables and executionName). */
export type VariableBatchRow = {
  outputKey: string;
  variables?: Record<string, unknown>;
  executionName?: string;
};

/** Parse a JSONL batch file: one JSON object per line with outputKey and optional variables. */
export function parseVariableBatchRows(raw: string, source = 'batch'): VariableBatchRow[] {
  const lines = raw.split(/\r?\n/);
  const rows: VariableBatchRow[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (line === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch (error) {
      throw new XuemintError('INVALID_ARGS', `Invalid JSON on line ${index + 1} of ${source}: ${error instanceof Error ? error.message : String(error)}`, {
        source,
        line: index + 1,
      });
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} must be a JSON object.`, { source, line: index + 1 });
    }
    const record = parsed as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== 'outputKey' && key !== 'variables' && key !== 'executionName') {
        throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} has an unknown field "${key}".`, { source, line: index + 1, key });
      }
    }
    if (typeof record.outputKey !== 'string' || record.outputKey.trim() === '' || record.outputKey.length > 1024) {
      throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} needs a non-empty outputKey string.`, { source, line: index + 1 });
    }
    if (seen.has(record.outputKey)) {
      throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} repeats outputKey "${record.outputKey}".`, { source, line: index + 1, key: record.outputKey });
    }
    seen.add(record.outputKey);
    let variables: Record<string, unknown> | undefined;
    if (record.variables !== undefined) {
      const problem = variablesPayloadProblem(record.variables);
      if (problem !== null) {
        throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} has invalid variables: ${problem}`, { source, line: index + 1 });
      }
      variables = record.variables as Record<string, unknown>;
    }
    let executionName: string | undefined;
    if (record.executionName !== undefined) {
      if (typeof record.executionName !== 'string' || record.executionName.length === 0 || record.executionName.length > 128) {
        throw new XuemintError('INVALID_ARGS', `Line ${index + 1} of ${source} executionName must be a non-empty string.`, { source, line: index + 1 });
      }
      executionName = record.executionName;
    }
    rows.push({
      outputKey: record.outputKey,
      ...(variables === undefined ? {} : { variables }),
      ...(executionName === undefined ? {} : { executionName }),
    });
  }
  if (rows.length === 0) {
    throw new XuemintError('INVALID_ARGS', `${source} contains zero rows.`, { source });
  }
  return rows;
}
