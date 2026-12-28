import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  ClipSchema,
  XuemintError,
  compChildIds,
  compDuration,
  compGraphProblem,
  applyTemplateValues,
  compHasAudio,
  findComp,
  scene3dActive,
  speedSourceSpan,
  type Composition,
  type Project,
  type Template,
  type TemplateValues,
  type Track,
} from '@xuemint/schema';
import { compile, type CompFile } from './filtergraph.js';
import { vfxFingerprint } from './cache.js';
import type { ModelFile } from './model-art.js';
import type { ParticleFile } from './particle-art.js';
import type { ShapeFile } from './shape-art.js';
import type { SceneFile } from './scene3d.js';
import type { InpaintFile } from './inpaint.js';
import type { WarpFile } from './warp.js';
import type { StabilizeFile } from './stabilize.js';
import type { SubjectFile } from './subject.js';
import type { VfxKernelFile, VfxPluginRegistry } from './vfx-plugin.js';
import { filterComplexArgs } from './filter-script.js';
import type { HtmlFile } from './html-art.js';
import { prepareShapes } from './shape-art.js';
import { readImportedCubes, removeCubes, writeCubes } from './imported-cubes.js';
import { filmLength } from './timeline-duration.js';

export type { CompFile } from './filtergraph.js';

export type PreparedCompositions = {
  /** One rendered mezzanine file per referenced composition, keyed by comp id. */
  files: Record<string, CompFile>;
  /** Per-instance mezzanines for template comp clips, keyed by clip id (A46). */
  clipCompFiles: Record<string, CompFile>;
  cleanup(): Promise<void>;
};

export type PrepareCompositionsOptions = {
  projectDir: string;
  ffmpeg: string;
  signal?: AbortSignal;
  /** Keep rendered mezzanines under `.xuemint/comps/` for later renders; defaults to true. */
  cache?: boolean;
  /** Rasterised shape layers keyed by clip id (comps may hold shape clips too). */
  shapeFiles?: Record<string, ShapeFile>;
  /** Rasterised 3D model layers keyed by clip id (comps may hold model clips too). */
  modelFiles?: Record<string, ModelFile>;
  /** Rasterised particle layers keyed by clip id (comps may hold particle clips too). */
  particleFiles?: Record<string, ParticleFile>;
  /** Captured HTML/WebGL layers keyed by clip id (comps may hold HTML clips too). */
  htmlFiles?: Record<string, HtmlFile>;
  /** 3D-warped picture sequences keyed by clip id (comps may hold 3D clips too). */
  sceneFiles?: Record<string, SceneFile>;
  /** Stabilised picture sequences keyed by clip id (comps may hold stabilised clips too). */
  stabilizeFiles?: Record<string, StabilizeFile>;
  /** Content-aware filled picture sequences keyed by clip id (comps may hold inpainted clips too). */
  inpaintFiles?: Record<string, InpaintFile>;
  /** Control-point warped picture sequences keyed by clip id (comps may hold warped clips too). */
  warpFiles?: Record<string, WarpFile>;
  /** Subject mask sequences keyed by clip id (comps may hold isolated clips too). */
  subjectFiles?: Record<string, SubjectFile>;
  /** Fonts directory libass reads (bundled fonts plus variable-font instances). */
  fontsDir?: string;
  /** Proxy media keyed by video asset id (A44): comp clips read proxies too. */
  proxyFiles?: Record<string, string>;
  /** Available VFX plug-in contributions (A45): comp clips may carry plugin effects too. */
  vfxPlugins?: VfxPluginRegistry;
  /** Kernel-processed picture sequences keyed by clip id (A45): comp clips may carry kernel effects too. */
  vfxKernelFiles?: Record<string, VfxKernelFile>;
};

/* Bump when the mezzanine encoding or graph changes so stale cache files are never reused. */
const CACHE_VERSION = 'comp-v1';
const MAX_CACHED_FILES = 16;

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function cancelled(): XuemintError {
  return new XuemintError('RENDER_FAILED', 'Render cancelled.', { cancelled: true });
}

function runFfmpeg(bin: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const stderr: string[] = [];
    let rest = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        stderr.push(line);
        if (stderr.length > 20) stderr.shift();
      }
    });
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) }));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (rest.trim() !== '') stderr.push(rest);
      if (signal?.aborted) reject(cancelled());
      else if (code === 0) resolve();
      else reject(new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, { exitCode: code, stderr: stderr.join('\n') }));
    });
  });
}

/** Comps referenced from the root timeline, transitively, children before parents. */
function referencedComps(project: Project): Composition[] {
  const ordered: Composition[] = [];
  const seen = new Set<string>();
  const visit = (compId: string): void => {
    if (seen.has(compId)) return;
    seen.add(compId);
    const comp = findComp(project, compId);
    if (!comp) return;
    for (const child of compChildIds(comp)) visit(child);
    ordered.push(comp);
  };
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.compId !== null) visit(clip.compId);
    }
  }
  return ordered;
}

/** The longest span any clip plays of a comp, so a shortened comp still renders long enough. */
function longestSpan(project: Project, compId: string): number {
  let span = 0;
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.compId !== compId) continue;
      span = Math.max(span, clip.in + speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration));
    }
  }
  return span;
}

async function assetFingerprint(project: Project, projectDir: string, assetId: string): Promise<string> {
  const asset = project.assets.find((candidate) => candidate.id === assetId);
  if (!asset) return `${assetId}:missing`;
  const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
  let size = 0;
  let mtime = 0;
  try {
    const info = await stat(path);
    size = info.size;
    mtime = Math.round(info.mtimeMs);
  } catch {
    // A missing file is caught when the comp renders; the hash just stays stable.
  }
  return `${asset.id}:${asset.path}:${asset.sha256 ?? ''}:${size}:${mtime}`;
}

async function compHash(
  project: Project,
  projectDir: string,
  comp: Composition,
  childHashes: Record<string, string>,
  renderDuration: number,
  vfx?: VfxPluginRegistry,
  template?: { id: string; values: TemplateValues },
): Promise<string> {
  const assetIds = new Set<string>();
  for (const track of comp.tracks) {
    for (const clip of track.clips) if (clip.assetId !== null) assetIds.add(clip.assetId);
  }
  const assets: string[] = [];
  for (const assetId of [...assetIds].sort()) assets.push(await assetFingerprint(project, projectDir, assetId));
  const children = compChildIds(comp).map((id) => `${id}:${childHashes[id] ?? ''}`);
  const payload = JSON.stringify({
    version: CACHE_VERSION,
    comp: { id: comp.id, name: comp.name, tracks: comp.tracks },
    canvas: { width: project.width, height: project.height, fps: project.fps, background: project.background },
    assets,
    fonts: project.fonts.map((font) => `${font.id}:${font.sha256}`).sort(),
    luts: project.luts.map((lut) => `${lut.id}:${lut.sha256}`).sort(),
    children,
    renderDuration,
    vfx: vfxFingerprint(vfx),
    ...(template === undefined ? {} : { template }),
    ...(scene3dActive(project) ? { scene: { camera: project.camera, lights: project.lights } } : {}),
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

async function assertCompAssetsReadable(project: Project, projectDir: string, comp: Composition): Promise<void> {
  for (const track of comp.tracks) {
    for (const clip of track.clips) {
      if (clip.assetId === null) continue;
      const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
      if (!asset) {
        throw new XuemintError('ASSET_UNREADABLE', `A clip in composition ${comp.id} points at asset ${clip.assetId}, which this project does not have.`, {
          compId: comp.id,
          assetId: clip.assetId,
        });
      }
      const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
      try {
        await access(path, constants.R_OK);
      } catch {
        throw new XuemintError('ASSET_UNREADABLE', `Asset ${clip.assetId} in composition ${comp.id} is missing or unreadable at ${path}.`, {
          compId: comp.id,
          assetId: clip.assetId,
          path,
        });
      }
    }
  }
}

/** The synthetic project one comp renders as: its own tracks on the film's canvas, children resolved. */
function compProject(project: Project, comp: Composition, renderDuration: number): Project {
  const tracks: Track[] = [...comp.tracks];
  const natural = filmLength({ ...project, tracks }).duration;
  if (natural < renderDuration - 1e-6) {
    /* An inert clip on a hidden track stretches the film to the longest parent span; compile skips it. */
    const pad = ClipSchema.parse({ id: `clp_pad_${comp.id}`, start: 0, duration: renderDuration });
    tracks.push({
      id: `trk_pad_${comp.id}`,
      kind: 'video',
      clips: [pad],
      name: '',
      locked: false,
      hidden: true,
      muted: false,
      caption: null,
    });
  }
  return {
    ...project,
    id: comp.id,
    name: comp.name,
    tracks,
    compositions: [],
    markers: [],
  };
}

async function renderComp(
  project: Project,
  projectDir: string,
  ffmpeg: string,
  comp: Composition,
  renderDuration: number,
  childFiles: Record<string, CompFile>,
  target: string,
  signal?: AbortSignal,
  shapeFiles?: Record<string, ShapeFile>,
  fontsDir?: string,
  sceneFiles?: Record<string, SceneFile>,
  stabilizeFiles?: Record<string, StabilizeFile>,
  inpaintFiles?: Record<string, InpaintFile>,
  warpFiles?: Record<string, WarpFile>,
  subjectFiles?: Record<string, SubjectFile>,
  modelFiles?: Record<string, ModelFile>,
  particleFiles?: Record<string, ParticleFile>,
  htmlFiles?: Record<string, HtmlFile>,
  proxyFiles?: Record<string, string>,
  vfxPlugins?: VfxPluginRegistry,
  vfxKernelFiles?: Record<string, VfxKernelFile>,
  clipCompFiles?: Record<string, CompFile>,
): Promise<CompFile> {
  const inner = compProject(project, comp, renderDuration);
  const cubes = await readImportedCubes(inner, projectDir);
  const graph = compile(inner, {
    projectDir,
    cubes,
    compFiles: childFiles,
    ...(shapeFiles === undefined ? {} : { shapeFiles }),
    ...(sceneFiles === undefined ? {} : { sceneFiles }),
    ...(stabilizeFiles === undefined ? {} : { stabilizeFiles }),
    ...(inpaintFiles === undefined ? {} : { inpaintFiles }),
    ...(warpFiles === undefined ? {} : { warpFiles }),
    ...(subjectFiles === undefined ? {} : { subjectFiles }),
    ...(modelFiles === undefined ? {} : { modelFiles }),
    ...(particleFiles === undefined ? {} : { particleFiles }),
    ...(htmlFiles === undefined ? {} : { htmlFiles }),
    ...(proxyFiles === undefined ? {} : { proxyFiles }),
    ...(vfxPlugins === undefined ? {} : { vfxPlugins }),
    ...(vfxKernelFiles === undefined ? {} : { vfxKernelFiles }),
    ...(clipCompFiles === undefined ? {} : { clipCompFiles }),
    ...(fontsDir === undefined ? {} : { fontsDir }),
  });
  const captionsPath = join(projectDir, '.xuemint', 'captions.ass');
  if (graph.ass !== null) {
    await mkdir(join(projectDir, '.xuemint'), { recursive: true });
    await writeFile(captionsPath, graph.ass, 'utf8');
  }
  const extraCaptionPaths: string[] = [];
  for (const doc of graph.assExtras) {
    await mkdir(join(projectDir, '.xuemint'), { recursive: true });
    await writeFile(doc.path, doc.text, 'utf8');
    extraCaptionPaths.push(doc.path);
  }
  const partPath = `${target}.part`;
  let graphScript: string | null = null;
  try {
    await writeCubes(graph.cubes);
    await mkdir(join(projectDir, '.xuemint', 'comps'), { recursive: true });
    const filter = await filterComplexArgs(
      graph.filterComplex,
      join(projectDir, '.xuemint', `filter-graph-${process.pid}-comp-${comp.id}.txt`),
    );
    graphScript = filter.script;
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-y',
      ...graph.inputs,
      ...filter.args,
      ...graph.maps,
      '-t',
      num(graph.duration),
      '-r',
      num(graph.fps),
      '-c:v',
      'ffv1',
      '-pix_fmt',
      'bgra',
      ...(graph.audioLabel === null ? [] : ['-c:a', 'pcm_s16le', '-ar', '48000']),
      '-f',
      'matroska',
      partPath,
    ];
    await runFfmpeg(ffmpeg, args, signal);
    await rm(target, { force: true });
    await rename(partPath, target);
    return {
      file: target,
      duration: graph.duration,
      width: graph.width,
      height: graph.height,
      hasAudio: graph.audioLabel !== null,
    };
  } catch (error) {
    await rm(partPath, { force: true });
    if (error instanceof XuemintError && error.code === 'RENDER_FAILED' && (error.details as { cancelled?: boolean } | undefined)?.cancelled === true) {
      throw error;
    }
    const detail = error instanceof XuemintError ? error.message : String(error);
    throw new XuemintError('IO_FAILED', `Composition ${comp.name || comp.id} failed to render: ${detail}`, {
      compId: comp.id,
      cause: detail,
    });
  } finally {
    if (graph.ass !== null) await rm(captionsPath, { force: true });
    for (const path of extraCaptionPaths) await rm(path, { force: true });
    if (graphScript !== null) await rm(graphScript, { force: true });
    await removeCubes(graph.cubes);
  }
}

async function pruneCache(dir: string, keep: Set<string>): Promise<void> {
  try {
    const entries = await readdir(dir);
    const files = entries.filter((name) => name.endsWith('.mkv'));
    if (files.length <= MAX_CACHED_FILES) return;
    const infos = await Promise.all(
      files.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => null);
        return { name, mtime: info?.mtimeMs ?? 0 };
      }),
    );
    infos.sort((a, b) => a.mtime - b.mtime);
    for (const info of infos.slice(0, Math.max(0, infos.length - MAX_CACHED_FILES))) {
      if (keep.has(join(dir, info.name))) continue;
      await rm(join(dir, info.name), { force: true });
    }
  } catch {
    // Pruning is housekeeping; a missing folder is fine.
  }
}

type TemplateInstance = { clipId: string; compId: string; template: Template; values: TemplateValues };

/** Every clip (root or nested) whose composition has a template, with its template and values. */
function templateInstances(project: Project): TemplateInstance[] {
  const templates = project.templates ?? [];
  const instances: TemplateInstance[] = [];
  const collect = (tracks: Track[]): void => {
    for (const track of tracks) {
      for (const clip of track.clips) {
        if (clip.compId === null) continue;
        const template = templates.find((candidate) => candidate.compId === clip.compId);
        if (template === undefined) continue;
        instances.push({ clipId: clip.id, compId: clip.compId, template, values: clip.templateValues ?? {} });
      }
    }
  };
  collect(project.tracks);
  for (const comp of project.compositions) collect(comp.tracks);
  return instances;
}

function variantKey(values: TemplateValues): string {
  return JSON.stringify(Object.keys(values).sort().map((key) => [key, values[key]]));
}

/**
 * Render every composition the film references, bottom-up, into a lossless FFV1 mezzanine under
 * `<project>/.xuemint/comps/<hash>.mkv` (content-addressed, so an unchanged comp is reused and a
 * changed comp, asset or child comp gets a new file). The returned `files` map is what `compile`
 * reads for `compId` clips; nested comps resolve through the same map. A comp clip that plays a
 * template's composition gets its own effective comp (the template's exposed values applied) as
 * `clipCompFiles[clipId]`, so two instances of one template can differ (A46).
 */
export async function prepareCompositions(
  project: Project,
  opts: PrepareCompositionsOptions,
): Promise<PreparedCompositions> {
  const comps = referencedComps(project);
  if (comps.length === 0) return { files: {}, clipCompFiles: {}, cleanup: async () => undefined };
  const problem = compGraphProblem(project);
  if (problem !== null) {
    throw new XuemintError('IO_FAILED', `Compositions cannot be rendered: ${problem}`, { problem });
  }
  const cacheDir = join(opts.projectDir, '.xuemint', 'comps');
  const keepCache = opts.cache !== false;
  const created: string[] = [];
  const createdDirs: string[] = [];
  const files: Record<string, CompFile> = {};
  const clipCompFiles: Record<string, CompFile> = {};
  const hashes: Record<string, string> = {};
  const instances = templateInstances(project);
  const reuse = async (target: string, comp: Composition, renderDuration: number): Promise<CompFile | null> => {
    try {
      const info = await stat(target);
      if (info.size <= 0) return null;
      const inner = compProject(project, comp, renderDuration);
      return {
        file: target,
        duration: filmLength(inner).duration,
        width: project.width,
        height: project.height,
        hasAudio: compHasAudio(project, comp.id),
      };
    } catch {
      return null;
    }
  };
  const render = (
    comp: Composition,
    renderDuration: number,
    childFiles: Record<string, CompFile>,
    target: string,
    shapeFiles?: Record<string, ShapeFile>,
  ): Promise<CompFile> =>
    renderComp(
      project,
      opts.projectDir,
      opts.ffmpeg,
      comp,
      renderDuration,
      childFiles,
      target,
      opts.signal,
      shapeFiles ?? opts.shapeFiles,
      opts.fontsDir,
      opts.sceneFiles,
      opts.stabilizeFiles,
      opts.inpaintFiles,
      opts.warpFiles,
      opts.subjectFiles,
      opts.modelFiles,
      opts.particleFiles,
      opts.htmlFiles,
      opts.proxyFiles,
      opts.vfxPlugins,
      opts.vfxKernelFiles,
      clipCompFiles,
    );
  for (const comp of comps) {
    if (opts.signal?.aborted) throw cancelled();
    await assertCompAssetsReadable(project, opts.projectDir, comp);
    const renderDuration = Math.max(compDuration(comp), longestSpan(project, comp.id), 1 / project.fps);
    const hash = await compHash(project, opts.projectDir, comp, hashes, renderDuration, opts.vfxPlugins);
    hashes[comp.id] = hash;
    const target = join(cacheDir, `${hash}.mkv`);
    const childFiles: Record<string, CompFile> = {};
    for (const child of compChildIds(comp)) {
      if (files[child] !== undefined) childFiles[child] = files[child]!;
    }
    const existing = await reuse(target, comp, renderDuration);
    if (existing !== null) {
      files[comp.id] = existing;
    } else {
      files[comp.id] = await render(comp, renderDuration, childFiles, target);
      created.push(target);
    }
    const variants = new Map<string, CompFile>();
    for (const instance of instances) {
      if (instance.compId !== comp.id) continue;
      const key = `${instance.template.id}:${variantKey(instance.values)}`;
      let file = variants.get(key);
      if (file === undefined) {
        const effective = applyTemplateValues(comp, instance.template, instance.values);
        const variantDuration = Math.max(compDuration(effective), longestSpan(project, comp.id), 1 / project.fps);
        const variantHash = await compHash(project, opts.projectDir, effective, hashes, variantDuration, opts.vfxPlugins, {
          id: instance.template.id,
          values: instance.values,
        });
        const variantTarget = join(cacheDir, `${variantHash}.mkv`);
        const cached = await reuse(variantTarget, effective, variantDuration);
        if (cached !== null) {
          file = cached;
        } else {
          /* A template may recolour a shape clip: rasterise the variant's shapes beside the base ones. */
          const hasShape = effective.tracks.some((track) => track.clips.some((clip) => clip.shape !== null));
          let variantShapes: Record<string, ShapeFile> | undefined;
          if (hasShape) {
            const prepared = await prepareShapes(
              { ...project, tracks: effective.tracks, compositions: [] },
              { projectDir: opts.projectDir, fps: project.fps, suffix: `-${variantHash}` },
            );
            variantShapes = { ...(opts.shapeFiles ?? {}), ...prepared.files };
            for (const track of effective.tracks) for (const clip of track.clips) if (clip.shape !== null) createdDirs.push(join(opts.projectDir, '.xuemint', 'shapes', `${clip.id}-${variantHash}`));
          }
          file = await render(effective, variantDuration, childFiles, variantTarget, variantShapes);
          created.push(variantTarget);
        }
        variants.set(key, file);
      }
      clipCompFiles[instance.clipId] = file;
    }
  }
  await pruneCache(cacheDir, new Set([...Object.values(files), ...Object.values(clipCompFiles)].map((entry) => entry.file)));
  return {
    files,
    clipCompFiles,
    cleanup: async () => {
      if (keepCache) return;
      for (const path of created) await rm(path, { force: true });
      for (const dir of createdDirs) await rm(dir, { recursive: true, force: true });
    },
  };
}
