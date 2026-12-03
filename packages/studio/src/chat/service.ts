import { join, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import {
  chatLog,
  createProvider,
  fileSecrets,
  loadSettings,
  runTurn,
  systemPrompt,
  trimMessages,
  type ChatRecord,
  type Message,
  type ModelProvider,
  type TurnOptions,
} from '@mintdit/agent';
import { buildTools } from '@mintdit/mcp';
import type { ProjectStore } from '@mintdit/core';
import { MintditError, type MintditErrorCode } from '@mintdit/schema';
import { renderProject } from '@mintdit/render';
import type { PluginHost } from '@mintdit/plugins';

export type ProviderFactory = (id?: string, model?: string) => Promise<ModelProvider>;

/** The model the person picked for this turn; both parts are optional. */
export type ChatModelSelection = { providerId?: string; model?: string };

type Call = { id: string; name: string; arguments: string };

type Pending = {
  id: string;
  call: Call;
  summary: string;
  decision?: boolean;
  resolve?: (approved: boolean) => void;
};

type Active = { controller: AbortController; messages: Message[]; revision: number; pending?: Pending };

export type ChatDeps = {
  root: string;
  settingsPath: string;
  secretsPath: string;
  openStore(dir: string): Promise<ProjectStore>;
  pluginHost?: PluginHost;
  providerFactory: ProviderFactory;
};

export type ChatState = {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  pendingApproval?: { id: string; summary: string; call: Call };
};

function sendEvent(res: ServerResponse, event: unknown): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

const HISTORY_RECORDS = 200;
const MAX_CONTEXT_CHARS = 24_000;
const MAX_TOOL_CHARS = 2_000;
const at = (): string => new Date().toISOString();

/** Rebuild provider-valid turns; a persisted call keeps its assistant and tool pair. */
function historyOf(records: ChatRecord[]): Message[] {
  const messages: Message[] = [];
  records.forEach((record, index) => {
    if (record.role !== 'tool') {
      messages.push({ role: record.role, content: record.content });
      return;
    }
    const id = `log_${index}_${record.callId}`;
    messages.push({
      role: 'assistant',
      content: '',
      toolCalls: [{ id, name: record.name, arguments: record.arguments }],
    });
    messages.push({ role: 'tool', toolCallId: id, name: record.name, content: record.content });
  });
  return messages;
}

function successRevision(content: string): number | undefined {
  try {
    const value: unknown = JSON.parse(content);
    if (typeof value !== 'object' || value === null) return undefined;
    const record = value as { ok?: unknown; revision?: unknown };
    return record.ok === true && typeof record.revision === 'number' ? record.revision : undefined;
  } catch {
    return undefined;
  }
}

/** One active turn per project, streamed as SSE; approvals decide whether a destructive batch runs. */
export class ChatService {
  private readonly active = new Map<string, Active>();
  private readonly starting = new Set<string>();

  constructor(private readonly deps: ChatDeps) {}

  async start(dir: string, message: string, res: ServerResponse, selection: ChatModelSelection = {}): Promise<void> {
    if (this.active.has(dir) || this.starting.has(dir)) {
      throw new MintditError('TURN_IN_PROGRESS', 'This project already has a turn running.', { dir });
    }
    this.starting.add(dir);
    let store: ProjectStore;
    let settings: Awaited<ReturnType<typeof loadSettings>> | undefined;
    let provider: ModelProvider;
    try {
      store = await this.deps.openStore(dir);
      settings = await loadSettings(this.deps.settingsPath).catch(() => undefined);
      provider = await this.deps.providerFactory(selection.providerId, selection.model);
    } catch (error) {
      this.starting.delete(dir);
      throw error;
    }
    const project = store.read();
    const log = chatLog(join(store.dir, '.mintdit', 'chat.jsonl'));
    const records = await log.load(HISTORY_RECORDS);
    const messages = trimMessages(
      [
        { role: 'system', content: systemPrompt({ project, dir, revision: project.revision }) },
        ...historyOf(records),
        { role: 'user', content: message },
      ],
      { maxChars: MAX_CONTEXT_CHARS },
    ).messages;
    await log.append({ at: at(), role: 'user', content: message });
    const controller = new AbortController();
    const active: Active = { controller, messages, revision: project.revision };
    this.active.set(dir, active);
    this.starting.delete(dir);

    const tools = await buildTools({
      storeFor: async (given) => {
        const wanted = resolve(this.deps.root, given);
        const actual = resolve(store.dir);
        const same = process.platform === 'win32' ? wanted.toLowerCase() === actual.toLowerCase() : wanted === actual;
        if (!same || !wanted.startsWith(resolve(this.deps.root) + sep)) {
          throw new MintditError('PROJECT_NOT_FOUND', `The chat can only edit ${dir}.`, { dir });
        }
        return store;
      },
      render: renderProject,
      author: { kind: 'chat', name: 'studio' },
      cwd: this.deps.root,
      keepOpen: true,
      ...(this.deps.pluginHost === undefined ? {} : { pluginHost: this.deps.pluginHost }),
    });

    const approve = (request: { id: string; call: Call; summary: string }): Promise<boolean> => {
      const pending = active.pending ?? { ...request };
      active.pending = pending;
      return new Promise<boolean>((resolveApproval) => {
        pending.resolve = (approved) => {
          active.pending = undefined;
          resolveApproval(approved);
        };
        if (pending.decision !== undefined) pending.resolve(pending.decision);
      });
    };

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });
    res.flushHeaders();

    const options: TurnOptions = {
      provider,
      tools,
      messages,
      revision: project.revision,
      approve,
      signal: controller.signal,
      ...(settings === undefined ? {} : { approveDestructive: settings.approveDestructive }),
    };

    const historyStart = messages.length;
    const record = async (entry: ChatRecord): Promise<void> => {
      await log.append(entry).catch(() => undefined);
    };
    try {
      for await (const event of runTurn(options)) {
        if (event.type === 'approval') active.pending = { id: event.id, call: event.call, summary: event.summary };
        if (event.type === 'tool-result') {
          const revision = successRevision(event.content);
          if (revision !== undefined) active.revision = revision;
          await record({
            at: at(),
            role: 'tool',
            callId: event.call.id,
            name: event.call.name,
            arguments: event.call.arguments.slice(0, MAX_TOOL_CHARS),
            content: event.content.slice(0, MAX_TOOL_CHARS),
          });
        }
        if (event.type === 'done') {
          active.messages = event.messages;
          active.revision = event.revision;
          for (const final of event.messages.slice(historyStart)) {
            if (final.role === 'assistant' && final.content.trim() !== '') {
              await record({ at: at(), role: 'assistant', content: final.content });
            } else if (final.role === 'user' && final.content !== message) {
              await record({ at: at(), role: 'user', content: final.content });
            }
          }
        }
        sendEvent(res, event);
      }
    } catch (error) {
      const failure =
        error instanceof MintditError
          ? { code: error.code as MintditErrorCode, message: error.message }
          : { code: 'PROVIDER_ERROR' as MintditErrorCode, message: error instanceof Error ? error.message : 'The provider failed.' };
      sendEvent(res, { type: 'error', ...failure });
    } finally {
      this.active.delete(dir);
      this.starting.delete(dir);
      res.end();
    }
  }

  state(dir: string): ChatState {
    const active = this.active.get(dir);
    if (active === undefined) return { messages: [] };
    const messages = active.messages
      .filter((message): message is Extract<Message, { role: 'user' | 'assistant' }> => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ role: message.role, content: message.content }))
      .filter((message) => message.content !== '');
    return active.pending === undefined
      ? { messages }
      : { messages, pendingApproval: { id: active.pending.id, summary: active.pending.summary, call: active.pending.call } };
  }

  decide(dir: string, id: string, approved: boolean): void {
    const pending = this.active.get(dir)?.pending;
    if (pending === undefined || pending.id !== id) {
      throw new MintditError('APPROVAL_NOT_FOUND', 'That approval is no longer waiting.', { id });
    }
    pending.decision = approved;
    pending.resolve?.(approved);
  }

  cancel(dir: string): void {
    const active = this.active.get(dir);
    if (active === undefined) return;
    if (active.pending !== undefined) {
      active.pending.decision = false;
      active.pending.resolve?.(false);
    }
    active.controller.abort();
  }

  close(): void {
    for (const active of this.active.values()) {
      active.pending && (active.pending.decision = false);
      active.pending?.resolve?.(false);
      active.controller.abort();
    }
  }
}

export function studioProviderFactory(root: string): ProviderFactory {
  const settingsPath = join(root, '.mintdit', 'settings.json');
  const secretsPath = join(root, '.mintdit', 'secrets.json');
  return async (id, model) => createProvider(await loadSettings(settingsPath), fileSecrets(secretsPath), id, model);
}