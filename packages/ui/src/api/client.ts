import type { JobEvent } from '@mintdit/schema';

/** A refusal from the Studio, with the Mintdit code and the HTTP status the UI may branch on. */
export class StudioError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'StudioError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function describeError(error: unknown): string {
  if (error instanceof StudioError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return 'The Studio failed for an unknown reason.';
}

export interface StudioApi {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  del<T = void>(path: string): Promise<T>;
  sse<T = JobEvent>(path: string, onEvent: (event: T) => void): () => void;
}

type ErrorPayload = { error?: { code?: string; message?: string; details?: unknown } };

/** The only way the UI talks to the server: same-origin cookies, JSON, and no local writes. */
export class StudioClient implements StudioApi {
  private readonly base: string;
  private readonly fetcher: typeof fetch;
  private readonly Source: typeof EventSource | undefined;

  constructor(
    base = '',
    fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
    Source: typeof EventSource | undefined = (globalThis as { EventSource?: typeof EventSource }).EventSource,
  ) {
    this.base = base;
    this.fetcher = fetcher;
    this.Source = Source;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  del<T = void>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  /** A job stream; the caller closes it when the panel unmounts. */
  sse<T = JobEvent>(path: string, onEvent: (event: T) => void): () => void {
    if (this.Source === undefined) throw new Error('This environment has no EventSource.');
    const source = new this.Source(`${this.base}${path}`);
    source.onmessage = (event: MessageEvent) => {
      try {
        onEvent(JSON.parse(event.data) as T);
      } catch {
        // A malformed frame is dropped; the stream stays open.
      }
    };
    return () => source.close();
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') headers['x-mintdit-studio'] = '1';
    const response = await this.fetcher(`${this.base}${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    let data: unknown;
    try {
      data = text === '' ? undefined : JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (!response.ok) {
      const payload = (data as ErrorPayload | undefined)?.error;
      throw new StudioError(
        payload?.code ?? 'HTTP_ERROR',
        payload?.message ?? `${method} ${path} failed with status ${response.status}.`,
        response.status,
        payload?.details,
      );
    }
    return data as T;
  }
}