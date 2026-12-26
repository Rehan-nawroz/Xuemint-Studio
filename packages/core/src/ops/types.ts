import type { Project } from '@xuemint/schema';
import type { z } from 'zod';

/** Who asked for a change: the person at the timeline, an agent, or the in-app chat. */
export type Author = { kind: 'user' | 'agent' | 'chat'; name: string };

/** One call in a batch: the operation name and its unvalidated arguments. */
export type OpInvocation = { op: string; args: unknown };

/** `base` is the document the caller built the batch on; only `project.replace` reads it. */
export type OpContext = { base?: Project };

export type OpDefinition<A = unknown> = {
  name: string;
  description: string;
  schema: z.ZodType<A, any, any>;
  readOnly: boolean;
  destructive: boolean;
  /** false keeps the op out of the MCP tool list; it stays reachable through project_apply and the CLI. */
  expose?: boolean;
  apply(project: Project, args: A, ctx: OpContext): Project;
};

export type AnyOpDefinition = OpDefinition<any>;
