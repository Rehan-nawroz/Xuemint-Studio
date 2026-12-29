import { XuemintError, type JobEvent } from '@xuemint/schema';
import { StudioError, type StudioApi } from '../api/client.js';
import { BrowserJobs, type BrowserRenderOptions } from './export.js';
import { MediaCache } from './media.js';
import { BrowserProjectStore, type StorageLike } from './store.js';

export type BrowserStudioApiOptions = {
  storage?: StorageLike;
  media?: MediaCache;
  jobs?: BrowserJobs;
  now?: () => Date;
};

function statusFor(code: string): number {
  if (code === 'STALE_REVISION' || code === 'NOTHING_TO_UNDO' || code === 'NOTHING_TO_REDO') return 409;
  if (code === 'INVALID_ARGS' || code === 'INVALID_PROJECT' || code === 'INVALID_BOARD') return 400;
  return 400;
}

async function bytesOf(body: unknown): Promise<{ bytes: Uint8Array; mime: string }> {
  if (typeof Blob !== 'undefined' && body instanceof Blob) return { bytes: new Uint8Array(await body.arrayBuffer()), mime: body.type };
  if (body instanceof ArrayBuffer) return { bytes: new Uint8Array(body), mime: '' };
  if (ArrayBuffer.isView(body)) return { bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength), mime: '' };
  if (typeof body === 'string') return { bytes: new TextEncoder().encode(body), mime: '' };
  return { bytes: new Uint8Array(0), mime: '' };
}

/**
 * The browser build's Studio API (BM13): implements the same `StudioApi` the editor talks to,
 * backed by the in-browser project store, media cache and render queue. No HTTP server runs.
 */
export class BrowserStudioApi implements StudioApi {
  readonly store: BrowserProjectStore;
  readonly media: MediaCache;
  readonly jobs: BrowserJobs;

  constructor(options: BrowserStudioApiOptions = {}) {
    this.store = new BrowserProjectStore({
      ...(options.storage === undefined ? {} : { storage: options.storage }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    this.media = options.media ?? new MediaCache();
    this.jobs = options.jobs ?? new BrowserJobs({ ...(options.now === undefined ? {} : { now: options.now }) });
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

  sse<T = JobEvent>(path: string, onEvent: (event: T) => void): () => void {
    const parts = this.parts(path);
    if (parts[0] === 'api' && parts[1] === 'jobs' && parts[3] === 'events' && parts[2] !== undefined) {
      return this.jobs.subscribe(parts[2], (event) => onEvent(event as unknown as T));
    }
    return () => undefined;
  }

  private parts(path: string): string[] {
    const clean = path.split('?')[0] ?? '';
    return clean
      .replace(/^\/+/, '')
      .split('/')
      .filter((part) => part !== '')
      .map((part) => decodeURIComponent(part));
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const [clean, queryString] = path.split('?');
    const query = new URLSearchParams(queryString ?? '');
    const parts = this.parts(clean ?? '');
    try {
      return (await this.route(method, parts, query, body)) as T;
    } catch (error) {
      if (error instanceof XuemintError) throw new StudioError(error.code, error.message, statusFor(error.code), error.details);
      throw error;
    }
  }

  private async route(method: string, parts: string[], query: URLSearchParams, body: unknown): Promise<unknown> {
    const [root, second, third, fourth, fifth] = parts;
    if (root === 'api' && second === 'projects') {
      if (third === undefined) {
        if (method === 'GET') return { projects: this.store.list() };
        if (method === 'POST') {
          const input = (body ?? {}) as { name?: string; width?: number; height?: number; fps?: number };
          return { project: this.store.create(input) };
        }
      } else {
        const dir = third;
        if (fourth === undefined) {
          if (method === 'GET') return this.store.payload(dir);
          if (method === 'DELETE') {
            this.store.delete(dir);
            return { ok: true };
          }
        }
        if (fourth === 'ops' && method === 'POST') {
          const input = (body ?? {}) as { ops?: Array<{ op: string; args?: unknown }>; baseRevision?: number };
          const ops = (input.ops ?? []).map((invocation) => ({ op: invocation.op, args: invocation.args ?? {} }));
          return this.store.apply(dir, ops, input.baseRevision);
        }
        if (fourth === 'undo' && method === 'POST') return this.store.undo(dir);
        if (fourth === 'redo' && method === 'POST') return this.store.redo(dir);
        if (fourth === 'assets' && method === 'PUT') {
          const name = query.get('name') ?? 'upload.bin';
          const { bytes, mime } = await bytesOf(body);
          const asset = this.store.importAsset(dir, { name, mime, bytes });
          const blob = typeof Blob !== 'undefined' && body instanceof Blob ? body : new Blob([bytes as unknown as BlobPart], { type: mime });
          await this.media.put(dir, asset.id, blob);
          return { asset };
        }
        if (fourth === 'board') {
          if (method === 'GET') return this.store.board(dir);
          if (method === 'PUT') {
            const input = (body ?? {}) as { board?: unknown; baseRevision?: number };
            return this.store.saveBoard(dir, input.board ?? body, input.baseRevision);
          }
        }
        if (fourth === 'renders') {
          if (method === 'POST') {
            const options = (body ?? {}) as BrowserRenderOptions;
            return { jobId: this.jobs.start(this.store.get(dir), dir, this.media, options).jobId };
          }
          if (method === 'GET') return { renders: [] };
        }
        if (fourth === 'cache' && (method === 'GET' || method === 'DELETE')) return { stills: { count: 0 }, renders: { count: 0 } };
        if (fourth === 'chats' && method === 'GET') return { chats: [] };
        if (fourth === 'media' && fifth !== undefined && method === 'GET') {
          const blob = await this.media.blob(dir, fifth);
          if (blob === undefined) throw new StudioError('ASSET_NOT_FOUND', `No media for asset ${fifth} in this browser.`, 404);
          return blob;
        }
      }
    }
    if (root === 'api' && second === 'jobs') {
      if (third === undefined && method === 'GET') return { jobs: this.jobs.list() };
      if (third !== undefined && method === 'DELETE') {
        this.jobs.cancel(third);
        return { ok: true };
      }
    }
    if (root === 'api' && second === 'settings') {
      if (method === 'GET') return { settings: { defaultProvider: '', approveDestructive: false } };
      if (method === 'PUT') return { ok: true };
    }
    if (root === 'api' && second === 'providers' && method === 'GET') return { providers: [] };
    if (root === 'api' && second === 'plugins' && method === 'GET') return { plugins: [] };
    if (root === 'api' && second === 'plugin-catalog') {
      if (method === 'GET' || method === 'POST') {
        return { repository: '', commit: '', fetchedAt: new Date().toISOString(), stale: true, offline: true, plugins: [] };
      }
    }
    if (root === 'api' && second === 'stock') {
      if (third === undefined && method === 'GET') return { configured: false };
      if (third === 'search' && method === 'GET') return { items: [] };
    }
    if (root === 'api' && second === 'cloud' && method === 'GET') return { providers: [] };
    if (root === 'api' && second === 'library' && method === 'GET') return { items: [] };
    throw new StudioError('NOT_FOUND', `The browser build has no endpoint for ${method} ${parts.join('/')}.`, 404);
  }
}
