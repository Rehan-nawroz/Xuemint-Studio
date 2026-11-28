import { MintditError } from '@mintdit/schema';
import type { AnyOpDefinition, OpDefinition } from './types.js';

/* One map for the whole process: ops register themselves when their module is imported. */
const operations = new Map<string, AnyOpDefinition>();

/** Register an operation by name. A duplicate name is a programming bug, so it throws a plain Error. */
export function defineOp<A>(definition: OpDefinition<A>): OpDefinition<A> {
  if (operations.has(definition.name)) {
    throw new Error(`Operation ${definition.name} is already registered.`);
  }
  operations.set(definition.name, definition);
  return definition;
}

export function getOp(name: string): AnyOpDefinition {
  const definition = operations.get(name);
  if (!definition) {
    throw new MintditError('UNKNOWN_OP', `Unknown operation "${name}". Known operations: ${opNames().join(', ')}.`, {
      op: name,
      known: opNames(),
    });
  }
  return definition;
}

export function opNames(): string[] {
  return [...operations.keys()].sort();
}

/** Read-only view for the CLI, the MCP server, and the docs. */
export const registry: ReadonlyMap<string, AnyOpDefinition> = operations;
