import { z } from 'zod';
import { XuemintError } from './errors.js';

export const BOARD_VERSION = 1 as const;

const COLOR = z.enum(['neutral', 'amber', 'blue', 'green', 'rose']);
const ID = z.string().min(1).max(80);
const POSITION = z.number().finite().min(-100000).max(100000);
const SIZE = z.number().finite().min(80).max(4000);

const NodeBase = z.object({
  id: ID,
  x: POSITION,
  y: POSITION,
  w: SIZE.default(280),
  h: SIZE.default(180),
});

export const BoardNoteSchema = NodeBase.extend({
  kind: z.literal('note'),
  text: z.string().max(4000).default(''),
  color: COLOR.default('neutral'),
}).strict();

export const BoardAssetSchema = NodeBase.extend({
  kind: z.literal('asset'),
  assetId: ID,
  caption: z.string().max(300).default(''),
}).strict();

export const BoardLinkSchema = NodeBase.extend({
  kind: z.literal('link'),
  url: z.string().min(1).max(2048),
  title: z.string().max(300).default(''),
  description: z.string().max(1000).default(''),
}).strict();

export const BoardShotSchema = NodeBase.extend({
  kind: z.literal('shot'),
  title: z.string().max(300).default('Untitled shot'),
  description: z.string().max(2000).default(''),
  status: z.enum(['idea', 'ready', 'shot', 'done']).default('idea'),
  assetId: ID.nullable().default(null),
}).strict();

/** A prompt that becomes an image; the asset id stays null until a result is imported. */
export const BoardImageSchema = NodeBase.extend({
  kind: z.literal('image'),
  prompt: z.string().max(2000).default(''),
  size: z.enum(['1024x1024', '1024x1536', '1536x1024']).default('1024x1024'),
  assetId: ID.nullable().default(null),
  caption: z.string().max(300).default(''),
}).strict();

/** A line of speech and the audio asset made from it. */
export const BoardVoiceSchema = NodeBase.extend({
  kind: z.literal('voice'),
  text: z.string().max(4096).default(''),
  voice: z.string().min(1).max(80).default('alloy'),
  assetId: ID.nullable().default(null),
  caption: z.string().max(300).default(''),
}).strict();

export const BoardNodeSchema = z.discriminatedUnion('kind', [
  BoardNoteSchema,
  BoardAssetSchema,
  BoardLinkSchema,
  BoardShotSchema,
  BoardImageSchema,
  BoardVoiceSchema,
]);

export const BoardEdgeSchema = z
  .object({
    id: ID,
    from: ID,
    to: ID,
    label: z.string().max(200).default(''),
  })
  .strict();

export const BoardSchema = z
  .object({
    version: z.literal(BOARD_VERSION),
    name: z.string().max(200).default('Board'),
    revision: z.number().int().nonnegative().default(0),
    updatedAt: z.string().min(1).optional(),
    nodes: z.array(BoardNodeSchema).max(500).default([]),
    edges: z.array(BoardEdgeSchema).max(1000).default([]),
  })
  .strict()
  .superRefine((board, ctx) => {
    const ids = new Set<string>();
    for (const node of board.nodes) {
      if (ids.has(node.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes'], message: `duplicate node id ${node.id}` });
      ids.add(node.id);
    }
    const edgeIds = new Set<string>();
    for (const edge of board.edges) {
      if (edgeIds.has(edge.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: `duplicate edge id ${edge.id}` });
      edgeIds.add(edge.id);
      if (!ids.has(edge.from) || !ids.has(edge.to)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: `edge ${edge.id} must connect two nodes` });
      }
      if (edge.from === edge.to) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['edges'], message: `edge ${edge.id} cannot loop` });
      }
    }
  });

export type BoardNode = z.infer<typeof BoardNodeSchema>;
export type BoardNote = z.infer<typeof BoardNoteSchema>;
export type BoardAsset = z.infer<typeof BoardAssetSchema>;
export type BoardLink = z.infer<typeof BoardLinkSchema>;
export type BoardShot = z.infer<typeof BoardShotSchema>;
export type BoardImage = z.infer<typeof BoardImageSchema>;
export type BoardVoice = z.infer<typeof BoardVoiceSchema>;
export type BoardEdge = z.infer<typeof BoardEdgeSchema>;
export type Board = z.infer<typeof BoardSchema>;

/** An empty board for a project that has never opened the canvas. */
export function createBoard(now = new Date().toISOString()): Board {
  return BoardSchema.parse({ version: BOARD_VERSION, revision: 0, updatedAt: now });
}

/** Read a board from anything, refusing a version this build does not understand. */
export function parseBoard(value: unknown): Board {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new XuemintError('INVALID_BOARD', 'A board must be a JSON object.');
  }
  const version = (value as { version?: unknown }).version;
  if (version !== BOARD_VERSION) {
    throw new XuemintError('UNSUPPORTED_SCHEMA', `Unsupported board version ${JSON.stringify(version)}; this build reads version ${BOARD_VERSION}.`, {
      schemaVersion: version,
    });
  }
  const parsed = BoardSchema.safeParse(value);
  if (!parsed.success) {
    const summary = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ');
    throw new XuemintError('INVALID_BOARD', `Invalid board: ${summary}`, { issues: parsed.error.issues });
  }
  return parsed.data;
}

/** Stable JSON with a trailing newline, matching the project writer. */
export function serializeBoard(board: Board): string {
  return `${JSON.stringify(BoardSchema.parse(board), null, 2)}\n`;
}