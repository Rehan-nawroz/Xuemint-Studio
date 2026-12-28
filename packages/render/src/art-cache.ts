import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Persistent caches for the per-clip art the renderer rasterises in pure Node (shapes, particles,
 * models and the 2.5D scene pass). A cache directory holds a `cache.json` with the fingerprint of
 * the inputs and the clip frame range it covers, plus the PNG frames numbered from 1 for that
 * range. A windowed render only needs the frames from the window head to the graph end, so a
 * still rasterises a handful of frames per clip instead of the whole clip, and a later render
 * whose inputs did not change reuses them.
 */

export type ArtRange = { firstFrame: number; lastFrame: number };

export type ArtCacheMeta = { fingerprint: string; firstFrame: number; lastFrame: number };

export type ArtCacheState = { dir: string; hit: boolean; firstFrame: number; lastFrame: number };

export function artFingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

/**
 * Clip frame range a windowed graph reads: the frame at the window head through the frame of the
 * graph's last output frame, clamped to the clip's own frames. A one-frame still reads one frame.
 */
export function artFrameRange(head: number, graphDuration: number, fps: number, totalFrames: number): ArtRange {
  const firstFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor(head * fps + 1e-6)));
  const lastFrame = Math.max(firstFrame, Math.min(totalFrames - 1, Math.ceil((head + graphDuration) * fps - 1e-6) - 1));
  return { firstFrame, lastFrame };
}

/**
 * Remove a cache directory, retrying while a lingering handle (an interrupted ffmpeg or a
 * half-written frame) keeps it busy; a directory that still refuses is moved aside so the new
 * cache can take its place instead of failing the render with ENOTEMPTY.
 */
export async function removeDir(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 5) {
        const aside = `${dir}.stale-${Date.now()}`;
        try {
          await rename(dir, aside);
        } catch {
          throw error;
        }
        await rm(aside, { recursive: true, force: true }).catch(() => undefined);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
    }
  }
}

/**
 * Open a clip's art cache directory: a hit when the cached frames were built from the same
 * inputs and cover the requested range; otherwise the directory is cleared for a rebuild.
 */
export async function openArtCache(dir: string, fingerprint: string, range: ArtRange): Promise<ArtCacheState> {
  try {
    const meta = JSON.parse(await readFile(join(dir, 'cache.json'), 'utf8')) as ArtCacheMeta;
    if (meta.fingerprint === fingerprint && meta.firstFrame <= range.firstFrame && meta.lastFrame >= range.lastFrame) {
      const now = new Date();
      await utimes(join(dir, 'cache.json'), now, now).catch(() => undefined);
      return { dir, hit: true, firstFrame: meta.firstFrame, lastFrame: meta.lastFrame };
    }
  } catch {
    // No usable cache: rebuild below.
  }
  await removeDir(dir);
  await mkdir(dir, { recursive: true });
  return { dir, hit: false, firstFrame: range.firstFrame, lastFrame: range.lastFrame };
}

export async function writeArtCacheMeta(dir: string, fingerprint: string, firstFrame: number, lastFrame: number): Promise<void> {
  await writeFile(join(dir, 'cache.json'), JSON.stringify({ fingerprint, firstFrame, lastFrame }), 'utf8');
}

/** Keep the most recently used clip caches under `root` within a frame budget. */
export async function pruneArtCache(root: string, maxFrames: number): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return;
  }
  const caches: { dir: string; at: number; frames: number }[] = [];
  for (const entry of entries) {
    const dir = join(root, entry);
    try {
      const meta = JSON.parse(await readFile(join(dir, 'cache.json'), 'utf8')) as ArtCacheMeta;
      const info = await stat(join(dir, 'cache.json'));
      caches.push({ dir, at: info.mtimeMs, frames: Math.max(1, meta.lastFrame - meta.firstFrame + 1) });
    } catch {
      // Not a cache directory (or a partial write): leave it alone.
    }
  }
  caches.sort((a, b) => b.at - a.at);
  let total = 0;
  for (let index = 0; index < caches.length; index += 1) {
    const cache = caches[index]!;
    total += cache.frames;
    /* The cache just used stays even when it alone exceeds the budget. */
    if (total > maxFrames && index > 0) await rm(cache.dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
