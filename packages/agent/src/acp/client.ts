import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export type JsonRpcId = string | number;

export type AcpClientOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Rejects a request that the agent never answers. Long prompts normally leave this unset. */
  timeoutMs?: number;
};

export type AcpRequestOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type AcpNotificationHandler = (params: Record<string, unknown>) => void | Promise<void>;
export type AcpRequestHandler = (params: Record<string, unknown>) => unknown | Promise<unknown>;

type Pending = {
  resolve(value: unknown): void;
  reject(error: Error): void;
  cleanup?: () => void;
};

type WireMessage = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

/** A JSON-RPC failure sent by the agent, not a transport failure. */
export class AcpRpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(message: string, code: number, data?: unknown) {
    super(message);
    this.name = 'AcpRpcError';
    this.code = code;
    this.data = data;
  }
}

const STDERR_TAIL = 8192;
const CLOSE_GRACE_MS = 2000;

function cleanupPending(pending: Pending): void {
  pending.cleanup?.();
  pending.cleanup = undefined;
}

/**
 * Newline-delimited JSON-RPC 2.0 over the agent's stdio. ACP is deliberately small:
 * one request/response pair at a time is not required, so ids and a buffer are enough.
 */
export class AcpClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<JsonRpcId, Pending>();
  private readonly notifications = new Map<string, AcpNotificationHandler>();
  private readonly requests = new Map<string, AcpRequestHandler>();
  private readonly timeoutMs: number | undefined;
  private buffer = '';
  private stderr = '';
  private nextId = 1;
  private closedValue = false;
  private readonly exit: Promise<void>;
  private finishExit: (() => void) | undefined;

  constructor(command: string, args: string[] = [], options: AcpClientOptions = {}) {
    this.timeoutMs = options.timeoutMs;
    this.child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.read(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL);
    });
    this.child.stdin.on('error', (error) => this.fail(`The agent's input closed: ${error.message}`));
    this.child.on('error', (error) => {
      this.closedValue = true;
      this.fail(`The agent could not start: ${error.message}`);
      this.finishExit?.();
    });
    this.exit = new Promise<void>((resolve) => {
      this.finishExit = resolve;
      this.child.once('exit', (code, signal) => {
        this.closedValue = true;
        if (this.pending.size > 0) {
          const reason = signal === null ? `code ${code ?? 'unknown'}` : `signal ${signal}`;
          this.fail(`The agent exited with ${reason}.`);
        }
        resolve();
      });
    });
  }

  /** True after the child exited or close() ran; a new host is needed for more work. */
  get closed(): boolean {
    return this.closedValue;
  }

  /** Sends a request and resolves with its result. */
  request<T = unknown>(method: string, params?: Record<string, unknown>, options: AcpRequestOptions = {}): Promise<T> {
    if (this.closedValue) return Promise.reject(new Error('The agent process has closed.'));
    const id = this.nextId++;
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    return new Promise<T>((resolve, reject) => {
      const pending: Pending = {
        resolve: (value) => resolve(value as T),
        reject,
      };
      let timer: NodeJS.Timeout | undefined;
      let onAbort: (() => void) | undefined;
      pending.cleanup = () => {
        if (timer !== undefined) clearTimeout(timer);
        if (onAbort !== undefined) options.signal?.removeEventListener('abort', onAbort);
      };
      if (timeoutMs !== undefined && timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          pending.cleanup?.();
          reject(new Error(`The agent did not answer ${method} within ${timeoutMs}ms.`));
        }, timeoutMs);
        timer.unref?.();
      }
      if (options.signal !== undefined) {
        if (options.signal.aborted) {
          cleanupPending(pending);
          reject(new Error(`${method} was cancelled.`));
          return;
        }
        onAbort = () => {
          this.pending.delete(id);
          cleanupPending(pending);
          reject(new Error(`${method} was cancelled.`));
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      this.pending.set(id, pending);
      try {
        this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      } catch (error) {
        this.pending.delete(id);
        cleanupPending(pending);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Sends a notification, or throws when the process is gone. */
  notify(method: string, params?: Record<string, unknown>): void {
    if (this.closedValue) throw new Error('The agent process has closed.');
    this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
  }

  /** Registers the one handler for a method. Replaces an earlier handler; returns an unsubscribe function. */
  onNotification(method: string, handler: AcpNotificationHandler): () => void {
    this.notifications.set(method, handler);
    return () => {
      if (this.notifications.get(method) === handler) this.notifications.delete(method);
    };
  }

  /** Registers the one handler for an agent-to-client request. */
  onRequest(method: string, handler: AcpRequestHandler): () => void {
    this.requests.set(method, handler);
    return () => {
      if (this.requests.get(method) === handler) this.requests.delete(method);
    };
  }

  /** Ends the agent. Pending requests reject rather than hang. */
  async close(): Promise<void> {
    if (this.closedValue) {
      await this.exit;
      return;
    }
    this.closedValue = true;
    this.fail('The agent process was closed.');
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill('SIGTERM');
      const timer = setTimeout(() => {
        if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
      }, CLOSE_GRACE_MS);
      timer.unref?.();
      await this.exit;
      clearTimeout(timer);
    }
  }

  private send(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private read(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line !== '') this.dispatch(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  private dispatch(line: string): void {
    let message: WireMessage;
    try {
      message = JSON.parse(line) as WireMessage;
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    if (typeof message.method === 'string') {
      if (message.id === undefined) {
        const handler = this.notifications.get(message.method);
        if (handler !== undefined) void Promise.resolve(handler(message.params ?? {})).catch(() => undefined);
        return;
      }
      void this.answerRequest(message.id, message.method, message.params ?? {});
      return;
    }
    if (message.id === undefined) return;
    const pending = this.pending.get(message.id);
    if (pending === undefined) return;
    this.pending.delete(message.id);
    this.settle(pending);
    if (message.error !== undefined) {
      const code = typeof message.error.code === 'number' ? message.error.code : -32603;
      const text = typeof message.error.message === 'string' ? message.error.message : `The agent refused ${String(message.id)}.`;
      pending.reject(new AcpRpcError(text, code, message.error.data));
      return;
    }
    pending.resolve(message.result);
  }

  private async answerRequest(id: JsonRpcId, method: string, params: Record<string, unknown>): Promise<void> {
    const handler = this.requests.get(method);
    if (handler === undefined) {
      this.send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Mintdit does not implement ${method}.` } });
      return;
    }
    try {
      const result = await handler(params);
      if (!this.closedValue) this.send({ jsonrpc: '2.0', id, result: result ?? {} });
    } catch (error) {
      if (this.closedValue) return;
      this.send({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private settle(pending: Pending): void {
    cleanupPending(pending);
  }

  private fail(message: string): void {
    const tail = this.stderr.trim();
    const error = new Error(tail === '' ? message : `${message} ${tail}`);
    for (const pending of this.pending.values()) {
      this.settle(pending);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
