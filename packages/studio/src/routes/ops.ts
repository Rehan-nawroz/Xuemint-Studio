import type { HistoryEntry, ProjectStore } from '@xuemint/core';
import { XuemintError, type HistorySummary, type ProjectPayload } from '@xuemint/schema';
import { z } from 'zod';

const OPS = z
  .object({
    ops: z.array(z.object({ op: z.string().min(1), args: z.record(z.unknown()).default({}) })),
    baseRevision: z.number().int().nonnegative().optional(),
  })
  .strict();

const STUDIO_AUTHOR = { kind: 'user' as const, name: 'studio' };

/* The whole previous document stays on disk for undo; the UI only needs the shape. */
export function historyOf(store: ProjectStore, limit = 50): HistorySummary[] {
  return store
    .history()
    .map((entry: HistoryEntry): HistorySummary => ({
      seq: entry.seq,
      at: entry.at,
      author: entry.author,
      revisionBefore: entry.revisionBefore,
      revisionAfter: entry.revisionAfter,
      ops: entry.ops.map((invocation) => ({ op: invocation.op })),
    }))
    .reverse()
    .slice(0, limit);
}

export function payloadOf(store: ProjectStore): ProjectPayload {
  return { project: store.read(), history: historyOf(store) };
}

export async function applyOps(store: ProjectStore, input: unknown): Promise<ProjectPayload> {
  const parsed = OPS.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError(
      'INVALID_ARGS',
      `A batch needs \"ops\" and an optional \"baseRevision\": ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      { issues: parsed.error.issues },
    );
  }
  const { ops, baseRevision } = parsed.data;
  // Check before the empty-batch rule, so a stale client is told to reload rather than to add ops.
  if (baseRevision !== undefined && baseRevision !== store.read().revision) {
    throw new XuemintError(
      'STALE_REVISION',
      `This batch was built on revision ${baseRevision}, but the project is at revision ${store.read().revision}.`,
      { baseRevision, currentRevision: store.read().revision },
    );
  }
  await store.apply({ ops, baseRevision, author: STUDIO_AUTHOR });
  return payloadOf(store);
}

export async function undoOp(store: ProjectStore): Promise<ProjectPayload> {
  await store.undo();
  return payloadOf(store);
}

export async function redoOp(store: ProjectStore): Promise<ProjectPayload> {
  await store.redo();
  return payloadOf(store);
}
