import { mkdir, open, readdir, rename, stat } from 'node:fs/promises';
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
  type ChatImage,
  type Message,
  type ModelProvider,
  type TurnOptions,
} from '@xuemint/agent';
import { buildTools } from '@xuemint/mcp';
import type { ProjectStore } from '@xuemint/core';
import { XuemintError, isSkillId, type SkillId, type XuemintErrorCode } from '@xuemint/schema';
import { renderProject } from '@xuemint/render';
import type { PluginHost } from '@xuemint/plugins';
import { craftTools } from './craft-tools.js';
import { generateTools } from './generate-tools.js';
import { researchTools } from './research-tools.js';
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
export type ChatRunMessage = { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string; images?: ChatImage[] };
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
  /** The conversation this turn is writing into. */
  chat: string;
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
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImage[] }>;
  revision: number;
  pendingApproval?: { id: string; summary: string; call: Call };
  run?: { startedAt: number; items: ChatRunItem[] };
  items?: ChatRunItem[];
  /** Which conversation these items belong to, so the panel can label it. */
  chat?: { id: string; title: string };
};

/** One saved conversation: the project keeps a list of them beside each other. */
export type ChatSummary = { id: string; title: string; at: string };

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
const at = (): string => new Date().toISOString();

/** Rebuild provider-valid turns; a persisted call keeps its assistant and tool pair. */
function historyOf(records: ChatRecord[], requireSignatures: boolean): Message[] {
  const messages: Message[] = [];
  records.forEach((record, index) => {
    if (record.role !== 'tool') {
      messages.push({
        role: record.role,
        content: record.content,
        ...(record.role === 'user' && record.images !== undefined ? { images: record.images } : {}),
      });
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

const READ_TOOLS = new Set(['project_read', 'asset_list', 'audio_beats', 'canvas_read', 'web_read', 'directory_inspect', 'motion_list']);

function riskOfTool(name: string): ChatRunTool['risk'] {
  if (READ_TOOLS.has(name)) return 'read';
  if (name.includes('remove') || name.includes('replace') || name === 'timeline_clear') return 'destructive';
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

const CHAT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TITLE_CHARS = 60;
const HEAD_BYTES = 16_384;

/** Conversations live beside each other, one file each, inside the project they belong to. */
const chatsOf = (storeDir: string): string => join(storeDir, '.xuemint', 'chats');

const newChatId = (): string => `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * The folder itself is the migration: a project written by an older build has a single
 * `chat.jsonl`, which becomes its first conversation instead of being lost.
 */
async function ensureChats(storeDir: string): Promise<string> {
  const dir = chatsOf(storeDir);
  let existed = true;
  try {
    await stat(dir);
  } catch {
    existed = false;
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (existed) return dir;
  const legacy = join(storeDir, '.xuemint', 'chat.jsonl');
  try {
    const info = await stat(legacy);
    if (info.size > 0) await rename(legacy, join(dir, `${newChatId()}.jsonl`));
  } catch {
    // No older transcript, or it could not be moved: the project simply starts empty.
  }
  return dir;
}

/** Only the opening of a file is needed to name a conversation, so a list stays cheap. */
async function headOf(path: string): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    /* A transcript saved by an external editor may open with a byte-order mark. */
    return buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '');
  } finally {
    await handle.close();
  }
}

function recordsIn(head: string): ChatRecord[] {
  const records: ChatRecord[] = [];
  for (const line of head.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const value = JSON.parse(line) as ChatRecord;
      if (typeof value === 'object' && value !== null && typeof value.content === 'string') records.push(value);
    } catch {
      /* A line torn by the head cutoff ends the readable part. */
      break;
    }
  }
  return records;
}

/** A conversation is named by the question that opened it. */
function shortTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return 'New AI chat';
  return clean.length <= TITLE_CHARS ? clean : `${clean.slice(0, TITLE_CHARS - 1).trimEnd()}…`;
}

function titleOf(records: ChatRecord[]): string {
  const ask = records.find((record) => record.role === 'user' && (record.content.trim() !== '' || record.images !== undefined));
  if (ask === undefined) return 'New AI chat';
  /* A picture sent without words still deserves a name in the history list. */
  return ask.content.trim() === '' ? 'A shared picture' : shortTitle(ask.content);
}

async function listChats(storeDir: string): Promise<ChatSummary[]> {
  const dir = await ensureChats(storeDir);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.jsonl'));
  const found = await Promise.all(
    names.map(async (name) => {
      const id = name.slice(0, -'.jsonl'.length);
      if (!CHAT_ID.test(id)) return null;
      const path = join(dir, name);
      const info = await stat(path).catch(() => null);
      if (info === null) return null;
      const records = recordsIn(await headOf(path).catch(() => ''));
      return { id, title: titleOf(records), at: info.mtime.toISOString(), order: info.mtimeMs };
    }),
  );
  return found
    .filter((chat): chat is ChatSummary & { order: number } => chat !== null)
    .sort((left, right) => right.order - left.order)
    .slice(0, 40)
    .map(({ id, title, at }) => ({ id, title, at }));
}

function chatPath(storeDir: string, id: string): string {
  if (!CHAT_ID.test(id)) throw new XuemintError('INVALID_ARGS', 'That is not a conversation id.', { id });
  return join(chatsOf(storeDir), `${id}.jsonl`);
}

/** One active turn per project, streamed as SSE; approvals decide whether a destructive batch runs. */export class ChatService {
  private readonly active = new Map<string, Active>();
  private readonly starting = new Set<string>();

  constructor(private readonly deps: ChatDeps) {}

  /** The conversation a turn belongs to: the one asked for, a new one, or the latest saved. */
  private async chatFor(storeDir: string, chat: string | null | undefined): Promise<string> {
    if (chat === null) return newChatId();
    if (typeof chat === 'string') {
      if (!CHAT_ID.test(chat)) throw new XuemintError('INVALID_ARGS', 'That is not a conversation id.', { chat });
      return chat;
    }
    const [latest] = await listChats(storeDir);
    return latest?.id ?? newChatId();
  }

  /** Every saved conversation of this project, newest first. */
  async list(dir: string): Promise<ChatSummary[]> {
    const store = await this.deps.openStore(dir);
    return listChats(store.dir);
  }

  async start(
    dir: string,
    message: string,
    res: ServerResponse,
    selection: ChatModelSelection = {},
    chat: string | null | undefined = undefined,
    images: ChatImage[] = [],
    skill: SkillId | null = null,
  ): Promise<void> {
    /* The route checks this too; the service is the last gate before a playbook reaches the prompt. */
    if (skill !== null && !isSkillId(skill)) {
      throw new XuemintError('INVALID_ARGS', 'That is not a skill this studio knows.', { skill });
    }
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
    const chatId = await this.chatFor(store.dir, chat);
    const log = chatLog(chatPath(store.dir, chatId));
    const records = await log.load(HISTORY_RECORDS);
    const chosenProvider = selection.providerId ?? settings?.defaultProvider ?? settings?.providers[0]?.id;
    const providerConfig = settings?.providers.find((candidate) => candidate.id === chosenProvider);
    const requireSignatures = providerConfig?.baseUrl.toLowerCase().includes('generativelanguage.googleapis.com') === true;
    /* A retry of a turn that stopped mid-way continues after the steps already taken: the
       question is already the last user record, and repeating it here would push those steps
       behind the context boundary, where they get shed as old history. */
    const retrying = awaitsAnswer(records, message);
    const messages = trimMessages(
      [
        { role: 'system', content: systemPrompt({ project, dir, revision: project.revision, skill }) },
        ...historyOf(records, requireSignatures),
        ...(retrying ? [] : [{ role: 'user' as const, content: message, ...(images.length === 0 ? {} : { images }) }]),
      ],
      { maxChars: MAX_CONTEXT_CHARS },
    ).messages;
    if (!retrying) {
      await log.append({ at: at(), role: 'user', content: message, ...(images.length === 0 ? {} : { images }) });
    }
    const controller = new AbortController();
    const active: Active = {
      chat: chatId,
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
      /* The chat edits one project; creating another is a person's job in the Studio. */
      projectCreate: false,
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
      ...researchTools({ storeFor, root: this.deps.root }),
      ...craftTools({ storeFor }),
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
      /* Which conversation this stream writes into, so a new chat learns its id. */
      'x-chat-id': chatId,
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
            arguments: event.call.arguments,
            content: event.content,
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

  async state(dir: string, chat?: string | null): Promise<ChatState> {
    const active = this.active.get(dir);
    /* A running turn answers for its own conversation only. */
    if (active !== undefined && (chat === undefined || chat === active.chat)) {
      const messages = active.messages
        .filter((message): message is Extract<Message, { role: 'user' | 'assistant' }> => message.role === 'user' || message.role === 'assistant')
        .map((message) => ({
          role: message.role,
          content: message.content,
          ...(message.role === 'user' && message.images !== undefined ? { images: message.images } : {}),
        }))
        .filter((message) => message.content !== '' || message.images !== undefined);
      const first = messages.find((message) => message.role === 'user');
      return {
        messages,
        revision: active.revision,
        chat: {
          id: active.chat,
          title:
            first === undefined
              ? 'New AI chat'
              : first.content.trim() === ''
                ? 'A shared picture'
                : shortTitle(first.content),
        },
        ...(active.pending === undefined
          ? {}
          : { pendingApproval: { id: active.pending.id, summary: active.pending.summary, call: active.pending.call } }),
        run: { startedAt: active.run.startedAt, items: active.run.items },
      };
    }
    /* No turn is running: the saved transcript still belongs to the project. */
    let revision = 0;
    let messages: ChatState['messages'] = [];
    let items: ChatRunItem[] = [];
    try {
      const store = await this.deps.openStore(dir);
      revision = store.read().revision;
      const chats = await listChats(store.dir);
      const chosen = typeof chat === 'string' ? chat : chats[0]?.id;
      if (chosen === undefined) return { messages: [], revision, items };
      const records = await chatLog(chatPath(store.dir, chosen)).load(HISTORY_RECORDS);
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
        if (record.content.trim() === '' && record.images === undefined) return;
        items.push({
          kind: 'message',
          id: `hist_${index}`,
          role: record.role,
          content: record.content,
          ...(record.role === 'user' && record.images !== undefined ? { images: record.images } : {}),
        });
      });
      messages = items.flatMap((item) =>
        item.kind === 'message'
          ? [{ role: item.role, content: item.content, ...(item.images === undefined ? {} : { images: item.images }) }]
          : [],
      );
      const title = chats.find((entry) => entry.id === chosen)?.title ?? 'New AI chat';
      return { messages, revision, items, chat: { id: chosen, title } };
    } catch {
      return { messages: [], revision: 0 };
    }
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