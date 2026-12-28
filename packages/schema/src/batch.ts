import { XuemintError } from './errors.js';
import type { Project } from './project.js';
import { templateValueProblem, type TemplateValue } from './template.js';

/**
 * Batch and personalisation render helpers: read a rows file, resolve output paths from a
 * template with `{index}` and `{key}` placeholders, and apply one row's variables to a project
 * copy — template property values on template clips and `{{key}}` placeholders in text clips.
 */

export type BatchRow = Record<string, unknown>;

const PLACEHOLDER = /\{([A-Za-z0-9_.-]+)\}/g;
const TEXT_TOKEN = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Parse a rows file: a JSON array of objects, or an object with a `rows` array. */
export function parseBatchRows(raw: string, source = 'batch'): BatchRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `Invalid JSON in ${source}: ${error instanceof Error ? error.message : String(error)}`, { source });
  }
  const rows = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed.rows : undefined;
  if (!Array.isArray(rows)) {
    throw new XuemintError('INVALID_ARGS', `${source} must be a JSON array of objects, or an object with a "rows" array.`, { source });
  }
  if (rows.length === 0) {
    throw new XuemintError('INVALID_ARGS', `${source} contains zero rows.`, { source });
  }
  return rows.map((row, index) => {
    if (!isRecord(row)) {
      throw new XuemintError('INVALID_ARGS', `Row ${index} must be a JSON object of variable values.`, { index });
    }
    return row;
  });
}

function placeholderValue(row: BatchRow, key: string, index: number): string {
  if (key === 'index') return String(index);
  if (!Object.hasOwn(row, key)) {
    throw new XuemintError('INVALID_ARGS', `Missing value for placeholder {${key}} in row ${index}.`, { key, index });
  }
  const value = row[key];
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw new XuemintError('INVALID_ARGS', `Placeholder {${key}} in row ${index} must resolve to a string, number or boolean.`, { key, index });
}

/** Fill `{index}` and `{key}` placeholders in an output path template from one row. */
export function resolveOutputTemplate(template: string, row: BatchRow, index: number): string {
  return template.replace(PLACEHOLDER, (_match, key: string) => placeholderValue(row, key, index));
}

function isTemplateValue(value: unknown): value is TemplateValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

export type BatchVariableResult = {
  project: Project;
  /** Clip ids whose template values or text changed. */
  changed: string[];
  /** Row keys that matched no template property and no `{{key}}` text placeholder. */
  unknown: string[];
};

/**
 * Apply one batch row to a copy of the project: keys matching a template property id set that
 * property on every clip playing the template's composition, and `{{key}}` tokens in text clips
 * are replaced with the row's value.
 */
export function applyBatchVariables(project: Project, row: BatchRow): BatchVariableResult {
  const next = structuredClone(project);
  const changed = new Set<string>();
  const used = new Set<string>();
  const keys = Object.keys(row);
  for (const template of next.templates) {
    const propertyIds = new Set(template.properties.map((property) => property.id));
    const matching = keys.filter((key) => propertyIds.has(key));
    if (matching.length === 0) continue;
    for (const track of next.tracks) {
      for (const clip of track.clips) {
        if (clip.compId !== template.compId) continue;
        const merged: Record<string, TemplateValue> = { ...clip.templateValues };
        for (const key of matching) {
          const value = row[key];
          if (!isTemplateValue(value)) {
            throw new XuemintError('INVALID_ARGS', `Row value for "${key}" must be a string, number or boolean.`, { key });
          }
          const problem = templateValueProblem(template, { [key]: value });
          if (problem !== null) throw new XuemintError('INVALID_ARGS', `Row value for "${key}" is invalid: ${problem}`, { key });
          merged[key] = value;
          used.add(key);
        }
        clip.templateValues = merged;
        changed.add(clip.id);
      }
    }
  }
  for (const track of next.tracks) {
    for (const clip of track.clips) {
      if (clip.text === null) continue;
      let touched = false;
      const value = clip.text.value.replace(TEXT_TOKEN, (match, key: string) => {
        if (!Object.hasOwn(row, key)) return match;
        const replacement = row[key];
        if (!isTemplateValue(replacement)) return match;
        used.add(key);
        touched = true;
        return String(replacement);
      });
      if (touched) {
        clip.text.value = value;
        changed.add(clip.id);
      }
    }
  }
  const unknown = keys.filter((key) => !used.has(key));
  return { project: next, changed: [...changed], unknown };
}
