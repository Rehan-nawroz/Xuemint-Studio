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
} from '@xuemint/agent';
import { buildTools } from '@xuemint/mcp';
import type { ProjectStore } from '@xuemint/core';
import { XuemintError, type XuemintErrorCode } from '@xuemint/schema';
import { renderProject } from '@xuemint/render';
import type { PluginHost } from '@xuemint/plugins';
import { generateTools } from './generate-tools.js';
import type { ImageGenerator, SpeechSynthesizer } from '../routes/generate.js';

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

/** The live part of a turn, kept so a reloaded window can pick the story up mid-flight. */
export type ChatRunMessage = { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string };
export type ChatRunTool = {
  kind: 'tool';
  id: string;
  call: Call;
  summary: string;
  risk: 'read' | 'write' | 'destructive';
  status: 'running' | 'done' | 'failed';
  revision: number | null;
  error?: string;
};
export type ChatRunItem = ChatRunMessage | ChatRunTool;

type Active = {
  controller: AbortController;
  messages: Message[];
  revision: number;
  pending?: Pending;
  run: { startedAt: number; items: ChatRunItem[] };
};

export type ChatDeps = {
  root: string;
  settingsPath: string;
  secretsPath: string;
  openStore(dir: string): Promise<ProjectStore>;
  pluginHost?: PluginHost;
  providerFactory: ProviderFactory;
  /** Tests inject a scripted voice; the Studio otherwise calls the configured provider. */
  speak?: SpeechSynthesizer;
  /** Tests inject a scripted picture maker; the Studio otherwise calls the configured provider. */
  imagine?: ImageGenerator;
};

export type ChatState = {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  revision: number;
  pendingApproval?: { id: string; summary: string; call: Call };
  run?: { startedAt: number; items: ChatRunItem[] };
  items?: ChatRunItem[];
};

function sendEvent(res: ServerResponse, event: unknown): void {
  /* A reload closes the response; the turn keeps running for the next window. */
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  } catch {
    // A closed socket only means nobody is watching this copy.
  }
}

const HISTORY_RECORDS = 200;
const MAX_CONTEXT_CHARS = 24_000;
const MAX_TOOL_CHARS = 2_000;
const at = (): string => new Date().toISOString();

/** Rebuild provider-valid turns; a persisted call keeps its assistant and tool pair. */
function historyOf(records: ChatRecord[], requireSignatures: boolean): Message[] {
  const messages: Message[] = [];
  records.forEach((record, index) => {
    if (record.role !== 'tool') {
      messages.push({ role: record.role, content: record.content });
      return;
    }
    /* A transcript written before signatures were kept cannot be replayed to a signing provider. */
    if (requireSignatures && record.extra === undefined) return;
    const id = `log_${index}_${record.callId}`;
    messages.push({
      role: 'assistant',
      content: '',
      toolCalls: [
        {
          id,
          name: record.name,
          arguments: record.arguments,
          ...(record.extra === undefined ? {} : { extra: record.extra }),
        },
      ],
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

/**
 * A retry of a turn that never answered must not pile the same question up in the log: the
 * question is written again only once the one before it has been answered.
 */
function awaitsAnswer(records: ChatRecord[], message: string): boolean {
  for (let at = records.length - 1; at >= 0; at -= 1) {
    const record = records[at];
    if (record === undefined) continue;
    if (record.role === 'assistant') return false;
    if (record.role === 'user') return record.content === message;
  }
  return false;
}

/** A stored result is JSON, but older records were capped and may be truncated. */
function toolResultOf(content: string): { ok: boolean; error?: string; revision?: number } {
  try {
    const value = JSON.parse(content) as Record<string, unknown>;
    const ok = value.ok !== false;
    const error = ok
      ? undefined
      : typeof value.message === 'string'
        ? value.message
        : typeof value.code === 'string'
          ? value.code
          : 'The step failed.';
    return {
      ok,
      ...(error === undefined ? {} : { error }),
      ...(typeof value.revision === 'number' ? { revision: value.revision } : {}),
    };
  } catch {
    return { ok: !content.includes('"ok":false') };
  }
}

function riskOfTool(name: string): ChatRunTool['risk'] {
  if (name === 'project_read' || name === 'canvas_read') return 'read';
  if (name.includes('remove') || name.includes('replace')) return 'destructive';
  return 'write';
}

/** A restored step reads like the live card: the operations it named, or its tool name. */
function summaryOfTool(record: { name: string; arguments: string }): string {
  try {
    const args = JSON.parse(record.arguments) as Record<string, unknown>;
    if (record.name === 'project_apply' && Array.isArray(args.ops)) {
      return args.ops
        .flatMap((entry) => {
          if (typeof entry !== 'object' || entry === null) return [];
          const operation = (entry as { op?: unknown }).op;
          return typeof operation === 'string' ? [operation] : [];
        })
        .join(', ')
        .slice(0, 160);
    }
    if (record.name === 'canvas_apply' && Array.isArray(args.steps)) {
      return args.steps
        .flatMap((entry) => {
          if (typeof entry !== 'object' || entry === null) return [];
          const step = entry as { op?: unknown; kind?: unknown };
          const operation = typeof step.op === 'string' ? step.op : '';
          const kind = typeof step.kind === 'string' ? ` ${step.kind}` : '';
          return operation === '' ? [] : [`${operation}${kind}`];
        })
        .join(', ')
        .slice(0, 160);
    }
  } catch {
    // A truncated argument record still gets the tool name.
  }
  return record.name;
}

/** One active turn per project, streamed as SSE; approvals decide whether a destructive batch runs. */
export class ChatService {
  private readonly active = new Map<string, Active>();
  private readonly starting = new Set<string>();

  constructor(private readonly deps: ChatDeps) {}

  async start(dir: string, message: string, res: ServerResponse, selection: ChatModelSelection = {}): Promise<void> {
    if (this.active.has(dir) || this.starting.has(dir)) {
      throw new XuemintError('TURN_IN_PROGRESS', 'This project already has a turn running.', { dir });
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
    const log = chatLog(join(store.dir, '.xuemint', 'chat.jsonl'));
    const records = await log.load(HISTORY_RECORDS);
    const chosenProvider = selection.providerId ?? settings?.defaultProvider ?? settings?.providers[0]?.id;
    const providerConfig = settings?.providers.find((candidate) => candidate.id === chosenProvider);
    const requireSignatures = providerConfig?.baseUrl.toLowerCase().includes('generativelanguage.googleapis.com') === true;
    const messages = trimMessages(
      [
        { role: 'system', content: systemPrompt({ project, dir, revision: project.revision }) },
        ...historyOf(records, requireSignatures),
        { role: 'user', content: message },
      ],
      { maxChars: MAX_CONTEXT_CHARS },
    ).messages;
    if (!awaitsAnswer(records, message)) await log.append({ at: at(), role: 'user', content: message });
    const controller = new AbortController();
    const active: Active = {
      controller,
      messages,
      revision: project.revision,
      run: { startedAt: Date.now(), items: [] },
    };
    this.active.set(dir, active);
    this.starting.delete(dir);

    const storeFor = async (given: string): Promise<ProjectStore> => {
      const wanted = resolve(this.deps.root, given);
      const actual = resolve(store.dir);
      const same = process.platform === 'win32' ? wanted.toLowerCase() === actual.toLowerCase() : wanted === actual;
      if (!same || !wanted.startsWith(resolve(this.deps.root) + sep)) {
        throw new XuemintError('PROJECT_NOT_FOUND', `The chat can only edit ${dir}.`, { dir });
      }
      return store;
    };

    const tools = await buildTools({
      storeFor,
      render: renderProject,
      author: { kind: 'chat', name: 'studio' },
      cwd: this.deps.root,
      keepOpen: true,
      ...(this.deps.pluginHost === undefined ? {} : { pluginHost: this.deps.pluginHost }),
    });
    tools.push(
      ...generateTools({
        settingsPath: this.deps.settingsPath,
        secretsPath: this.deps.secretsPath,
        storeFor,
        ...(this.deps.speak === undefined ? {} : { speak: this.deps.speak }),
        ...(this.deps.imagine === undefined ? {} : { imagine: this.deps.imagine }),
      }),
    );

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
    res.on('error', () => undefined);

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
        if (event.type === 'text') {
          const last = active.run.items[active.run.items.length - 1];
          if (last !== undefined && last.kind === 'message') last.content += event.delta;
          else active.run.items.push({ kind: 'message', id: `run_${active.run.items.length}`, role: 'assistant', content: event.delta });
        }
        if (event.type === 'tool') {
          active.run.items.push({
            kind: 'tool',
            id: event.call.id,
            call: { id: event.call.id, name: event.call.name, arguments: event.call.arguments },
            summary: event.summary,
            risk: event.risk,
            status: 'running',
            revision: null,
          });
        }
        if (event.type === 'tool-result') {
          const item = active.run.items.find((entry) => entry.kind === 'tool' && entry.id === event.call.id);
          if (item !== undefined && item.kind === 'tool') {
            const result = toolResultOf(event.content);
            item.status = result.ok ? 'done' : 'failed';
            item.revision = event.revision;
            if (result.error !== undefined) item.error = result.error;
          }
        }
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
            ...(event.call.extra === undefined ? {} : { extra: event.call.extra }),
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
        error instanceof XuemintError
          ? { code: error.code as XuemintErrorCode, message: error.message }
          : { code: 'PROVIDER_ERROR' as XuemintErrorCode, message: error instanceof Error ? error.message : 'The provider failed.' };
      sendEvent(res, { type: 'error', ...failure });
    } finally {
      this.active.delete(dir);
      this.starting.delete(dir);
      res.end();
    }
  }

  async state(dir: string): Promise<ChatState> {
    const active = this.active.get(dir);
    if (active === undefined) {
      /* No turn is running: the transcript still belongs to the project. */
      let revision = 0;
      let messages: ChatState['messages'] = [];
      let items: ChatRunItem[] = [];
      try {
        const store = await this.deps.openStore(dir);
        revision = store.read().revision;
        const records = await chatLog(join(store.dir, '.xuemint', 'chat.jsonl')).load(HISTORY_RECORDS);
        records.forEach((record, index) => {
          if (record.role === 'tool') {
            const result = toolResultOf(record.content);
            items.push({
              kind: 'tool',
              id: `hist_${index}`,
              call: { id: record.callId, name: record.name, arguments: record.arguments },
              summary: summaryOfTool(record),
              risk: riskOfTool(record.name),
              status: result.ok ? 'done' : 'failed',
              revision: result.revision ?? null,
              ...(result.error === undefined ? {} : { error: result.error }),
            });
            return;
          }
          if (record.content.trim() === '') return;
          items.push({ kind: 'message', id: `hist_${index}`, role: record.role, content: record.content });
        });
        messages = items.flatMap((item) => (item.kind === 'message' ? [{ role: item.role, content: item.content }] : []));
      } catch {
        return { messages: [], revision: 0 };
      }
      return { messages, revision, items };
    }
    const messages = active.messages
      .filter((message): message is Extract<Message, { role: 'user' | 'assistant' }> => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ role: message.role, content: message.content }))
      .filter((message) => message.content !== '');
    return {
      messages,
      revision: active.revision,
      ...(active.pending === undefined
        ? {}
        : { pendingApproval: { id: active.pending.id, summary: active.pending.summary, call: active.pending.call } }),
      run: { startedAt: active.run.startedAt, items: active.run.items },
    };
  }

  decide(dir: string, id: string, approved: boolean): void {
    const pending = this.active.get(dir)?.pending;
    if (pending === undefined || pending.id !== id) {
      throw new XuemintError('APPROVAL_NOT_FOUND', 'That approval is no longer waiting.', { id });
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
  const settingsPath = join(root, '.xuemint', 'settings.json');
  const secretsPath = join(root, '.xuemint', 'secrets.json');
  return async (id, model) => createProvider(await loadSettings(settingsPath), fileSecrets(secretsPath), id, model);
}