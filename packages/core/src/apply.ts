import { MintditError, type Project } from '@mintdit/schema';
import type { ZodIssue } from 'zod';
import type { HistoryEntry } from './history.js';
import { getOp } from './ops/registry.js';
import type { AnyOpDefinition, Author, OpContext, OpInvocation } from './ops/types.js';

export type BatchRequest = {
  ops: OpInvocation[];
  baseRevision?: number;
  base?: Project;
  author: Author;
  at?: string;
};

export type ApplyOutcome = { project: Project; entry: HistoryEntry };

type Prepared = { definition: AnyOpDefinition; args: unknown };

function describeIssues(issues: ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ');
}

/* Every failure leaving applyBatch names the operation and its place in the batch. */
function annotate(error: unknown, invocation: OpInvocation, index: number): unknown {
  if (!(error instanceof MintditError)) return error;
  return new MintditError(error.code, error.message, { ...error.details, op: invocation.op, index });
}

function prepare(invocation: OpInvocation, index: number): Prepared {
  let definition: AnyOpDefinition;
  try {
    definition = getOp(invocation.op);
  } catch (error) {
    throw annotate(error, invocation, index);
  }
  const parsed = definition.schema.safeParse(invocation.args);
  if (!parsed.success) {
    throw new MintditError(
      'INVALID_ARGS',
      `Operation ${invocation.op} at index ${index} has invalid arguments: ${describeIssues(parsed.error.issues)}`,
      { op: invocation.op, index, issues: parsed.error.issues },
    );
  }
  return { definition, args: parsed.data };
}

/**
 * The single gate every change goes through. A batch is all-or-nothing: every operation is
 * looked up and validated before the first one touches the document, so a bad op at index 7
 * leaves the project exactly as it was.
 */
export function applyBatch(project: Project, request: BatchRequest): ApplyOutcome {
  if (request.ops.length === 0) {
    throw new MintditError('EMPTY_BATCH', 'A batch must contain at least one operation.', { ops: 0 });
  }
  if (request.baseRevision !== undefined && request.baseRevision !== project.revision) {
    throw new MintditError(
      'STALE_REVISION',
      `This batch was built on revision ${request.baseRevision}, but the project is at revision ${project.revision}. Read the project again and re-apply.`,
      { baseRevision: request.baseRevision, currentRevision: project.revision },
    );
  }

  const prepared = request.ops.map((invocation, index) => prepare(invocation, index));
  const base = request.base ?? (request.baseRevision === project.revision ? project : undefined);
  const ctx: OpContext = base ? { base } : {};

  let next = structuredClone(project);
  prepared.forEach((step, index) => {
    try {
      next = step.definition.apply(next, step.args, ctx);
    } catch (error) {
      throw annotate(error, request.ops[index]!, index);
    }
  });

  const at = request.at ?? new Date().toISOString();
  const revisionAfter = project.revision + 1;
  const entry: HistoryEntry = {
    seq: revisionAfter,
    at,
    author: request.author,
    revisionBefore: project.revision,
    revisionAfter,
    // Copy so a caller reusing its request cannot rewrite the log after the fact.
    ops: structuredClone(request.ops),
    before: project,
  };
  return { project: { ...next, revision: revisionAfter, updatedAt: at }, entry };
}
