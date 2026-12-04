import { resolve } from 'node:path';
import type { ProjectStore } from '@mintdit/core';
import {
  BoardEdgeSchema,
  BoardNodeSchema,
  BoardSchema,
  MintditError,
  newId,
  type Board,
  type BoardNode,
} from '@mintdit/schema';
import { z } from 'zod';
import type { ToolDefinition, ToolDeps } from './tools.js';

const POSITION = z.number().finite().min(-100000).max(100000);
const SIZE = z.number().finite().min(80).max(4000);
const ID = z.string().min(1).max(80);

const PROJECT = z
  .string()
  .min(1)
  .describe('Project directory: absolute, or relative to the server working directory.');

const BASE_REVISION = z
  .number()
  .int()
  .nonnegative()
  .optional()
  .describe('The board revision canvas_read returned. A write built on an older revision is refused.');

const ADD = z
  .object({
    op: z.literal('add'),
    kind: z.enum(['note', 'asset', 'link', 'shot', 'image', 'voice']),
    id: ID.optional().describe('Only when the person named one; otherwise a fresh id is made.'),
    x: POSITION.optional(),
    y: POSITION.optional(),
    w: SIZE.optional(),
    h: SIZE.optional(),
    text: z.string().max(4000).optional(),
    color: z.enum(['neutral', 'amber', 'blue', 'green', 'rose']).optional(),
    url: z.string().min(1).max(2048).optional(),
    title: z.string().max(300).optional(),
    description: z.string().max(2000).optional(),
    status: z.enum(['idea', 'ready', 'shot', 'done']).optional(),
    assetId: ID.nullable().optional(),
    prompt: z.string().max(2000).optional(),
    size: z.enum(['1024x1024', '1024x1536', '1536x1024']).optional(),
    voice: z.string().min(1).max(80).optional(),
    caption: z.string().max(300).optional(),
  })
  .passthrough();

const UPDATE = z
  .object({
    op: z.literal('update'),
    id: ID,
  })
  .passthrough();

const REMOVE = z.object({ op: z.literal('remove'), id: ID }).strict();
const WIRE = z.object({ op: z.literal('wire'), from: ID, to: ID, label: z.string().max(200).optional() }).strict();
const UNWIRE = z.object({ op: z.literal('unwire'), from: ID, to: ID }).strict();

const STEP = z.discriminatedUnion('op', [ADD, UPDATE, REMOVE, WIRE, UNWIRE]);

const READ = z.object({ project: PROJECT }).strict();
const APPLY = z
  .object({
    project: PROJECT,
    baseRevision: BASE_REVISION,
    steps: z.array(STEP).min(1).max(100).describe('The board steps to apply as one revision-checked batch.'),
  })
  .strict();

export type CanvasStep = z.infer<typeof STEP>;

function failure(error: unknown) {
  if (error instanceof MintditError) {
    return { ok: false as const, code: error.code, message: error.message, details: error.details };
  }
  if (error instanceof z.ZodError) {
    return {
      ok: false as const,
      code: 'INVALID_ARGS',
      message: error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; '),
    };
  }
  return { ok: false as const, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

async function withStore<T>(
  deps: ToolDeps,
  given: string,
  work: (store: ProjectStore) => Promise<T>,
): Promise<T | ReturnType<typeof failure>> {
  let store: ProjectStore | undefined;
  try {
    store = await deps.storeFor(resolve(deps.cwd ?? process.cwd(), given));
    return await work(store);
  } catch (error) {
    return failure(error);
  } finally {
    if (deps.keepOpen !== true) await store?.close();
  }
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Build one node from the flat `add` step, then let the board schema be the judge. */
function nodeOf(step: Record<string, unknown>, position: { x: number; y: number }): BoardNode {
  const base = {
    id: typeof step.id === 'string' && step.id !== '' ? step.id : newId('nod'),
    x: typeof step.x === 'number' ? step.x : position.x,
    y: typeof step.y === 'number' ? step.y : position.y,
    w: typeof step.w === 'number' ? step.w : 280,
    h: typeof step.h === 'number' ? step.h : 180,
  };
  const kind = step.kind;
  let node: Record<string, unknown>;
  switch (kind) {
    case 'note':
      node = { ...base, kind, text: text(step.text, ''), color: step.color ?? 'neutral' };
      break;
    case 'asset':
      node = { ...base, kind, assetId: step.assetId, caption: text(step.caption, '') };
      break;
    case 'link':
      node = { ...base, kind, url: step.url, title: text(step.title, ''), description: text(step.description, '') };
      break;
    case 'shot':
      node = {
        ...base,
        kind,
        title: text(step.title, 'Untitled shot'),
        description: text(step.description, ''),
        status: step.status ?? 'idea',
        assetId: step.assetId ?? null,
      };
      break;
    case 'image':
      node = {
        ...base,
        kind,
        prompt: text(step.prompt, ''),
        size: step.size ?? '1024x1024',
        assetId: step.assetId ?? null,
        caption: text(step.caption, ''),
      };
      break;
    case 'voice':
      node = {
        ...base,
        kind,
        text: text(step.text, ''),
        voice: step.voice ?? 'alloy',
        assetId: step.assetId ?? null,
        caption: text(step.caption, ''),
      };
      break;
    default:
      throw new MintditError('INVALID_ARGS', `Unknown node kind ${JSON.stringify(kind)}.`, { kind });
  }
  const parsed = BoardNodeSchema.safeParse(node);
  if (!parsed.success) {
    throw new MintditError(
      'INVALID_BOARD',
      `That ${String(kind)} node is not valid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  return parsed.data;
}

/** Apply every step in memory; the whole batch lands or none of it does. */
export function applyCanvasSteps(board: Board, steps: CanvasStep[]): Board {
  let nodes = [...board.nodes];
  let edges = [...board.edges];

  for (const step of steps) {
    if (step.op === 'add') {
      const lowest = nodes.reduce((value, node) => Math.max(value, node.y + node.h), 0);
      /* New cards start clear of the floating panel on the left of the board. */
      const position = { x: 360, y: nodes.length === 0 ? 40 : lowest + 40 };
      nodes = [...nodes, nodeOf(step as Record<string, unknown>, position)];
    } else if (step.op === 'update') {
      const id = step.id;
      const fields = { ...(step as unknown as Record<string, unknown>) };
      delete fields.op;
      delete fields.id;
      const index = nodes.findIndex((node) => node.id === id);
      if (index < 0) throw new MintditError('INVALID_BOARD', `No node is on the board as ${id}.`, { id });
      const current = nodes[index]!;
      const merged = { ...current, ...fields, id: current.id, kind: current.kind };
      const parsed = BoardNodeSchema.safeParse(merged);
      if (!parsed.success) {
        throw new MintditError(
          'INVALID_BOARD',
          `That change does not fit the node: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`,
          { issues: parsed.error.issues },
        );
      }
      nodes = nodes.map((node, at) => (at === index ? parsed.data : node));
    } else if (step.op === 'remove') {
      if (!nodes.some((node) => node.id === step.id)) {
        throw new MintditError('INVALID_BOARD', `No node is on the board as ${step.id}.`, { id: step.id });
      }
      nodes = nodes.filter((node) => node.id !== step.id);
      edges = edges.filter((edge) => edge.from !== step.id && edge.to !== step.id);
    } else if (step.op === 'wire') {
      if (step.from === step.to) throw new MintditError('INVALID_ARGS', 'A wire cannot loop back to its own node.', {});
      if (!nodes.some((node) => node.id === step.from)) {
        throw new MintditError('INVALID_BOARD', `No node is on the board as ${step.from}.`, { id: step.from });
      }
      if (!nodes.some((node) => node.id === step.to)) {
        throw new MintditError('INVALID_BOARD', `No node is on the board as ${step.to}.`, { id: step.to });
      }
      if (edges.some((edge) => edge.from === step.from && edge.to === step.to)) continue;
      edges = [
        ...edges,
        BoardEdgeSchema.parse({ id: newId('edg'), from: step.from, to: step.to, label: step.label ?? '' }),
      ];
    } else {
      edges = edges.filter((edge) => !(edge.from === step.from && edge.to === step.to));
    }
  }

  const parsed = BoardSchema.safeParse({ ...board, nodes, edges });
  if (!parsed.success) {
    throw new MintditError(
      'INVALID_BOARD',
      `The board would be invalid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  return parsed.data;
}

function readTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'canvas_read',
    title: 'canvas.read',
    description: 'Read the planning board: every note, shot, picture, link and wire on the canvas.',
    inputSchema: READ,
    annotations: { title: 'canvas.read', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(args) {
      const parsed = READ.parse(args);
      const result = await withStore(deps, parsed.project, async (store) => {
        const board = await store.readBoard();
        return { ok: true as const, revision: store.read().revision, data: { board } };
      });
      return result;
    },
  };
}

/** Step ops arrive bare (`add`) or dotted (`card.add`); both mean the same step. */
export function normalizeSteps(args: Record<string, unknown>): Record<string, unknown> {
  const steps = args.steps;
  if (!Array.isArray(steps)) return args;
  return {
    ...args,
    steps: steps.map((step) => {
      if (typeof step !== 'object' || step === null) return step;
      const record = step as Record<string, unknown>;
      const op = record.op;
      if (typeof op !== 'string') return step;
      return { ...record, op: op.includes('.') ? op.slice(op.indexOf('.') + 1) : op };
    }),
  };
}

function applyTool(deps: ToolDeps): ToolDefinition {
  return {
    name: 'canvas_apply',
    title: 'canvas.apply',
    description:
      'Change the planning board as one revision-checked batch: add, update or remove cards, and wire cards together. New cards default to a column below the last one.',
    inputSchema: APPLY,
    annotations: { title: 'canvas.apply', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    normalizeArgs: normalizeSteps,
    async run(args) {
      const parsed = APPLY.parse(normalizeSteps(args));
      const result = await withStore(deps, parsed.project, async (store) => {
        const board = await store.readBoard();
        const next = applyCanvasSteps(board, parsed.steps);
        const saved = await store.saveBoard(next, parsed.baseRevision ?? board.revision);
        return { ok: true as const, revision: store.read().revision, data: { board: saved } };
      });
      return result;
    },
  };
}

export function canvasTools(deps: ToolDeps): ToolDefinition[] {
  return [readTool(deps), applyTool(deps)];
}