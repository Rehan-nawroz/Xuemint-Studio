import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { MintditError } from '@mintdit/schema';
import { loadSettings, type AcpAgentConfig } from '@mintdit/agent';
import { sendJson } from '../body.js';
import type { Router } from '../router.js';
import { CONTENT_SECURITY_POLICY } from '../security.js';
import { AcpHost, type AcpPermissionAnswer, type AcpPermissionRequest, type AcpUpdate } from '@mintdit/agent';

export type AcpRouteOptions = {
  root: string;
  settingsPath: string;
  token: string;
  /** The Studio's public origin, resolved after it has bound its port. */
  mcpUrl: () => string;
  /** Opens the project and returns its directory, so the agent starts in the film. */
  projectDir: (dir: string) => Promise<string>;
};

type Resolver = {
  turn: Turn;
  resolve(answer: AcpPermissionAnswer): void;
};

const HEARTBEAT_MS = 15000;

class Turn {
  readonly key: string;
  private readonly res: ServerResponse;
  private readonly host: AcpHost;
  private readonly resolvers: Map<string, Resolver>;
  private readonly onDisconnect: () => void;
  private readonly heartbeat: NodeJS.Timeout;
  private ended = false;
  private disconnected = false;

  constructor(key: string, res: ServerResponse, host: AcpHost, resolvers: Map<string, Resolver>, onDisconnect: () => void) {
    this.key = key;
    this.res = res;
    this.host = host;
    this.resolvers = resolvers;
    this.onDisconnect = onDisconnect;
    this.heartbeat = setInterval(() => this.write(': keep-alive\n\n'), HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  get isClosed(): boolean {
    return this.ended || this.disconnected;
  }

  send(event: Record<string, unknown>): void {
    if (this.isClosed) return;
    this.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  ask(request: AcpPermissionRequest): Promise<AcpPermissionAnswer> {
    if (this.isClosed) return Promise.resolve(null);
    const id = randomUUID();
    const promise = new Promise<AcpPermissionAnswer>((resolve) => {
      this.resolvers.set(id, { turn: this, resolve });
    });
    this.send({
      type: 'permission',
      id,
      sessionId: request.sessionId,
      toolCall: request.toolCall,
      options: request.options,
    });
    return promise;
  }

  answer(id: string, optionId: string): boolean {
    const resolver = this.resolvers.get(id);
    if (resolver === undefined || resolver.turn !== this || this.isClosed) return false;
    this.resolvers.delete(id);
    resolver.resolve({ optionId });
    return true;
  }

  finish(stopReason?: string): void {
    if (this.ended) return;
    this.send({ type: 'done', ...(stopReason === undefined ? {} : { stopReason }) });
    this.ended = true;
    clearInterval(this.heartbeat);
    this.cancelPermissions();
    if (!this.res.writableEnded) this.res.end();
  }

  fail(error: unknown): void {
    if (this.ended) return;
    const detail = error instanceof MintditError
      ? { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) }
      : { code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
    this.send({ type: 'error', error: detail });
    this.finish();
  }

  disconnect(): void {
    if (this.disconnected || this.ended) return;
    this.disconnected = true;
    clearInterval(this.heartbeat);
    this.cancelPermissions();
    this.onDisconnect();
  }

  private cancelPermissions(): void {
    for (const [id, resolver] of this.resolvers) {
      if (resolver.turn !== this) continue;
      this.resolvers.delete(id);
      resolver.resolve(null);
    }
  }

  private write(chunk: string): void {
    if (this.res.writableEnded || this.res.destroyed) return;
    this.res.write(chunk);
  }
}

function sse(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'content-security-policy': CONTENT_SECURITY_POLICY,
  });
}

function inputText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '' || text.length > 20000) {
    throw new MintditError('INVALID_ARGS', 'A prompt needs text between 1 and 20,000 characters.', {});
  }
  return text;
}

function agentConfig(agents: AcpAgentConfig[], name: string): AcpAgentConfig {
  const found = agents.find((agent) => agent.name === name);
  if (found === undefined) {
    throw new MintditError('INVALID_ARGS', `No ACP agent is configured with the name "${name}".`, { agent: name });
  }
  return found;
}

/** The ACP surface: configured agents, one SSE prompt turn and permission answers. */
export class AcpRoutes {
  private readonly options: AcpRouteOptions;
  private readonly hosts = new Map<string, AcpHost>();
  private readonly turns = new Map<string, Turn>();
  private readonly resolvers = new Map<string, Resolver>();
  private closing = false;

  constructor(options: AcpRouteOptions) {
    this.options = options;
  }

  add(router: Router): void {
    router.add('GET', '/api/acp/agents', async ({ res }) => {
      const settings = await loadSettings(this.options.settingsPath);
      sendJson(res, 200, {
        agents: settings.acp.map((agent) => ({ name: agent.name, command: agent.command, args: [...agent.args] })),
      });
    });

    router.add('POST', '/api/projects/:dir/acp/:agent/prompt', async ({ req, res, params, body }) => {
      const config = agentConfig((await loadSettings(this.options.settingsPath)).acp, params.agent!);
      const dir = await this.options.projectDir(params.dir!);
      const key = `${dir}\u0000${config.name}`;
      if (this.turns.has(key)) {
        throw new MintditError('TURN_IN_PROGRESS', 'That agent is already answering in this project.', { agent: config.name });
      }
      const text = inputText(((await body()) as { text?: unknown } | undefined)?.text);
      const host = await this.hostFor(key, dir, config);
      sse(res);
      const turn = new Turn(key, res, host, this.resolvers, () => {
        this.turns.delete(key);
        host.cancel();
      });
      this.turns.set(key, turn);
      res.on('close', () => {
        if (turn.isClosed) return;
        turn.disconnect();
        this.turns.delete(key);
      });
      void (async () => {
        try {
          const result = await host.prompt(text);
          turn.finish(result.stopReason);
        } catch (error) {
          turn.fail(error);
        } finally {
          if (this.turns.get(key) === turn) this.turns.delete(key);
        }
      })();
    });

    router.add('POST', '/api/acp/permissions/:id', async ({ res, params, body }) => {
      const input = (await body()) as { optionId?: unknown } | undefined;
      if (typeof input?.optionId !== 'string' || input.optionId === '') {
        throw new MintditError('INVALID_ARGS', 'A permission answer needs an optionId string.', {});
      }
      const resolver = this.resolvers.get(params.id!);
      if (resolver === undefined) {
        throw new MintditError('APPROVAL_NOT_FOUND', 'No permission request is waiting for that id.', { id: params.id });
      }
      if (!resolver.turn.answer(params.id!, input.optionId)) {
        throw new MintditError('APPROVAL_NOT_FOUND', 'That permission request has already been answered.', { id: params.id });
      }
      this.resolvers.delete(params.id!);
      sendJson(res, 200, { ok: true });
    });
  }

  async close(): Promise<void> {
    this.closing = true;
    for (const [id, resolver] of this.resolvers) {
      this.resolvers.delete(id);
      resolver.resolve(null);
    }
    for (const turn of this.turns.values()) turn.disconnect();
    this.turns.clear();
    await Promise.all([...this.hosts.values()].map((host) => host.close().catch(() => undefined)));
    this.hosts.clear();
  }

  private async hostFor(key: string, cwd: string, config: AcpAgentConfig): Promise<AcpHost> {
    const existing = this.hosts.get(key);
    if (existing !== undefined && existing.alive) return existing;
    if (existing !== undefined) await existing.close().catch(() => undefined);
    if (this.closing) throw new MintditError('IO_FAILED', 'The Studio is closing.', {});
    const host = await AcpHost.start(
      { command: config.command, args: config.args, cwd, mcpUrl: this.options.mcpUrl(), token: this.options.token },
      {
        onUpdate: (update: AcpUpdate) => {
          this.turns.get(key)?.send({ type: 'update', sessionId: update.sessionId, update: update.update });
        },
        onPermission: (request: AcpPermissionRequest) => {
          const turn = this.turns.get(key);
          return turn === undefined ? Promise.resolve(null) : turn.ask(request);
        },
      },
    );
    this.hosts.set(key, host);
    return host;
  }
}

export function addAcpRoutes(router: Router, options: AcpRouteOptions): AcpRoutes {
  const routes = new AcpRoutes(options);
  routes.add(router);
  return routes;
}

