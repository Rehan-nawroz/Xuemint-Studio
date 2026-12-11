export type ToolCall = {
  id: string;
  name: string;
  arguments: string;
  /**
   * Provider metadata that must be replayed with the call, verbatim. A signing gateway puts its
   * signature here; a follow-up request without it is refused.
   */
  extra?: Record<string, unknown>;
};

/** A picture that rides with a user turn; `data` is base64 without a data-URL prefix. */
export type ChatImage = { mime: string; data: string };

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; images?: ChatImage[] }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

/** A provider-neutral function schema; adapters translate it to their wire format. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type ProviderEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool-call'; call: ToolCall }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'done'; reason: 'stop' | 'tool-calls' | 'length' };

export interface ModelProvider {
  readonly id: string;
  complete(request: { messages: Message[]; tools: ToolSpec[]; signal?: AbortSignal }): AsyncIterable<ProviderEvent>;
}
