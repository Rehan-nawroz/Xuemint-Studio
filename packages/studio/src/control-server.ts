import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { join, relative, resolve, sep } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import {
  describeControlCommand,
  listControlCommands,
  runControlCommand,
  type ProjectStore,
} from '@xuemint/core';
import { PageSession, exportStill, filmLength, runScript, type PageClickOptions, type PageModifiers } from '@xuemint/render';
import { listProjects, projectDirPath } from './routes/projects.js';

/**
 * The local TCP control channel (task 55 rank 7, adopted from EffectCraft's control protocol):
 * 127.0.0.1 only, one JSON object per line in each direction, a per-launch 256-bit token that
 * every connection proves before anything runs, and one stable command catalog shared with the
 * CLI, MCP and Studio HTTP routes.
 */

export type ControlServerOptions = {
  root: string;
  /** Port on 127.0.0.1; 0 picks an ephemeral port (tests). */
  port: number;
  /** Explicit 64-hex token (overrides XUEMINT_CONTROL_TOKEN and the random launch token). */
  token?: string;
  /** Token folder; defaults to XUEMINT_CONTROL_DIR, then <root>/.xuemint/control. */
  tokenDir?: string;
  /** Studio UI URL (with token) used by the ui.* methods; the page opens on first use. */
  uiUrl?: string;
  chrome?: string;
  version?: string;
  pageTimeoutMs?: number;
  /** Relative output paths from ui.screenshot resolve here; defaults to root. */
  cwd?: string;
  openStore: (dir: string) => Promise<ProjectStore>;
  onQuit?: () => void;
};

export type ControlServerHandle = {
  port: number;
  token: string;
  tokenFile: string;
  close(): Promise<void>;
};

const MAX_LINE_BYTES = 4 * 1024 * 1024;
const MAX_CONNECTIONS = 16;
const AUTH_TIMEOUT_MS = 10_000;
const TOKEN_RE = /^[0-9a-f]{64}$/i;

/** Parse `--control PORT` / `--control=PORT`, falling back to XUEMINT_CONTROL_PORT. */
export function controlPortFromArgv(argv: string[], env: Record<string, string | undefined> = process.env): number | undefined {
  let raw: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--control') {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error('--control needs a port number from 1 to 65535.');
      }
      raw = next;
      index += 1;
    } else if (arg.startsWith('--control=')) {
      raw = arg.slice('--control='.length);
    }
  }
  if (raw === undefined) raw = env.XUEMINT_CONTROL_PORT?.trim() || undefined;
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`The control port must be a number from 1 to 65535, not "${raw}".`);
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`The control port must be a number from 1 to 65535, not "${raw}".`);
  }
  return port;
}

/** HMAC proof used by the auth.challenge handshake; the token itself never crosses the wire. */
export function controlProof(token: string, role: 'client' | 'server', clientNonce: string, serverNonce: string): string {
  return createHmac('sha256', Buffer.from(token, 'hex')).update(`${role}:${clientNonce}:${serverNonce}`).digest('hex');
}

function hashHex(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function constantTimeEqual(given: string, expected: string): boolean {
  return timingSafeEqual(hashHex(given), hashHex(expected));
}

function validateToken(token: string, label: string): string {
  if (!TOKEN_RE.test(token)) throw new Error(`${label} must be 64 hexadecimal characters`);
  return token.toLowerCase();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireString(params: Record<string, unknown>, name: string): string {
  const value = params[name];
  if (typeof value !== 'string' || value === '') {
    throw new XuemintError('INVALID_ARGS', `Missing required parameter "${name}".`, { param: name });
  }
  return value;
}

function optionalString(params: Record<string, unknown>, name: string): string | undefined {
  const value = params[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be a string.`, { param: name });
  return value;
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new XuemintError('INVALID_ARGS', `Parameter "${name}" must be an object.`, { param: name });
  }
  return value as Record<string, unknown>;
}

function insideDir(root: string, given: string, label: string): string {
  const target = resolve(root, given);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `${label} "${given}" must stay inside the project directory.`, { [label]: given });
  }
  return target;
}

function relativeTo(root: string, target: string): string {
  return relative(root, target).split(sep).join('/');
}

type Connection = {
  socket: Socket;
  buffer: Buffer;
  authenticated: boolean;
  closing: boolean;
  timer: NodeJS.Timeout | undefined;
  pending: { clientNonce: string; serverNonce: string } | undefined;
  queue: Promise<void>;
};

/**
 * Start the TCP JSON-lines control server on 127.0.0.1. It writes the per-launch token to
 * `<tokenDir>/<port>.token` (mode 0600 where supported) and removes it when closed.
 */
export async function startControlServer(options: ControlServerOptions): Promise<ControlServerHandle> {
  const root = resolve(options.root);
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    throw new Error(`The control port must be a number from 1 to 65535, not "${String(options.port)}".`);
  }
  const envToken = process.env.XUEMINT_CONTROL_TOKEN?.trim();
  const explicitToken = options.token !== undefined && options.token !== '' ? options.token : envToken !== undefined && envToken !== '' ? envToken : undefined;
  let token: string;
  if (explicitToken !== undefined) token = validateToken(explicitToken, 'XUEMINT_CONTROL_TOKEN');
  else token = randomBytes(32).toString('hex');
  const tokenDir = resolve(options.tokenDir ?? (process.env.XUEMINT_CONTROL_DIR?.trim() || join(root, '.xuemint', 'control')));

  let pageSession: PageSession | undefined;
  function page(): PageSession {
    if (options.uiUrl === undefined || options.uiUrl === '') {
      throw new XuemintError('INVALID_ARGS', 'ui.* methods need the Studio UI URL; start the Studio with a built UI.', {});
    }
    pageSession ??= new PageSession({
      url: options.uiUrl,
      width: 1440,
      height: 900,
      ...(options.chrome === undefined ? {} : { chrome: options.chrome }),
      ...(options.pageTimeoutMs === undefined ? {} : { timeoutMs: options.pageTimeoutMs }),
    });
    return pageSession;
  }

  async function storeFor(params: Record<string, unknown>): Promise<ProjectStore> {
    let dir: string;
    const given = optionalString(params, 'project') ?? optionalString(params, 'dir');
    if (given !== undefined && given !== '') dir = given;
    else {
      const projects = await listProjects(root);
      if (projects.length === 0) {
        throw new XuemintError('PROJECT_NOT_FOUND', `No project found under ${root}.`, {});
      }
      dir = projects[0]!.dir;
    }
    projectDirPath(root, dir);
    return options.openStore(dir);
  }

  async function dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'engine.commands': {
        const filter = optionalString(params, 'filter') ?? optionalString(params, 'q');
        const readOnly = typeof params.readOnly === 'boolean' ? params.readOnly : undefined;
        return listControlCommands({
          ...(filter === undefined || filter === '' ? {} : { q: filter }),
          ...(readOnly === undefined ? {} : { readOnly }),
        });
      }
      case 'engine.describe': {
        const command = requireString(params, 'command');
        const described = describeControlCommand(command);
        if (described === undefined) {
          throw new XuemintError('INVALID_ARGS', `No control command "${command}". List them with engine.commands.`, { id: command });
        }
        return described;
      }
      case 'engine.execute': {
        const command = requireString(params, 'command');
        const commandParams = params.params === undefined ? {} : asObject(params.params, 'params');
        const store = await storeFor(params);
        const outcome = await runControlCommand(store, command, commandParams, { kind: 'agent', name: 'control' });
        return outcome.result;
      }
      case 'project.state':
      case 'get_state': {
        const store = await storeFor(params);
        const outcome = await runControlCommand(store, 'project.state', {}, { kind: 'agent', name: 'control' });
        if (method === 'project.state') return outcome.result;
        return {
          revision: outcome.project.revision,
          state: outcome.result,
          app: {
            name: 'xuemint-studio',
            version: options.version ?? '0.0.0',
            commands: listControlCommands().length,
          },
        };
      }
      case 'script.run': {
        const code = requireString(params, 'code');
        if (code.length > 200000) {
          throw new XuemintError('INVALID_ARGS', 'The script is longer than 200000 characters.', {});
        }
        const store = await storeFor(params);
        const outcome = runScript(code, store.read());
        let project = store.read();
        if (outcome.ops.length > 0 && params.apply !== false) {
          const applied = await store.apply({ ops: outcome.ops, author: { kind: 'agent', name: 'control' } });
          project = applied.project;
        }
        return { result: outcome.result, ops: outcome.ops, messages: outcome.messages, revision: project.revision };
      }
      case 'render.frame': {
        const store = await storeFor(params);
        const project = store.read();
        const at =
          typeof params.at === 'number' && Number.isFinite(params.at)
            ? params.at
            : typeof params.time === 'number' && Number.isFinite(params.time)
              ? params.time
              : 0;
        if (at < 0) throw new XuemintError('INVALID_ARGS', 'render.frame at must be 0 or more seconds.', { at });
        const widthRaw = params.width;
        let width: number | undefined;
        if (widthRaw !== undefined) {
          if (typeof widthRaw !== 'number' || !Number.isInteger(widthRaw) || widthRaw < 16 || widthRaw > 3840) {
            throw new XuemintError('INVALID_ARGS', 'render.frame width must be an integer from 16 to 3840.', {});
          }
          width = widthRaw;
        }
        const projectRoot = resolve(store.dir);
        const requested = typeof params.out === 'string' && params.out !== '' ? params.out : `out/frame-${Number(at.toFixed(2))}s.png`;
        const outPath = insideDir(projectRoot, requested, 'out');
        if (!outPath.toLowerCase().endsWith('.png')) {
          throw new XuemintError('INVALID_ARGS', `The frame out "${requested}" must end with .png.`, { out: requested });
        }
        const still = await exportStill(project, {
          projectDir: store.dir,
          outPath,
          at,
          cache: true,
          ...(width === undefined ? {} : { width }),
        });
        const data = await readFile(outPath);
        if (data.length < 24 || data.readUInt32BE(0) !== 0x89504e47 || data.readUInt32BE(4) !== 0x0d0a1a0a) {
          throw new XuemintError('RENDER_FAILED', 'The still was written but is not a PNG file.', { out: outPath });
        }
        const film = filmLength(project, project.fps);
        const frame = Math.min(Math.max(0, film.frames - 1), Math.max(0, Math.ceil(at * project.fps - 1e-6)));
        return {
          out: outPath,
          file: relativeTo(projectRoot, outPath),
          at,
          time: Number((frame / project.fps).toFixed(3)),
          width: data.readUInt32BE(16),
          height: data.readUInt32BE(20),
          bytes: data.length,
          ...(still.cached === true ? { cached: true } : {}),
        };
      }
      case 'ui.inspect':
        return page().inspect();
      case 'ui.elements': {
        const prefix = optionalString(params, 'prefix');
        return page().elements(prefix);
      }
      case 'ui.click': {
        const target: PageClickOptions = {};
        if (params.id !== undefined) target.id = requireString(params, 'id');
        if (params.x !== undefined || params.y !== undefined) {
          if (typeof params.x !== 'number' || typeof params.y !== 'number' || !Number.isFinite(params.x) || !Number.isFinite(params.y)) {
            throw new XuemintError('INVALID_ARGS', 'ui.click needs both x and y as numbers.', {});
          }
          target.x = params.x;
          target.y = params.y;
        }
        if (params.button !== undefined) {
          if (params.button !== 'left' && params.button !== 'right' && params.button !== 'middle') {
            throw new XuemintError('INVALID_ARGS', 'ui.click button must be left, right or middle.', {});
          }
          target.button = params.button;
        }
        if (params.count !== undefined) {
          if (typeof params.count !== 'number' || !Number.isInteger(params.count) || params.count < 1 || params.count > 3) {
            throw new XuemintError('INVALID_ARGS', 'ui.click count must be 1, 2 or 3.', {});
          }
          target.count = params.count;
        }
        if (params.modifiers !== undefined) {
          const mods = asObject(params.modifiers, 'modifiers');
          const modifiers: PageModifiers = {};
          for (const name of ['shift', 'alt', 'ctrl', 'command'] as const) {
            if (mods[name] !== undefined) {
              if (typeof mods[name] !== 'boolean') throw new XuemintError('INVALID_ARGS', `modifiers.${name} must be a boolean.`, {});
              modifiers[name] = mods[name];
            }
          }
          target.modifiers = modifiers;
        }
        return page().click(target);
      }
      case 'ui.type': {
        if (typeof params.text !== 'string') throw new XuemintError('INVALID_ARGS', 'ui.type needs a string "text".', {});
        return page().type(params.text);
      }
      case 'ui.key':
        return page().key(requireString(params, 'key'));
      case 'ui.screenshot': {
        const out = optionalString(params, 'out');
        const id = optionalString(params, 'id');
        return page().screenshot({
          ...(out === undefined || out === '' ? {} : { out: resolve(options.cwd ?? root, out) }),
          ...(id === undefined || id === '' ? {} : { id }),
          base64: params.base64 === true,
        });
      }
      case 'app.quit': {
        if (options.onQuit === undefined) {
          throw new XuemintError('INVALID_ARGS', 'This control server has no quit handler.', {});
        }
        options.onQuit();
        return { quitting: true };
      }
      default:
        throw new XuemintError('INVALID_ARGS', `method not found: ${method}`, { method });
    }
  }

  const connections = new Set<Connection>();
  const server = createServer((socket) => {
    if (connections.size >= MAX_CONNECTIONS) {
      socket.write(`${JSON.stringify({ id: null, ok: false, error: 'too many connections; closing the connection' })}\n`);
      socket.end();
      return;
    }
    const conn: Connection = {
      socket,
      buffer: Buffer.alloc(0),
      authenticated: false,
      closing: false,
      timer: undefined,
      pending: undefined,
      queue: Promise.resolve(),
    };
    connections.add(conn);
    conn.timer = setTimeout(() => {
      if (!conn.authenticated && !conn.closing) failAuth(conn, null);
    }, AUTH_TIMEOUT_MS);
    conn.timer.unref();

    const send = (message: Record<string, unknown>): void => {
      if (socket.destroyed || !socket.writable) return;
      socket.write(`${JSON.stringify(message)}\n`);
    };
    const closeSocket = (): void => {
      if (conn.timer !== undefined) {
        clearTimeout(conn.timer);
        conn.timer = undefined;
      }
      conn.closing = true;
      if (!socket.destroyed) socket.end();
    };
    const replyOk = (id: unknown, result: unknown): void => send({ id: id ?? null, ok: true, result });
    const replyError = (id: unknown, error: string): void => send({ id: id ?? null, ok: false, error });
    const failAuth = (target: Connection, id: unknown): void => {
      if (target.closing) return;
      replyError(id, 'authentication required');
      closeSocket();
    };
    const invalidClose = (id: unknown, reason: string): void => {
      if (conn.closing) return;
      replyError(id, `${reason}; closing the connection`);
      closeSocket();
    };

    const handleLine = async (text: string): Promise<void> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        invalidClose(null, 'request is not JSON');
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        invalidClose(null, 'request must be a JSON object');
        return;
      }
      const record = parsed as Record<string, unknown>;
      const id = record.id === undefined ? null : record.id;
      if (typeof record.method !== 'string' || record.method === '') {
        invalidClose(id, 'request needs a string method');
        return;
      }
      const method = record.method;
      let params: Record<string, unknown>;
      if (record.params === undefined) params = {};
      else if (record.params === null || typeof record.params !== 'object' || Array.isArray(record.params)) {
        replyError(id, 'params must be an object');
        return;
      } else params = record.params as Record<string, unknown>;

      if (method === 'auth') {
        if (conn.authenticated) {
          replyError(id, 'already authenticated');
          return;
        }
        let ok = false;
        if (typeof params.token === 'string' && constantTimeEqual(params.token.toLowerCase(), token)) ok = true;
        else if (typeof params.proof === 'string' && conn.pending !== undefined) {
          const expected = controlProof(token, 'client', conn.pending.clientNonce, conn.pending.serverNonce);
          if (TOKEN_RE.test(params.proof) && timingSafeEqual(Buffer.from(params.proof.toLowerCase(), 'hex'), Buffer.from(expected, 'hex'))) ok = true;
        }
        if (!ok) {
          failAuth(conn, id);
          return;
        }
        conn.authenticated = true;
        conn.pending = undefined;
        if (conn.timer !== undefined) {
          clearTimeout(conn.timer);
          conn.timer = undefined;
        }
        replyOk(id, { authenticated: true });
        return;
      }
      if (method === 'auth.challenge') {
        if (conn.authenticated) {
          replyError(id, 'already authenticated');
          return;
        }
        if (typeof params.clientNonce !== 'string' || !TOKEN_RE.test(params.clientNonce)) {
          failAuth(conn, id);
          return;
        }
        const clientNonce = params.clientNonce.toLowerCase();
        const serverNonce = randomBytes(32).toString('hex');
        conn.pending = { clientNonce, serverNonce };
        replyOk(id, { serverNonce, serverProof: controlProof(token, 'server', clientNonce, serverNonce) });
        return;
      }
      if (!conn.authenticated) {
        failAuth(conn, id);
        return;
      }
      try {
        const result = await dispatch(method, params);
        replyOk(id, result);
      } catch (error) {
        replyError(id, messageOf(error));
      }
    };

    socket.on('data', (chunk: Buffer) => {
      if (conn.closing) return;
      conn.buffer = conn.buffer.length === 0 ? chunk : Buffer.concat([conn.buffer, chunk]);
      while (!conn.closing) {
        const newline = conn.buffer.indexOf(0x0a);
        if (newline < 0) {
          if (conn.buffer.length > MAX_LINE_BYTES) {
            invalidClose(null, `request exceeds ${MAX_LINE_BYTES} bytes`);
          }
          break;
        }
        const lineBuffer = conn.buffer.subarray(0, newline);
        conn.buffer = conn.buffer.subarray(newline + 1);
        if (lineBuffer.length > MAX_LINE_BYTES) {
          invalidClose(null, `request exceeds ${MAX_LINE_BYTES} bytes`);
          break;
        }
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(lineBuffer).trim();
        } catch {
          invalidClose(null, 'request is not valid UTF-8');
          break;
        }
        if (text === '') continue;
        conn.queue = conn.queue
          .then(() => handleLine(text))
          .catch(() => undefined);
      }
    });
    socket.on('error', () => {
      conn.closing = true;
      if (conn.timer !== undefined) {
        clearTimeout(conn.timer);
        conn.timer = undefined;
      }
    });
    socket.on('close', () => {
      if (conn.timer !== undefined) {
        clearTimeout(conn.timer);
        conn.timer = undefined;
      }
      connections.delete(conn);
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(options.port, '127.0.0.1');
  });
  const address = server.address() as AddressInfo | null;
  const port = address?.port ?? options.port;

  let tokenFile = join(tokenDir, `${port}.token`);
  const pidFile = join(tokenDir, `${port}.pid`);
  try {
    await mkdir(tokenDir, { recursive: true });
    if (process.platform !== 'win32') await chmod(tokenDir, 0o700).catch(() => undefined);
    await writeFile(tokenFile, token, { mode: 0o600 });
    if (process.platform !== 'win32') await chmod(tokenFile, 0o600).catch(() => undefined);
    await writeFile(pidFile, String(process.pid), { mode: 0o600 });
  } catch (error) {
    if (explicitToken === undefined) {
      for (const conn of connections) conn.socket.destroy();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      throw new Error(`Could not write the control token file: ${messageOf(error)}`);
    }
  }

  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    closing ??= (async () => {
      for (const conn of connections) {
        if (conn.timer !== undefined) clearTimeout(conn.timer);
        conn.closing = true;
        conn.socket.destroy();
      }
      connections.clear();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      if (pageSession !== undefined) {
        const session = pageSession;
        pageSession = undefined;
        await session.close();
      }
      try {
        const current = (await readFile(tokenFile, 'utf8')).trim();
        if (current === token) await unlink(tokenFile);
      } catch {
        // Already removed or never written.
      }
      await unlink(pidFile).catch(() => undefined);
    })();
    return closing;
  }

  return { port, token, tokenFile, close };
}
