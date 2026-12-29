/**
 * Media storage for the browser build (BM13): uploaded files stay in the browser as blobs,
 * kept in memory and mirrored into Cache Storage so the service worker can answer the
 * `<video src="api/projects/.../media/...">` requests the editor makes.
 */

const CACHE_NAME = 'xuemint-web-media-v1';

function originBase(): string {
  return typeof location !== 'undefined' && location.origin !== 'undefined' && location.origin !== 'null' ? location.origin : 'http://localhost';
}

export class MediaCache {
  private readonly blobs = new Map<string, Blob>();

  static path(dir: string, assetId: string): string {
    return `api/projects/${encodeURIComponent(dir)}/media/${encodeURIComponent(assetId)}`;
  }

  static url(dir: string, assetId: string): string {
    return `/${MediaCache.path(dir, assetId)}`;
  }

  async put(dir: string, assetId: string, blob: Blob): Promise<void> {
    const path = MediaCache.path(dir, assetId);
    this.blobs.set(path, blob);
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(new Request(new URL(`/${path}`, originBase()).href), new Response(blob));
      } catch {
        // Cache Storage can be unavailable (private mode); the in-memory copy still serves this session.
      }
    }
  }

  get(dir: string, assetId: string): Blob | undefined {
    return this.blobs.get(MediaCache.path(dir, assetId));
  }

  async blob(dir: string, assetId: string): Promise<Blob | undefined> {
    const path = MediaCache.path(dir, assetId);
    const memory = this.blobs.get(path);
    if (memory !== undefined) return memory;
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(new Request(new URL(`/${path}`, originBase()).href));
        if (hit !== undefined) {
          const blob = await hit.blob();
          this.blobs.set(path, blob);
          return blob;
        }
      } catch {
        // Fall through to undefined.
      }
    }
    return undefined;
  }

  async remove(dir: string, assetId: string): Promise<void> {
    const path = MediaCache.path(dir, assetId);
    this.blobs.delete(path);
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.delete(new Request(new URL(`/${path}`, originBase()).href));
      } catch {
        // Nothing to remove.
      }
    }
  }
}

/** Register the service worker that serves cached media paths in the browser build. */
export async function registerServiceWorker(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register('./web-sw.js');
    return true;
  } catch {
    return false;
  }
}
