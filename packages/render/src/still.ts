import { spawn } from 'node:child_process';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { XuemintError, colorFloat, colorGradeSpec, exportPixFmt, type Project } from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { compile } from './filtergraph.js';
import { prepareCompositions } from './compositions.js';
import { lookupStill, stillCacheKey, storeStill } from './cache.js';
import { prepareProxies } from './proxy.js';
import { assertPluginVfx, hasKernelVfx, prepareVfxKernels, type VfxPluginRegistry } from './vfx-plugin.js';
import { prepareModels } from './model-art.js';
import { prepareParticles } from './particle-art.js';
import { prepareWaveforms } from './waveform-art.js';
import { prepareHtml } from './html-art.js';
import { prepareShapes } from './shape-art.js';
import { prepareScene3d } from './scene3d.js';
import { pathTraceStill } from './pathtrace.js';
import { prepareInpaint } from './inpaint.js';
import { prepareWarp } from './warp.js';
import { prepareStabilize } from './stabilize.js';
import { prepareSubject } from './subject.js';
import { prepareFonts } from './font-art.js';
import { filterComplexArgs } from './filter-script.js';
import { readImportedCubes, removeCubes, writeCubes } from './imported-cubes.js';
import { filmLength } from './timeline-duration.js';

export type StillOptions = {
  projectDir: string;
  outPath: string;
  /* Seconds into the film; the frame at that time is the poster. */
  at: number;
  width?: number;
  ffmpegPath?: string;
  /** Use proxy media for video assets (A44); defaults to the project's `proxies` flag. */
  proxies?: boolean;
  /** Reuse and fill the still cache under `.xuemint/cache/stills/` (A44); off by default in the library. */
  cache?: boolean;
  /** Available VFX plug-in contributions keyed by pluginId/effectId (A45); clips reference them through pluginEffects. */
  vfxPlugins?: VfxPluginRegistry;
  /** Render the 3D scene with the CPU path tracer instead of the raster graph (BM5). */
  pathtrace?: boolean;
  /** Path-tracing samples per pixel when pathtrace is on (defaults to the camera's pathSamples). */
  samples?: number;
};

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const stderr: string[] = [];
    let rest = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop() ?? '';
      stderr.push(...lines.filter((line) => line.trim() !== ''));
    });
    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
    );
    child.on('close', (code) => {
      if (rest.trim() !== '') stderr.push(rest);
      if (code === 0) resolve();
      else
        reject(new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, { exitCode: code, stderr: stderr.join('\n') }));
    });
  });
}

/**
 * One frame through the same graph as the film, so a poster matches what a viewer will see.
 * Only the requested frame's window is compiled: every clip input is seeked to that time and the
 * graph starts there, instead of compositing the whole film from frame 0 and seeking on output.
 */
export async function exportStill(project: Project, opts: StillOptions): Promise<{ outPath: string; cached?: boolean }> {
  const cubes = await readImportedCubes(project, opts.projectDir);
  const ffmpeg = opts.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  if (opts.pathtrace === true) {
    const traced = await pathTraceStill(project, {
      projectDir: opts.projectDir,
      outPath: opts.outPath,
      at: opts.at,
      ffmpeg,
      ...(opts.samples === undefined ? {} : { samples: opts.samples }),
      ...(opts.width === undefined ? {} : { width: opts.width }),
    });
    return { outPath: traced.outPath };
  }
  const vfxPlugins = opts.vfxPlugins ?? {};
  assertPluginVfx(project, vfxPlugins);
  const kernels = hasKernelVfx(project, vfxPlugins)
    ? await prepareVfxKernels(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg, vfxPlugins })
    : null;
  const useProxies = project.proxies || opts.proxies === true;
  const proxies = useProxies ? await prepareProxies(project, { projectDir: opts.projectDir, ffmpeg }) : null;
  const cacheKey = opts.cache === true
    ? await stillCacheKey(project, opts.projectDir, {
        at: opts.at,
        ...(opts.width === undefined ? {} : { width: opts.width }),
        proxies: useProxies,
        vfx: vfxPlugins,
      })
    : null;
  if (cacheKey !== null) {
    const hit = await lookupStill(opts.projectDir, cacheKey);
    if (hit !== null) {
      await mkdir(dirname(opts.outPath), { recursive: true });
      await copyFile(hit.path, opts.outPath);
      return { outPath: opts.outPath, cached: true };
    }
  }
  const fps = project.fps;
  const film = filmLength(project, fps);
  /* The frame whose timestamp is at or after `at`, matching an output-side seek. */
  const frame = Math.min(Math.max(0, film.frames - 1), Math.max(0, Math.ceil(opts.at * fps - 1e-6)));
  const at = frame / fps;
  const artWindow = { start: at, duration: 1 / fps };
  const shapes = await prepareShapes(project, { projectDir: opts.projectDir, fps, window: artWindow });
  const models = await prepareModels(project, { projectDir: opts.projectDir, fps, window: artWindow });
  const particles = await prepareParticles(project, { projectDir: opts.projectDir, fps, window: artWindow, ffmpeg });
  const waveforms = await prepareWaveforms(project, { projectDir: opts.projectDir, fps, window: artWindow });
  const html = await prepareHtml(project, { projectDir: opts.projectDir, fps, window: artWindow });
  const fonts = await prepareFonts(project, { projectDir: opts.projectDir });
  const scene = await prepareScene3d(project, { projectDir: opts.projectDir, fps, ffmpeg, window: artWindow });
  const stabilize = await prepareStabilize(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  const inpaint = await prepareInpaint(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  const warp = await prepareWarp(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  const subject = await prepareSubject(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  const prepared = await prepareCompositions(project, {
    projectDir: opts.projectDir,
    ffmpeg,
    shapeFiles: shapes.files,
    sceneFiles: scene.files,
    stabilizeFiles: stabilize.files,
    inpaintFiles: inpaint.files,
    warpFiles: warp.files,
    subjectFiles: subject.files,
    modelFiles: models.files,
    particleFiles: particles.files,
    htmlFiles: html.files,
    ...(fonts.dir === null ? {} : { fontsDir: fonts.dir }),
    ...(proxies === null ? {} : { proxyFiles: proxies.files }),
    vfxPlugins,
    ...(kernels === null ? {} : { vfxKernelFiles: kernels.files }),
  });
  const sceneComps = await prepareScene3d(project, {
    projectDir: opts.projectDir,
    fps,
    ffmpeg,
    compFiles: prepared.files,
    window: artWindow,
  });
  const sceneFiles = { ...scene.files, ...sceneComps.files };
  /* Managed colour: stills are RGB PNGs, so the output transform ends in the PNG pixel format (16-bit when float). */
  const color = colorGradeSpec(project.color, true);
  const pixFmt = exportPixFmt('png', project.transparentBackground, colorFloat(project.color));
  const graph = compile(project, {
    projectDir: opts.projectDir,
    includeAudio: false,
    cubes,
    compFiles: prepared.files,
    clipCompFiles: prepared.clipCompFiles,
    shapeFiles: shapes.files,
    sceneFiles,
    stabilizeFiles: stabilize.files,
    inpaintFiles: inpaint.files,
    warpFiles: warp.files,
    subjectFiles: subject.files,
    modelFiles: models.files,
    particleFiles: particles.files,
    waveformFiles: waveforms.files,
    htmlFiles: html.files,
    ...(fonts.dir === null ? {} : { fontsDir: fonts.dir }),
    ...(proxies === null ? {} : { proxyFiles: proxies.files }),
    vfxPlugins,
    ...(kernels === null ? {} : { vfxKernelFiles: kernels.files }),
    ...(project.transparentBackground ? { alpha: true } : {}),
    ...(color === null ? {} : { color, pixFmt }),
    window: { start: at, duration: 1 / fps },
  });
  const seek = at - graph.windowStart;
  const captionsPath = join(opts.projectDir, '.xuemint', 'captions.ass');
  if (graph.ass !== null) {
    await mkdir(dirname(captionsPath), { recursive: true });
    await writeFile(captionsPath, graph.ass, 'utf8');
  }
  const extraCaptionPaths: string[] = [];
  for (const doc of graph.assExtras) {
    await mkdir(dirname(doc.path), { recursive: true });
    await writeFile(doc.path, doc.text, 'utf8');
    extraCaptionPaths.push(doc.path);
  }

  let graphScript: string | null = null;
  try {
    await writeCubes(graph.cubes);
    await mkdir(dirname(opts.outPath), { recursive: true });
    const filter =
      opts.width === undefined
        ? graph.filterComplex
        : `${graph.filterComplex};[vout]scale=${opts.width}:-2[vstill]`;
    const label = opts.width === undefined ? '[vout]' : '[vstill]';
    const script = await filterComplexArgs(filter, join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}.txt`));
    graphScript = script.script;
    await run(ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-y',
      ...graph.inputs,
      ...script.args,
      '-map',
      label,
      ...(seek > 0 ? ['-ss', String(seek)] : []),
      '-frames:v',
      '1',
      opts.outPath,
    ]);
    if (cacheKey !== null) await storeStill(opts.projectDir, cacheKey, opts.outPath).catch(() => undefined);
    return { outPath: opts.outPath };
  } catch (error) {
    await rm(opts.outPath, { force: true });
    throw error;
  } finally {
    if (graph.ass !== null) await rm(captionsPath, { force: true });
    for (const path of extraCaptionPaths) await rm(path, { force: true });
    if (graphScript !== null) await rm(graphScript, { force: true });
    await removeCubes(graph.cubes);
    await prepared.cleanup();
    await waveforms.cleanup();
    await stabilize.cleanup();
    await inpaint.cleanup();
    await warp.cleanup();
    await subject.cleanup();
    await fonts.cleanup();
    await kernels?.cleanup();
  }
}