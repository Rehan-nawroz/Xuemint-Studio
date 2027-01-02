import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ExportFormat, FilmRange, Project, VfxContribution } from '@xuemint/schema';

/**
 * Render cache (A44): finished outputs and stills keyed by a content hash of everything that
 * shapes them — the project document, the asset fingerprints (size, mtime, sha256), the bundled
 * fonts and LUTs, and the render options. A hit copies the cached file into place without
 * running ffmpeg; any edit to the film or its media changes the hash.
 */

/** Rendered outputs kept under `.xuemint/cache/renders/`. */
export const MAX_CACHED_RENDERS = 8;

/** Stills kept under `.xuemint/cache/stills/`. */
export const MAX_CACHED_STILLS = 32;

/* Bump when the cache layout or key payload changes so stale entries are never reused. */
const CACHE_VERSION = 'render-cache-v1';

export type RenderCacheInput = {
  format: ExportFormat;
  alpha: boolean;
  preset?: string;
  range?: FilmRange;
  loudness?: number;
  truePeak?: number;
  masterGain?: number;
  loudnessRange?: number;
  sampleRate: number;
  encoder?: string;
  proxies?: boolean;
  /** Available VFX plug-in contributions (A45); a plugin update changes the key. */
  vfx?: Record<string, VfxContribution>;
  /** Output Module options (crop, resize, pulldown, field order, EXR compression and bit depth). */
  fields?: string;
  pulldown?: string;
  crop?: { x: number; y: number; width: number; height: number };
  resize?: { width: number; height: number; quality?: string };
  exrCompression?: string;
  exrBitDepth?: string;
};

export type StillCacheInput = {
  at: number;
  width?: number;
  proxies?: boolean;
  /** Available VFX plug-in contributions (A45); a plugin update changes the key. */
  vfx?: Record<string, VfxContribution>;
};

export type RenderCacheStats = {
  stills: { count: number; bytes: number };
  renders: { count: number; bytes: number };
};

export function cacheRoot(projectDir: string): string {
  return join(projectDir, '.xuemint', 'cache');
}

export function rendersCacheDir(projectDir: string): string {
  return join(cacheRoot(projectDir), 'renders');
}

export function stillsCacheDir(projectDir: string): string {
  return join(cacheRoot(projectDir), 'stills');
}

async function assetFingerprints(project: Project, projectDir: string): Promise<string[]> {
  const out: string[] = [];
  for (const asset of [...project.assets].sort((a, b) => a.id.localeCompare(b.id))) {
    const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
    let size = 0;
    let mtime = 0;
    try {
      const info = await stat(path);
      size = info.size;
      mtime = Math.round(info.mtimeMs);
    } catch {
      // A missing file is caught when the render reads it; the hash just stays stable.
    }
    out.push(`${asset.id}:${asset.path}:${asset.sha256 ?? ''}:${size}:${mtime}`);
  }
  return out;
}

/* The document without the bookkeeping fields that do not change a single pixel. */
function contentOf(project: Project): Record<string, unknown> {
  const { revision: _revision, updatedAt: _updatedAt, ...rest } = project;
  return rest;
}

/* The plugin VFX definitions a project may reference, sorted so the hash is stable. */
export function vfxFingerprint(vfx: Record<string, VfxContribution> | undefined): string[] {
  if (vfx === undefined) return [];
  return Object.keys(vfx)
    .sort()
    .map((key) => {
      const contribution = vfx[key]!;
      return `${key}:${contribution.kind}:${contribution.graph ?? ''}:${contribution.source ?? ''}:${JSON.stringify(contribution.params)}`;
    });
}

async function fontFingerprints(project: Project, projectDir: string): Promise<string[]> {
  const out: string[] = [];
  for (const font of [...project.fonts].sort((a, b) => a.id.localeCompare(b.id))) {
    const path = isAbsolute(font.path) ? font.path : join(projectDir, font.path);
    let size = 0;
    let mtime = 0;
    try {
      const info = await stat(path);
      size = info.size;
      mtime = Math.round(info.mtimeMs);
    } catch {
      // A missing font is caught when the render reads it; the hash just stays stable.
    }
    out.push(`${font.id}:${font.family}:${font.sha256}:${size}:${mtime}`);
  }
  return out;
}

async function basePayload(project: Project, projectDir: string): Promise<Record<string, unknown>> {
  return {
    version: CACHE_VERSION,
    project: contentOf(project),
    assets: await assetFingerprints(project, projectDir),
    fonts: await fontFingerprints(project, projectDir),
    luts: project.luts.map((lut) => `${lut.id}:${lut.sha256}`).sort(),
  };
}

/** Content hash of one render request; equal keys mean the same output bytes. */
export async function renderCacheKey(project: Project, projectDir: string, input: RenderCacheInput): Promise<string> {
  const payload = {
    ...(await basePayload(project, projectDir)),
    kind: 'render',
    input: {
      format: input.format,
      alpha: input.alpha,
      preset: input.preset ?? null,
      range: input.range ?? null,
      loudness: input.loudness ?? null,
      truePeak: input.truePeak ?? null,
      masterGain: input.masterGain ?? null,
      loudnessRange: input.loudnessRange ?? null,
      sampleRate: input.sampleRate,
      encoder: input.encoder ?? null,
      proxies: input.proxies === true,
      vfx: vfxFingerprint(input.vfx),
      fields: input.fields ?? null,
      pulldown: input.pulldown ?? null,
      crop: input.crop ?? null,
      resize: input.resize ?? null,
      exrCompression: input.exrCompression ?? null,
      exrBitDepth: input.exrBitDepth ?? null,
    },
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
}

/** Content hash of one still request. */
export async function stillCacheKey(project: Project, projectDir: string, input: StillCacheInput): Promise<string> {
  const payload = {
    ...(await basePayload(project, projectDir)),
    /* Any project revision bumps the still key, so an edit always renders fresh even if a field
       was rewritten through a path that did not change the pixel-relevant content hash. */
    revision: project.revision,
    kind: 'still',
    input: {
      at: Number(input.at.toFixed(6)),
      width: input.width ?? null,
      proxies: input.proxies === true,
      vfx: vfxFingerprint(input.vfx),
    },
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
}

function renderEntry(projectDir: string, key: string, sequence: boolean): string {
  return join(rendersCacheDir(projectDir), `${key}${sequence ? '.frames' : '.out'}`);
}

/** The cached output for a key, or null when it is missing or empty. */
export async function lookupRender(
  projectDir: string,
  key: string,
  sequence: boolean,
): Promise<{ path: string; bytes: number } | null> {
  const path = renderEntry(projectDir, key, sequence);
  try {
    const info = await stat(path);
    if (sequence ? info.isDirectory() : info.isFile() && info.size > 0) {
      return { path, bytes: sequence ? 0 : info.size };
    }
  } catch {
    // A miss is the normal first render.
  }
  return null;
}

async function prune(dir: string, keep: string, max: number): Promise<void> {
  try {
    const entries = await readdir(dir);
    if (entries.length <= max) return;
    const infos = await Promise.all(
      entries.map(async (name) => {
        const full = join(dir, name);
        const info = await stat(full).catch(() => null);
        return { full, mtime: info?.mtimeMs ?? 0 };
      }),
    );
    infos.sort((a, b) => a.mtime - b.mtime);
    for (const info of infos.slice(0, Math.max(0, infos.length - max))) {
      if (info.full === keep) continue;
      await rm(info.full, { recursive: true, force: true });
    }
  } catch {
    // Pruning is housekeeping; a missing folder is fine.
  }
}

/** Copy a finished render into the cache under its key. */
export async function storeRender(projectDir: string, key: string, outPath: string, sequence: boolean): Promise<string> {
  const dir = rendersCacheDir(projectDir);
  await mkdir(dir, { recursive: true });
  const target = renderEntry(projectDir, key, sequence);
  await rm(target, { recursive: true, force: true });
  if (sequence) await cp(outPath, target, { recursive: true });
  else await copyFile(outPath, target);
  await prune(dir, target, MAX_CACHED_RENDERS);
  return target;
}

/** The cached still for a key, or null when it is missing or empty. */
export async function lookupStill(projectDir: string, key: string): Promise<{ path: string; bytes: number } | null> {
  const path = join(stillsCacheDir(projectDir), `${key}.png`);
  try {
    const info = await stat(path);
    if (info.isFile() && info.size > 0) return { path, bytes: info.size };
  } catch {
    // A miss is the normal first still.
  }
  return null;
}

/** Copy a finished still into the cache under its key. */
export async function storeStill(projectDir: string, key: string, pngPath: string): Promise<string> {
  const dir = stillsCacheDir(projectDir);
  await mkdir(dir, { recursive: true });
  const target = join(dir, `${key}.png`);
  await copyFile(pngPath, target);
  await prune(dir, target, MAX_CACHED_STILLS);
  return target;
}

async function dirStats(dir: string): Promise<{ count: number; bytes: number }> {
  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch {
    return { count: 0, bytes: 0 };
  }
  let bytes = 0;
  for (const name of entries) {
    const info = await stat(join(dir, name)).catch(() => null);
    if (info === null) continue;
    if (info.isDirectory()) {
      const inner = await readdir(join(dir, name)).catch(() => []);
      for (const file of inner) {
        const fileInfo = await stat(join(dir, name, file)).catch(() => null);
        bytes += fileInfo?.size ?? 0;
      }
    } else {
      bytes += info.size;
    }
  }
  return { count: entries.length, bytes };
}

/** How many stills and renders the cache holds and how much disk they take. */
export async function renderCacheStats(projectDir: string): Promise<RenderCacheStats> {
  return {
    stills: await dirStats(stillsCacheDir(projectDir)),
    renders: await dirStats(rendersCacheDir(projectDir)),
  };
}

/** Remove the whole render cache (stills and renders). */
export async function clearRenderCache(projectDir: string): Promise<void> {
  await rm(cacheRoot(projectDir), { recursive: true, force: true });
}
