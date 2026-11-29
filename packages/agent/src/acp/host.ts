import { AcpClient } from './client.js';
import { AcpSession, type AcpPromptResult, type AcpSessionHandlers } from './session.js';

export type AcpHostConfig = {
  command: string;
  args?: string[];
  cwd: string;
  /** The Studio's MCP endpoint, with the bearer token sent separately. */
  mcpUrl: string;
  token: string;
  env?: NodeJS.ProcessEnv;
};

export type AcpHostHandlers = AcpSessionHandlers;

/**
 * Owns one agent process and one ACP conversation. The HTTP layer can reuse it for
 * several prompt turns after start() finishes the handshake.
 */
export class AcpHost {
  private readonly client: AcpClient;
  private readonly session: AcpSession;
  private readonly handlers: { current: AcpHostHandlers };
  private closing: Promise<void> | undefined;

  private constructor(client: AcpClient, session: AcpSession, handlers: { current: AcpHostHandlers }) {
    this.client = client;
    this.session = session;
    this.handlers = handlers;
  }

  static async start(config: AcpHostConfig, handlers: AcpHostHandlers): Promise<AcpHost> {
    const client = new AcpClient(config.command, config.args ?? [], { cwd: config.cwd, env: config.env });
    const current = { current: handlers };
    try {
      const session = await AcpSession.open(client, {
        cwd: config.cwd,
        mcpUrl: config.mcpUrl,
        token: config.token,
        onUpdate: (update) => current.current.onUpdate(update),
        onPermission: (request) => current.current.onPermission(request),
      });
      return new AcpHost(client, session, current);
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    }
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  /** The process is gone, so the next prompt must start a fresh host. */
  get alive(): boolean {
    return !this.client.closed;
  }

  /** A turn can replace the stream it reports to without restarting the agent. */
  setHandlers(handlers: AcpHostHandlers): void {
    this.handlers.current = handlers;
  }

  async prompt(text: string): Promise<AcpPromptResult> {
    return this.session.prompt(text);
  }

  cancel(): void {
    this.session.cancel();
  }

  close(): Promise<void> {
    this.closing ??= this.session.close();
    return this.closing;
  }
}

