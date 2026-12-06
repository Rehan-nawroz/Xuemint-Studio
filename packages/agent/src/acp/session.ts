import { randomUUID } from 'node:crypto';
import type { AcpClient } from './client.js';

export type AcpUpdate = {
  sessionId: string;
  update: Record<string, unknown>;
};

export type AcpPermissionOption = {
  optionId: string;
  name?: string;
  kind?: string;
};

export type AcpPermissionRequest = {
  id: string;
  sessionId: string;
  toolCall: Record<string, unknown>;
  options: AcpPermissionOption[];
};

export type AcpPermissionAnswer = { optionId: string } | null;

export type AcpSessionHandlers = {
  onUpdate(update: AcpUpdate): void;
  onPermission(request: AcpPermissionRequest): Promise<AcpPermissionAnswer>;
};

export type AcpSessionConfig = {
  cwd: string;
  mcpUrl: string;
  token: string;
  onUpdate: AcpSessionHandlers['onUpdate'];
  onPermission: AcpSessionHandlers['onPermission'];
};

export type AcpPromptResult = { stopReason?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionsOf(value: unknown): AcpPermissionOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.optionId !== 'string') return [];
    return [{
      optionId: item.optionId,
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
    }];
  });
}

/** One ACP conversation: initialize, session/new, then prompts and their updates. */
export class AcpSession {
  readonly client: AcpClient;
  private readonly config: AcpSessionConfig;
  private sessionIdValue = '';
  private capabilityValue: Record<string, unknown> = {};

  private constructor(client: AcpClient, config: AcpSessionConfig) {
    this.client = client;
    this.config = config;
  }

  static async open(client: AcpClient, config: AcpSessionConfig): Promise<AcpSession> {
    const session = new AcpSession(client, config);
    await session.initialize();
    return session;
  }

  get sessionId(): string {
    return this.sessionIdValue;
  }

  get capabilities(): Record<string, unknown> {
    return this.capabilityValue;
  }

  private async initialize(): Promise<void> {
    this.client.onNotification('session/update', (params) => this.update(params));
    this.client.onRequest('session/request_permission', (params) => this.permission(params));

    const initialized = await this.client.request<Record<string, unknown>>('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
    });
    this.capabilityValue = isRecord(initialized.agentCapabilities) ? initialized.agentCapabilities : {};

    const created = await this.client.request<Record<string, unknown>>('session/new', {
      cwd: this.config.cwd,
      mcpServers: [
        {
          type: 'http',
          name: 'xuemint',
          url: this.config.mcpUrl,
          headers: [{ name: 'Authorization', value: `Bearer ${this.config.token}` }],
        },
      ],
    });
    if (typeof created.sessionId !== 'string' || created.sessionId === '') {
      throw new Error('The ACP agent did not return a session id.');
    }
    this.sessionIdValue = created.sessionId;
  }

  async prompt(text: string): Promise<AcpPromptResult> {
    const result = await this.client.request<Record<string, unknown>>('session/prompt', {
      sessionId: this.sessionIdValue,
      prompt: [{ type: 'text', text }],
    });
    return typeof result.stopReason === 'string' ? { stopReason: result.stopReason } : {};
  }

  cancel(): void {
    if (this.sessionIdValue === '') return;
    this.client.notify('session/cancel', { sessionId: this.sessionIdValue });
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private update(params: Record<string, unknown>): void {
    if (typeof params.sessionId !== 'string') return;
    if (this.sessionIdValue !== '' && params.sessionId !== this.sessionIdValue) return;
    if (!isRecord(params.update)) return;
    this.config.onUpdate({ sessionId: params.sessionId, update: params.update });
  }

  private async permission(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : this.sessionIdValue;
    if (sessionId === '' || (this.sessionIdValue !== '' && sessionId !== this.sessionIdValue)) {
      return { outcome: { outcome: 'cancelled' } };
    }
    const request: AcpPermissionRequest = {
      id: randomUUID(),
      sessionId,
      toolCall: isRecord(params.toolCall) ? params.toolCall : {},
      options: optionsOf(params.options),
    };
    let answer: AcpPermissionAnswer = null;
    try {
      answer = await this.config.onPermission(request);
    } catch {
      answer = null;
    }
    if (answer === null || !request.options.some((option) => option.optionId === answer.optionId)) {
      return { outcome: { outcome: 'cancelled' } };
    }
    return { outcome: { outcome: 'selected', optionId: answer.optionId } };
  }
}
