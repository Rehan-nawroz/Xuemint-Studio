import type { ToolDefinition } from '@xuemint/mcp';
import { describeSchemaIssues } from '@xuemint/core';
import { providerTools, riskOfCall, summarizeCall, type Risk } from './tools.js';
import type { Message, ModelProvider, ToolCall } from './types.js';

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; call: ToolCall; risk: Risk; summary: string }
  | { type: 'tool-result'; call: ToolCall; content: string; revision: number | null }
  | { type: 'approval'; id: string; call: ToolCall; summary: string }
  | { type: 'done'; reason: 'stop' | 'limit' | 'cancelled'; messages: Message[]; revision: number };

export type TurnOptions = {
  provider: ModelProvider;
  tools: ToolDefinition[];
  messages: Message[];
  revision: number;
  approve(request: { id: string; call: ToolCall; summary: string }): Promise<boolean>;
  signal?: AbortSignal;
  maxSteps?: number;
  /** When true, destructive batches run without a card; project.replace still asks. */
  approveDestructive?: boolean;
};

const MAX_STEPS = 30;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseObject(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The transcript a model reads back. A write reports its new timeline, not the whole document:
 * `project_read` alone returns the full project (plus the timeline string), so a long turn
 * cannot blow the context on repeated copies of the same film.
 */
function resultContent(result: unknown, tool?: string): string {
  if (tool !== 'project_read' && isRecord(result) && isRecord(result.data) && typeof result.data.timeline === 'string') {
    const { project: _document, ...rest } = result.data;
    return JSON.stringify({ ...result, data: rest });
  }
  return JSON.stringify(result);
}

/**
 * One turn: stream text, execute the requested tools, pause for destructive approvals, and keep
 * the revision moving forward only through the operation layer.
 */
export async function* runTurn(options: TurnOptions): AsyncGenerator<AgentEvent> {
  const specs = providerTools(options.tools);
  const messages = [...options.messages];
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  let revision = options.revision;
  let approvalCount = 0;
  let steps = 0;
  const cancelled = (): AgentEvent => ({ type: 'done', reason: 'cancelled', messages, revision });
  const isCancelled = (): boolean => options.signal?.aborted === true;

  while (steps < maxSteps) {
    if (isCancelled()) {
      yield cancelled();
      return;
    }
    steps += 1;
    let text = '';
    const calls: ToolCall[] = [];
    try {
      for await (const event of options.provider.complete({
        messages,
        tools: specs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })) {
        if (isCancelled()) {
          yield cancelled();
          return;
        }
        if (event.type === 'text') {
          text += event.delta;
          yield { type: 'text', delta: event.delta };
        } else if (event.type === 'tool-call') {
          calls.push(event.call);
        }
      }
    } catch (error) {
      if (isCancelled()) {
        yield cancelled();
        return;
      }
      throw error;
    }

    messages.push({
      role: 'assistant',
      content: text,
      ...(calls.length === 0 ? {} : { toolCalls: calls }),
    });

    if (calls.length === 0) {
      yield { type: 'done', reason: 'stop', messages, revision };
      return;
    }

    for (const original of calls) {
      if (isCancelled()) {
        yield cancelled();
        return;
      }
      const definition = options.tools.find((tool) => tool.name === original.name);
      const parsed = parseObject(original.arguments);
      const args = parsed === undefined ? undefined : { ...parsed };
      if (definition !== undefined && definition.name === 'project_apply' && args !== undefined && args.baseRevision === undefined) {
        args.baseRevision = revision;
      }
      const call: ToolCall = {
        id: original.id,
        name: original.name,
        arguments: args === undefined ? original.arguments : JSON.stringify(args),
        ...(original.extra === undefined ? {} : { extra: original.extra }),
      };
      const risk = definition === undefined ? 'destructive' : riskOfCall(definition, args);
      const summary = definition === undefined ? `Unknown tool ${original.name}` : summarizeCall(definition, args);
      yield { type: 'tool', call, risk, summary };

      let content: string;
      let nextRevision: number | null = null;
      let executed = false;

      if (definition === undefined) {
        content = resultContent({ ok: false, code: 'UNKNOWN_TOOL', message: `No tool is named ${original.name}.` });
      } else if (args === undefined) {
        content = resultContent({ ok: false, code: 'INVALID_ARGS', message: 'Tool arguments must be a JSON object.' });
      } else {
        const needsApproval = risk === 'destructive' && (definition.name === 'project_replace' || options.approveDestructive !== true);
        let approved = true;
        if (needsApproval) {
          approvalCount += 1;
          const id = `apr_${approvalCount}`;
          yield { type: 'approval', id, call, summary };
          approved = await options.approve({ id, call, summary });
          if (isCancelled()) {
            yield cancelled();
            return;
          }
        }
        if (!approved) {
          content = resultContent({ ok: false, code: 'REFUSED', message: 'The person declined this change.' });
        } else {
          /* A tool may tidy its own arguments first: a batch that repeats `project` inside its
             operations is still the batch that was meant. */
          const tidied = definition.normalizeArgs === undefined ? args : definition.normalizeArgs(args);
          const checked = definition.inputSchema.safeParse(tidied);
          if (!checked.success) {
            content = resultContent({
              ok: false,
              code: 'INVALID_ARGS',
              message: describeSchemaIssues(checked.error.issues, definition.inputSchema),
            });
          } else {
            const result = await definition.run(checked.data as Record<string, unknown>);
            executed = true;
            if (result.ok) {
              nextRevision = result.revision;
              revision = result.revision;
              content = resultContent(result, definition.name);
            } else {
              const message =
                result.code === 'STALE_REVISION'
                  ? `${result.message} Read the project again, then redo your change.`
                  : result.message;
              content = resultContent({ ...result, message });
            }
          }
        }
      }

      yield { type: 'tool-result', call, content, revision: executed ? nextRevision : null };
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content });
    }
  }

  yield { type: 'done', reason: 'limit', messages, revision };
}
