import { registry } from '@mintdit/core';
import type { ToolDefinition } from '@mintdit/mcp';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ToolSpec } from './types.js';

export type Risk = 'read' | 'write' | 'destructive';

/** The provider sees the same zod schema the operation layer validates. */
export function providerTools(definitions: ToolDefinition[]): ToolSpec[] {
  return definitions.map((definition) => {
    const parameters = zodToJsonSchema(definition.inputSchema, { $refStrategy: 'none' }) as Record<string, unknown>;
    delete parameters.$schema;
    return { name: definition.name, description: definition.description, parameters };
  });
}

export function riskOf(definition: ToolDefinition): Risk {
  if (definition.annotations.readOnlyHint === true) return 'read';
  if (definition.annotations.destructiveHint === true) return 'destructive';
  return 'write';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invocationRisk(name: string): Risk {
  const dotted = name.replaceAll('_', '.');
  const canonical = registry.get(name) !== undefined ? name : registry.get(dotted) !== undefined ? dotted : undefined;
  if (canonical === 'project.replace') return 'destructive';
  /* An unknown id never executes, so it is a mistake to report, not a reason to ask for approval. */
  if (canonical === undefined) return 'write';
  const definition = registry.get(canonical);
  if (definition === undefined) return 'write';
  if (definition.readOnly) return 'read';
  return definition.destructive ? 'destructive' : 'write';
}

/** A batch inherits the highest risk inside it; an unknown operation is treated as destructive. */
export function riskOfCall(definition: ToolDefinition, args: unknown): Risk {
  if (definition.name !== 'project_apply' || !isRecord(args) || !Array.isArray(args.ops)) return riskOf(definition);
  let risk: Risk = 'write';
  for (const invocation of args.ops) {
    if (!isRecord(invocation) || typeof invocation.op !== 'string') return 'destructive';
    const next = invocationRisk(invocation.op);
    if (next === 'destructive') return 'destructive';
    if (next === 'write') risk = 'write';
  }
  return risk;
}

const ID_KEYS = ['clipId', 'trackId', 'assetId', 'cueId', 'id'] as const;

function idsOf(args: unknown): string[] {
  if (!isRecord(args)) return [];
  const ids: string[] = [];
  for (const key of ID_KEYS) {
    const value = args[key];
    if (typeof value === 'string' && value !== '') ids.push(value);
  }
  return ids;
}

/** A one-line card title: the operations, then any ids they name. */
export function summarizeCall(definition: ToolDefinition, args: unknown): string {
  if (definition.name === 'project_apply' && isRecord(args) && Array.isArray(args.ops)) {
    const names: string[] = [];
    const ids: string[] = [];
    for (const invocation of args.ops) {
      if (!isRecord(invocation)) continue;
      if (typeof invocation.op === 'string') names.push(invocation.op);
      ids.push(...idsOf(invocation.args));
    }
    const parts = [names.join(', '), ids.length === 0 ? '' : `(${ids.slice(0, 6).join(', ')})`].filter((part) => part !== '');
    return parts.join(' ').slice(0, 160);
  }
  if (definition.name === 'canvas_apply' && isRecord(args) && Array.isArray(args.steps)) {
    const names: string[] = [];
    const ids: string[] = [];
    for (const step of args.steps) {
      if (!isRecord(step)) continue;
      if (typeof step.op === 'string') names.push(typeof step.kind === 'string' ? `${step.op} ${step.kind}` : step.op);
      ids.push(...idsOf(step));
    }
    const parts = [names.join(', '), ids.length === 0 ? '' : `(${ids.slice(0, 6).join(', ')})`].filter((part) => part !== '');
    return parts.join(' ').slice(0, 160);
  }
  const ids = idsOf(args);
  return (ids.length === 0 ? definition.title : `${definition.title} (${ids.slice(0, 4).join(', ')})`).slice(0, 160);
}
