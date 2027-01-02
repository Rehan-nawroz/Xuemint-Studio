import { spawn } from 'node:child_process';
import { access, copyFile, cp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import {
  XuemintError,
  alphaProblem,
  colorFloat,
  colorGradeSpec,
  colorOutputTags,
  colorProblem,
  exrBitDepthProblem,
  exrCompressionProblem,
  exportCropProblem,
  exportFormatProblem,
  exportFormatSpec,
  exportOutputFps,
  exportOutputSize,
  exportPixFmt,
  exportResizeProblem,
  fieldOrderProblem,
  isNeutralColor,
  masteringProblem,
  pulldownActive,
  pulldownProblem,
  renderWorkersProblem,
  resolveAlpha,
  resolveExportFormat,
  resolveMastering,
  resolveSampleRate,
  sampleRateProblem,
  x265HdrParams,
  type ColorSettings,
  type Compressor,
  type ExrBitDepth,
  type ExrCompression,
  type ExportCrop,
  type ExportFormat,
  type ExportResize,
  type FilmRange,
  type Project,
  type PulldownCadence,
} from '@xuemint/schema';
import { resolveFfmpeg } from './ffmpeg.js';
import { gpuCompositingProblem, probeGpu, renderGpu } from './gpu.js';
import { argsForEncoder, resolveEncoder, type EncoderChoice } from './encoder.js';
import { compile, type AudioMaster, type CompiledRender } from './filtergraph.js';
import { prepareCompositions } from './compositions.js';
import { lookupRender, renderCacheKey, storeRender } from './cache.js';
import { audioPass, fieldArgs, hlsOutputArgs, mezzaninePixFmt, muxArgs, planChunks, writeConcatList, type ChunkPlan, type FieldOrder } from './mfr.js';
export { fieldArgs, hlsOutputArgs, type FieldOrder } from './mfr.js';
import { prepareProxies } from './proxy.js';
import { assertPluginVfx, hasKernelVfx, prepareVfxKernels, type VfxPluginRegistry } from './vfx-plugin.js';
import { prepareModels } from './model-art.js';
import { prepareParticles } from './particle-art.js';
import { prepareWaveforms } from './waveform-art.js';
import { prepareHtml } from './html-art.js';
import { prepareShapes } from './shape-art.js';
import { prepareScene3d } from './scene3d.js';
import { prepareInpaint } from './inpaint.js';
import { prepareWarp } from './warp.js';
import { prepareStabilize } from './stabilize.js';
import { prepareSubject } from './subject.js';
import { prepareFonts } from './font-art.js';
import { removeDir } from './art-cache.js';
import { filterComplexArgs } from './filter-script.js';
import { readImportedCubes, removeCubes, writeCubes } from './imported-cubes.js';
import { AUDIO_BITRATE, planMaster } from './master.js';
import { presetCanvas, type PresetName } from './presets.js';
import { appendRenderLog, renderLogEvent } from './render-log.js';
import { filmLength } from './timeline-duration.js';

/**
 * One progress line forwarded from ffmpeg while the output is still being written.
 * `frame` is the number of output frames encoded so far; `outTime` is the output timestamp in
 * seconds measured from the start of the exported span (0 is the first frame of a full render or
 * of `range.start`, so a full render ends with `outTime` near the film duration).
 */
export type RenderProgress = { frame: number; outTime: number };

/**
 * Everything renderProject accepts. Only `projectDir` and `outPath` are required; the rest tune
 * the canvas, mastering, encoder and observation of the render.
 */
export type RenderOptions = {
  /** The project directory that holds project.json, assets/, luts/, fonts/ and .xuemint/. */
  projectDir: string;
  /**
   * Destination: an mp4/mov file, or a folder of PNG frames when `format` is `png`. Work goes to
   * `<outPath>.part` and is renamed into place only on success.
   */
  outPath: string;
  /** Target canvas preset (PRESETS); omitted, the project's own width/height/fps is used. */
  preset?: PresetName;
  /** Delivery format: H.264 MP4 (default), H.265 MP4, ProRes MOV, ProRes 4444 MOV, DNxHR MOV, WebM VP9 or a PNG frame sequence. */
  format?: ExportFormat;
  /**
   * Write an alpha channel: the base plate turns transparent and the output uses the format's
   * alpha pixel format (ProRes 4444 yuva444p10le, WebM VP9 yuva420p, PNG rgba). Defaults to the
   * project's `transparentBackground` when the format can carry alpha; refused on formats without
   * alpha (h264, h265, prores, dnxhr).
   */
  alpha?: boolean;
  /* Integrated loudness target in LUFS, -70..0; values above -5 are mastered by our own stage. */
  loudness?: number;
  /* True-peak ceiling in dBTP, -9..+6; above 0 requests a hard-clipped master, defaults to -1.5 when loudness, loudness range or master gain is set. */
  truePeak?: number;
  /* Final trim in dB, -40..+24, applied on top of the loudness target before the limiter. */
  masterGain?: number;
  /* Output audio sample rate in Hz: 44100, 48000 (default) or 96000. */
  sampleRate?: number;
  /* Long-term loudness range (LRA) target in LU, 0..30; shapes the dynamics before the gain. */
  loudnessRange?: number;
  /* Master-bus compressor on the finished mix before the gain and limiter (A18). */
  compressor?: Compressor | null;
  ffmpegPath?: string;
  /** A development override; packaged builds choose a platform encoder instead. */
  encoder?: string;
  /**
   * Called as ffmpeg reports progress, typically many times per second per output frame:
   * `(progress: RenderProgress) => void` with `progress.frame` and `progress.outTime`.
   */
  onProgress?: (progress: RenderProgress) => void;
  /** Abort the render; the partial file is removed and the promise rejects with RENDER_FAILED. */
  signal?: AbortSignal;
  /** Export only this half-open span [start, end) in seconds; the graph is windowed so it seeks to the span instead of rendering from frame 0. */
  range?: FilmRange;
  /** Use proxy media for video assets (A44); defaults to the project's `proxies` flag. */
  proxies?: boolean;
  /** Reuse and fill the render cache under `.xuemint/cache/` (A44); off by default in the library, on in the Studio, MCP and CLI. */
  cache?: boolean;
  /** Parallel frame workers, 1..8 (default 1): Multi-Frame Rendering splits the span into chunks and joins them (A44). */
  workers?: number;
  /** Available VFX plug-in contributions keyed by pluginId/effectId (A45); clips reference them through pluginEffects. */
  vfxPlugins?: VfxPluginRegistry;
  /** Decode video inputs with the platform hardware decoder when available (`-hwaccel auto`); also enabled by XUEMINT_HWACCEL=1. */
  hwaccel?: boolean;
  /** Field rendering: 'upper' (top field first) or 'lower' (bottom field first) writes interlaced output; 'progressive' (default) leaves it alone. */
  fields?: FieldOrder;
  /**
   * 3:2 pulldown (telecine) woven with field rendering: 'wwssw' (FFmpeg pattern 23) or 'wssww'
   * (pattern 32) turns film frames into fields at 5/4 the film frame rate (24 → 30 fps); 'off'
   * (default) leaves the rate alone. Needs `fields` upper or lower and one render worker.
   */
  pulldown?: PulldownCadence;
  /** Output Module ▸ Crop: keep only this pixel rectangle of the rendered canvas before resize. */
  crop?: ExportCrop;
  /** Output Module ▸ Resize: scale the (cropped) picture to this pixel size; low quality is bilinear, high (default) bicubic. */
  resize?: ExportResize;
  /** OpenEXR sequence compression: none, rle, zip1 or zip16 (default). Ignored by other formats. */
  exrCompression?: ExrCompression;
  /** OpenEXR sequence sample depth: 'float' (default, 32-bit) or 'half' (16-bit). Ignored by other formats. */
  exrBitDepth?: ExrBitDepth;
  /** Run a command after a successful render (for example an upload or notification script); a non-zero exit fails the render. */
  postRender?: PostRenderAction;
  /** Append JSON-line render events (start, done, error) to this file. */
  logPath?: string;
  /** Composite flat 2D video/image layers on the GPU through FFmpeg's Vulkan filters (BM6); projects with text, effects, grading, masks, transitions, 3D or audio fall back to the CPU graph. */
  gpu?: boolean;
};

/** A command to run after a successful render. */
export type PostRenderAction = { command: string; args?: string[] };

/** Run a post-render action; resolves on exit code 0 and rejects with RENDER_FAILED otherwise. */
export function runPostRender(action: PostRenderAction, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(action.command, action.args ?? [], { stdio: ['ignore', 'ignore', 'pipe'], env });
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      reject(new XuemintError('RENDER_FAILED', `Post-render action "${action.command}" could not start: ${String(error)}`, {}));
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        reject(
          new XuemintError(
            'RENDER_FAILED',
            `Post-render action "${action.command}" failed with code ${String(code)}: ${err.trim().split(/\r?\n/).slice(-4).join(' ')}`,
            { code },
          ),
        );
      }
    });
  });
}

/**
 * What renderProject resolves with once the output is in place: its path (the video file, or the
 * folder of numbered PNG frames for the `png` format), the rendered span length in seconds
 * (`range.end - range.start` when `range` is set, otherwise the film duration) and the frame count
 * for that span.
 */
export type RenderResult = { outPath: string; duration: number; frames: number; cached?: boolean };

const STDERR_LINES = 20;

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function buildArgs(
  graph: CompiledRender,
  filterArgs: string[],
  duration: number,
  outPath: string,
  codec: EncoderChoice,
  format: ExportFormat,
  start = 0,
  sampleRate = 48000,
  alpha = false,
  color: ColorSettings,
  fields?: FieldOrder,
  outFps = graph.fps,
): string[] {
  const spec = exportFormatSpec(format);
  const float = colorFloat(color);
  const x265 = format === 'h265' && codec.encoder === 'libx265' ? x265HdrParams(color) : null;
  const hasAudio = graph.audioLabel !== null && spec.audio !== 'none';
  /* Formats with no audio stream (GIF, image sequences) drop the audio map from the graph. */
  const maps = graph.audioLabel !== null && spec.audio === 'none' ? graph.maps.slice(0, -2) : graph.maps;
  const audioArgs = !hasAudio
    ? []
    : spec.audio === 'aac'
      ? ['-c:a', 'aac', '-b:a', AUDIO_BITRATE, '-ar', num(sampleRate)]
      : spec.audio === 'opus'
        ? ['-c:a', 'libopus', '-b:a', '128k', '-ar', '48000']
        : ['-c:a', 'pcm_s16le', '-ar', num(sampleRate)];
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    ...graph.inputs,
    ...filterArgs,
    ...maps,
    ...(start > 0 ? ['-ss', num(start)] : []),
    '-t',
    num(duration),
    '-r',
    num(outFps),
    '-c:v',
    codec.encoder,
    '-pix_fmt',
    exportPixFmt(format, alpha, float),
    ...codec.args,
    ...(format === 'h265' ? ['-tag:v', 'hvc1'] : []),
    ...(format === 'av1' ? ['-tag:v', 'av01'] : []),
    ...(x265 === null ? [] : ['-x265-params', x265]),
    ...(isNeutralColor(color) ? [] : colorOutputTags(color)),
    ...audioArgs,
    ...(spec.muxer === 'mp4' || spec.muxer === 'mov' ? ['-movflags', '+faststart'] : []),
    ...(spec.muxer === 'hls' ? hlsOutputArgs(outPath) : []),
    ...fieldArgs(fields, codec.encoder),
    /* The work file ends in `.part`, so the muxer has to be named. */
    '-f',
    spec.muxer,
    outPath,
  ];
}

type RunOptions = { onProgress?: (progress: RenderProgress) => void; signal?: AbortSignal };

function cancelled(): XuemintError {
  return new XuemintError('RENDER_FAILED', 'Render cancelled.', { cancelled: true });
}

const RETRYABLE_FS = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Rename on Windows can transiently fail while a just-exited ffmpeg still releases its handle. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  let last: unknown;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      last = error;
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!RETRYABLE_FS.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
    }
  }
  throw last;
}

/**
 * Spawn ffmpeg and stream its progress. Only the last 20 stderr lines are kept: they are what a
 * person needs to see, and the first hundred are noise.
 */
function runFfmpeg(bin: string, args: string[], opts: RunOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(cancelled());
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const onAbort = (): void => {
      child.kill();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const stderr: string[] = [];
    let progress = '';
    let stderrRest = '';
    let frame = 0;
    let outTime = 0;

    const remember = (line: string): void => {
      if (line.trim() === '') return;
      stderr.push(line);
      if (stderr.length > STDERR_LINES) stderr.shift();
    };

    child.stdout.on('data', (chunk: Buffer) => {
      progress += chunk.toString('utf8');
      const lines = progress.split(/\r?\n/);
      progress = lines.pop() ?? '';
      for (const line of lines) {
        const separator = line.indexOf('=');
        if (separator < 0) continue;
        const key = line.slice(0, separator);
        const value = line.slice(separator + 1);
        if (key === 'frame') frame = Number(value) || frame;
        /* ffmpeg writes microseconds into both of these. */
        else if (key === 'out_time_us' || key === 'out_time_ms') outTime = (Number(value) || 0) / 1_000_000;
        else continue;
        opts.onProgress?.({ frame, outTime });
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = stderrRest + chunk.toString('utf8');
      const lines = text.split(/\r?\n/);
      stderrRest = lines.pop() ?? '';
      lines.forEach(remember);
    });

    child.on('error', (error) =>
      reject(new XuemintError('FFMPEG_MISSING', `Could not start ffmpeg at "${bin}".`, { bin, cause: String(error) })),
    );

    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      remember(stderrRest);
      if (opts.signal?.aborted) reject(cancelled());
      else if (code === 0) resolve();
      else
        reject(
          new XuemintError('RENDER_FAILED', `ffmpeg exited with code ${code}.`, {
            exitCode: code,
            stderr: stderr.join('\n'),
          }),
        );
    });
  });
}

/** Every asset a clip points at has to be readable before ffmpeg is given the graph. */
async function assertAssetsReadable(project: Project, projectDir: string): Promise<void> {
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const used = new Set(
    project.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)).filter((id): id is string => id !== null),
  );
  for (const assetId of used) {
    const asset = assets.get(assetId);
    if (!asset) {
      throw new XuemintError('ASSET_UNREADABLE', `A clip points at asset ${assetId}, which this project does not have.`, { assetId });
    }
    const path = isAbsolute(asset.path) ? asset.path : join(projectDir, asset.path);
    try {
      await access(path, constants.R_OK);
    } catch {
      throw new XuemintError('ASSET_UNREADABLE', `Asset ${assetId} is missing or unreadable at ${path}.`, { assetId, path });
    }
  }
}

/**
 * Render the project in the chosen delivery `format` (H.264 MP4 by default; also H.265 MP4,
 * ProRes MOV, DNxHR MOV and a PNG image-sequence folder). The output appears only when the whole
 * render succeeded: work goes to `<outPath>.part` (for a sequence, `<outPath>.part/frame-NNNNNN.png`,
 * swapped into `<outPath>/` on success), and the caption document is removed either way. The `png`
 * format writes video frames only and skips loudness mastering.
 *
 * @param project The parsed project document (tracks, clips, assets, grade, luts...).
 * @param opts Options: `projectDir` + `outPath`, optional `format`, `preset`, mastering (`loudness`,
 *   `truePeak`, `masterGain`), output `sampleRate`, `range`, `onProgress` and `signal`. `onProgress` receives
 *   `{ frame, outTime }` each time ffmpeg prints progress (see {@link RenderProgress}).
 * @returns {@link RenderResult}: the final `outPath`, rendered `duration` in seconds and `frames`.
 * @throws XuemintError with code `INVALID_ARGS` for bad ranges/mastering/formats, `ASSET_UNREADABLE`
 *   for missing media, `ENCODER_MISSING` when no encoder for the format exists or a forced encoder
 *   cannot open, `FFMPEG_MISSING` when ffmpeg is not found, and `RENDER_FAILED` for ffmpeg errors or
 *   cancellation.
 */
export async function renderProject(project: Project, opts: RenderOptions): Promise<RenderResult> {
  const startedAt = Date.now();
  if (opts.signal?.aborted) throw cancelled();
  const formatError = exportFormatProblem(opts.format);
  if (formatError !== null) throw new XuemintError('INVALID_ARGS', formatError, { format: opts.format });
  const format = resolveExportFormat(opts.format);
  const spec = exportFormatSpec(format);
  const alphaError = alphaProblem(format, opts.alpha);
  if (alphaError !== null) throw new XuemintError('INVALID_ARGS', alphaError, { format, alpha: opts.alpha });
  const alpha = resolveAlpha(format, opts.alpha, project.transparentBackground);
  const colorError = colorProblem(project.color, format);
  if (colorError !== null) throw new XuemintError('INVALID_ARGS', colorError, { format, color: project.color });
  const float = colorFloat(project.color);
  const color = colorGradeSpec(project.color, spec.sequence);
  const pixFmt = exportPixFmt(format, alpha, float);
  const workersError = renderWorkersProblem(opts.workers);
  if (workersError !== null) throw new XuemintError('INVALID_ARGS', workersError, { workers: opts.workers });
  const workers = opts.workers ?? 1;
  const fieldsError = fieldOrderProblem(opts.fields);
  if (fieldsError !== null) throw new XuemintError('INVALID_ARGS', fieldsError, { fields: opts.fields });
  const pulldownError = pulldownProblem(opts.pulldown, opts.fields);
  if (pulldownError !== null) throw new XuemintError('INVALID_ARGS', pulldownError, { pulldown: opts.pulldown, fields: opts.fields });
  const pulldown = pulldownActive(opts.pulldown, opts.fields);
  if (pulldown && workers > 1) {
    throw new XuemintError('INVALID_ARGS', '3:2 pulldown renders with one worker: set workers to 1.', { workers, pulldown: opts.pulldown });
  }
  const exrCompressionError = exrCompressionProblem(opts.exrCompression);
  if (exrCompressionError !== null) throw new XuemintError('INVALID_ARGS', exrCompressionError, { exrCompression: opts.exrCompression });
  const exrBitDepthError = exrBitDepthProblem(opts.exrBitDepth);
  if (exrBitDepthError !== null) throw new XuemintError('INVALID_ARGS', exrBitDepthError, { exrBitDepth: opts.exrBitDepth });
  const film = filmLength(project);
  const range = opts.range;
  if (range !== undefined) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.start < 0 || range.end <= range.start) {
      throw new XuemintError('INVALID_ARGS', 'A render range needs a finite start and an end after it.', { range });
    }
    if (range.end > film.duration + 1e-6) {
      throw new XuemintError('INVALID_ARGS', `The render range ends at ${range.end}s but the film is ${film.duration}s long.`, {
        range,
        duration: film.duration,
      });
    }
  }
  const masteringInput = {
    loudness: opts.loudness,
    truePeak: opts.truePeak,
    masterGain: opts.masterGain,
    loudnessRange: opts.loudnessRange,
    compressor: opts.compressor,
  };
  const problem = masteringProblem(masteringInput);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, masteringInput);
  const rateProblem = sampleRateProblem(opts.sampleRate);
  if (rateProblem !== null) throw new XuemintError('INVALID_ARGS', rateProblem, { sampleRate: opts.sampleRate });
  const mastering = resolveMastering(masteringInput);
  const sampleRate = resolveSampleRate(opts.sampleRate);
  const start = range?.start ?? 0;
  const duration = range === undefined ? film.duration : range.end - range.start;
  const outFps = exportOutputFps(project.fps, opts.pulldown, opts.fields);
  const frames = range === undefined && !pulldown ? film.frames : Math.max(1, Math.round(duration * outFps));
  const size = opts.preset === undefined ? null : presetCanvas(project, opts.preset);
  const canvas = size ?? { width: project.width, height: project.height };
  const cropError = exportCropProblem(opts.crop, canvas);
  if (cropError !== null) throw new XuemintError('INVALID_ARGS', cropError, { crop: opts.crop, canvas });
  const resizeError = exportResizeProblem(opts.resize, format);
  if (resizeError !== null) throw new XuemintError('INVALID_ARGS', resizeError, { resize: opts.resize, format });
  await assertAssetsReadable(project, opts.projectDir);
  const ffmpeg = opts.ffmpegPath ?? (await resolveFfmpeg()).ffmpeg;
  if (
    opts.gpu === true &&
    opts.range === undefined &&
    opts.fields === undefined &&
    !pulldown &&
    opts.crop === undefined &&
    opts.resize === undefined &&
    (opts.workers ?? 1) === 1 &&
    gpuCompositingProblem(project) === null
  ) {
    const caps = await probeGpu(ffmpeg);
    if (caps.compositing) {
      const rendered = await renderGpu(project, {
        projectDir: opts.projectDir,
        outPath: opts.outPath,
        ...(opts.format === undefined ? {} : { format: opts.format }),
        ...(opts.alpha === undefined ? {} : { alpha: opts.alpha }),
        ffmpegPath: ffmpeg,
        caps,
      });
      return { outPath: rendered.outPath, duration: rendered.duration, frames: rendered.frames };
    }
  }
  /* VFX plug-in host (A45): every plugin effect a clip references must resolve before any work starts. */
  const vfxPlugins = opts.vfxPlugins ?? {};
  assertPluginVfx(project, vfxPlugins);
  const kernels = hasKernelVfx(project, vfxPlugins)
    ? await prepareVfxKernels(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg, vfxPlugins })
    : null;
  const resolvedCodec = opts.encoder === undefined
    ? await resolveEncoder(ffmpeg, undefined, format, alpha, float)
    : { encoder: opts.encoder, args: argsForEncoder(opts.encoder, format, alpha) };
  const codec = format === 'exr'
    ? {
        ...resolvedCodec,
        args: argsForEncoder(resolvedCodec.encoder, format, alpha, {
          ...(opts.exrCompression === undefined ? {} : { compression: opts.exrCompression }),
          ...(opts.exrBitDepth === undefined ? {} : { bitDepth: opts.exrBitDepth }),
        }),
      }
    : resolvedCodec;
  if (opts.logPath !== undefined) {
    const outputSize = exportOutputSize(canvas, opts.crop, opts.resize);
    await appendRenderLog(
      opts.logPath,
      renderLogEvent('start', {
        outPath: opts.outPath,
        format,
        preset: opts.preset ?? null,
        workers,
        width: outputSize.width,
        height: outputSize.height,
        fps: outFps,
        encoder: codec.encoder,
        pixFmt,
        alpha,
        sampleRate,
        ...(opts.fields === undefined ? {} : { fields: opts.fields }),
        ...(opts.pulldown === undefined ? {} : { pulldown: opts.pulldown }),
        ...(opts.crop === undefined ? {} : { crop: opts.crop }),
        ...(opts.resize === undefined ? {} : { resize: opts.resize }),
        ...(opts.exrCompression === undefined ? {} : { exrCompression: opts.exrCompression }),
        ...(opts.exrBitDepth === undefined ? {} : { exrBitDepth: opts.exrBitDepth }),
      }),
    ).catch(() => undefined);
  }
  /* Proxy media (A44): the project flag or an explicit option swaps video inputs for low-res copies. */
  const useProxies = project.proxies || opts.proxies === true;
  const proxies = useProxies
    ? await prepareProxies(project, { projectDir: opts.projectDir, ffmpeg, ...(opts.signal === undefined ? {} : { signal: opts.signal }) })
    : null;
  /* Render cache (A44): a content hash of the film, its media and these options names the output. */
  const cacheKey = opts.cache === true && format !== 'hls'
    ? await renderCacheKey(project, opts.projectDir, {
        format,
        alpha,
        ...(opts.preset === undefined ? {} : { preset: opts.preset }),
        ...(range === undefined ? {} : { range }),
        ...(opts.loudness === undefined ? {} : { loudness: opts.loudness }),
        ...(opts.truePeak === undefined ? {} : { truePeak: opts.truePeak }),
        ...(opts.masterGain === undefined ? {} : { masterGain: opts.masterGain }),
        ...(opts.loudnessRange === undefined ? {} : { loudnessRange: opts.loudnessRange }),
        sampleRate,
        encoder: codec.encoder,
        proxies: useProxies,
        vfx: vfxPlugins,
        ...(opts.fields === undefined ? {} : { fields: opts.fields }),
        ...(opts.pulldown === undefined ? {} : { pulldown: opts.pulldown }),
        ...(opts.crop === undefined ? {} : { crop: opts.crop }),
        ...(opts.resize === undefined ? {} : { resize: opts.resize }),
        ...(opts.exrCompression === undefined ? {} : { exrCompression: opts.exrCompression }),
        ...(opts.exrBitDepth === undefined ? {} : { exrBitDepth: opts.exrBitDepth }),
      })
    : null;
  if (cacheKey !== null) {
    const hit = await lookupRender(opts.projectDir, cacheKey, spec.sequence);
    if (hit !== null) {
      await mkdir(dirname(opts.outPath), { recursive: true });
      if (spec.sequence) {
        await rm(opts.outPath, { recursive: true, force: true });
        await cp(hit.path, opts.outPath, { recursive: true });
      } else {
        await copyFile(hit.path, opts.outPath);
      }
      opts.onProgress?.({ frame: frames, outTime: duration });
      if (opts.logPath !== undefined) {
        await appendRenderLog(
          opts.logPath,
          renderLogEvent('done', { outPath: opts.outPath, format, frames, duration, cached: true, elapsedMs: Date.now() - startedAt }),
        ).catch(() => undefined);
      }
      return { outPath: opts.outPath, duration, frames, cached: true };
    }
  }
  /* Shape layers rasterise to PNGs first: the graph reads them like media, so every clip feature
     applies, and compositions holding shape clips can render to their mezzanines. */
  const artWindow = { start, duration };
  const shapes = await prepareShapes(project, { projectDir: opts.projectDir, fps: project.fps, window: artWindow });
  /* 3D model layers rasterise to PNGs first, like shape layers. */
  const models = await prepareModels(project, { projectDir: opts.projectDir, fps: project.fps, window: artWindow });
  /* Particle layers rasterise to PNGs first, like shape layers. */
  const particles = await prepareParticles(project, { projectDir: opts.projectDir, fps: project.fps, window: artWindow, ffmpeg });
  /* Audio-reactive waveform layers rasterise to PNG sequences from stored audio energy. */
  const waveforms = await prepareWaveforms(project, { projectDir: opts.projectDir, fps: project.fps, window: artWindow });
  /* HTML/WebGL layers capture to PNG sequences in headless Chrome, like shape layers. */
  const html = await prepareHtml(project, { projectDir: opts.projectDir, fps: project.fps, window: artWindow });
  /* Variable fonts are instanced to static TTFs and bundled fonts copied into one fonts directory. */
  const fonts = await prepareFonts(project, { projectDir: opts.projectDir });
  /* 3D-projected clips warp to canvas-sized PNG sequences before the graph reads them. */
  const scene = await prepareScene3d(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg, window: artWindow });
  /* Stabilised clips warp through their correction path to canvas-sized PNG sequences. */
  const stabilize = await prepareStabilize(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  /* Content-aware filled clips bake their inpaint masks into canvas-sized PNG sequences. */
  const inpaint = await prepareInpaint(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  /* Warped clips bake their pins, mesh and liquify strokes into canvas-sized PNG sequences. */
  const warp = await prepareWarp(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  /* Isolated clips segment into mask PNG sequences the graph multiplies into their alpha. */
  const subject = await prepareSubject(project, { projectDir: opts.projectDir, fps: project.fps, ffmpeg });
  /* Every referenced composition renders to a lossless mezzanine first; the graph then treats
     each comp clip as ordinary media, so grade, masks, motion, speed and transitions all apply. */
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
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
  });
  /* Composition clips with their own depth or tilt warp from their rendered mezzanines. */
  const sceneComps = await prepareScene3d(project, {
    projectDir: opts.projectDir,
    fps: project.fps,
    ffmpeg,
    compFiles: prepared.files,
    window: artWindow,
  });
  const sceneFiles = { ...scene.files, ...sceneComps.files };
  /* Mastering measures the raw mix before the final graph is compiled, so the limiter ceiling
     already accounts for inter-sample overshoot and the gain for the limiter's effect. PNG
     sequences carry no audio, so there is nothing to master or measure. */
  const plan = spec.sequence
    ? null
    : await planMaster(mastering, {
        project,
        projectDir: opts.projectDir,
        ffmpeg,
        start,
        duration,
        sampleRate,
        signal: opts.signal,
        compFiles: prepared.files,
      });
  const master: AudioMaster | undefined =
    plan === null
      ? undefined
      : {
          gainDb: plan.gainDb,
          ceiling: plan.ceiling,
          ...(plan.mode === 'clip' ? { mode: 'clip' as const } : {}),
          ...(plan.range === null ? {} : { range: plan.range }),
          ...(plan.compressor === null ? {} : { compressor: plan.compressor }),
        };
  const importedCubes = await readImportedCubes(project, opts.projectDir);
  const graph = compile(project, {
    projectDir: opts.projectDir,
    ...(master === undefined ? {} : { master }),
    ...(size === null ? {} : { width: size.width, height: size.height }),
    sampleRate,
    cubes: importedCubes,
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
    ...(range === undefined ? {} : { window: { start, duration } }),
    ...(opts.hwaccel === true || process.env.XUEMINT_HWACCEL === '1' ? { hwaccel: true } : {}),
    ...(spec.sequence || spec.audio === 'none' ? { includeAudio: false } : {}),
    ...(alpha ? { alpha: true } : {}),
    ...(color === null ? {} : { color, pixFmt }),
    ...(opts.crop === undefined ? {} : { crop: opts.crop }),
    ...(opts.resize === undefined ? {} : { resize: opts.resize }),
    ...(opts.pulldown === undefined ? {} : { pulldown: opts.pulldown }),
    ...(opts.fields === undefined ? {} : { fields: opts.fields }),
  });
  /* A windowed graph starts at graph.windowStart (which may include a short preroll), so the
     output seek is the distance from that start to the requested range start. */
  const seek = start - graph.windowStart;

  const captionsPath = join(opts.projectDir, '.xuemint', 'captions.ass');
  const captions = graph.ass;
  const extraCaptionPaths: string[] = [];
  if (workers === 1) {
    if (captions !== null) {
      await mkdir(dirname(captionsPath), { recursive: true });
      await writeFile(captionsPath, captions, 'utf8');
    }
    for (const doc of graph.assExtras) {
      await mkdir(dirname(doc.path), { recursive: true });
      await writeFile(doc.path, doc.text, 'utf8');
      extraCaptionPaths.push(doc.path);
    }
  }

  const partPath = `${opts.outPath}.part`;
  let graphScript: string | null = null;

  /* Multi-Frame Rendering (A44): split the span into frame-aligned chunks, render each chunk's
     windowed graph in parallel to a lossless FFV1 mezzanine (or straight into the PNG folder),
     encode the mastered audio once, then join the chunks and encode the delivery file. */
  async function runParallel(): Promise<void> {
    const chunks = planChunks(start, duration, frames, project.fps, workers);
    const tempDir = join(opts.projectDir, '.xuemint', `mfr-${process.pid}-${Date.now()}`);
    await mkdir(tempDir, { recursive: true });
    const mezz = mezzaninePixFmt(pixFmt);
    let reported = 0;
    const report = (frame: number): void => {
      const clamped = Math.max(reported, Math.min(frames, Math.round(frame)));
      reported = clamped;
      opts.onProgress?.({ frame: clamped, outTime: clamped / project.fps });
    };
    /* One failed or cancelled chunk aborts its siblings before the temp folder is removed, so a
       lingering ffmpeg never makes Windows cleanup throw EBUSY over the real render error. */
    const chunkAbort = new AbortController();
    const abortChunks = (): void => {
      if (!chunkAbort.signal.aborted) chunkAbort.abort();
    };
    if (opts.signal?.aborted) abortChunks();
    else opts.signal?.addEventListener('abort', abortChunks, { once: true });
    let chunkFailure: unknown;
    try {
      if (spec.sequence) await mkdir(partPath, { recursive: true });
      const targets: string[] = [];
      let doneFrames = 0;
      const renderChunk = async (chunk: ChunkPlan): Promise<void> => {
        const tag = `-chunk-${chunk.index}`;
        const target = spec.sequence ? join(partPath, `frame-%06d${spec.frameExtension}`) : join(tempDir, `chunk-${chunk.index}.mkv`);
        if (!spec.sequence) targets[chunk.index] = target;
        const chunkGraph = compile(project, {
          projectDir: opts.projectDir,
          ...(master === undefined ? {} : { master }),
          ...(size === null ? {} : { width: size.width, height: size.height }),
          sampleRate,
          cubes: importedCubes,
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
          captionsTag: tag,
          window: { start: chunk.start, duration: chunk.duration },
          includeAudio: false,
          ...(alpha ? { alpha: true } : {}),
          ...(color === null ? {} : { color, pixFmt: mezz }),
          ...(opts.crop === undefined ? {} : { crop: opts.crop }),
          ...(opts.resize === undefined ? {} : { resize: opts.resize }),
        });
        const chunkSeek = chunk.start - chunkGraph.windowStart;
        const chunkCaptions = join(opts.projectDir, '.xuemint', `captions${tag}.ass`);
        const extraPaths: string[] = [];
        if (chunkGraph.ass !== null) {
          await mkdir(dirname(chunkCaptions), { recursive: true });
          await writeFile(chunkCaptions, chunkGraph.ass, 'utf8');
        }
        for (const doc of chunkGraph.assExtras) {
          await mkdir(dirname(doc.path), { recursive: true });
          await writeFile(doc.path, doc.text, 'utf8');
          extraPaths.push(doc.path);
        }
        let scriptPath: string | null = null;
        try {
          const filter = await filterComplexArgs(
            chunkGraph.filterComplex,
            join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}${tag}.txt`),
          );
          scriptPath = filter.script;
          const args = [
            '-hide_banner',
            '-loglevel',
            'error',
            '-nostats',
            '-progress',
            'pipe:1',
            '-y',
            ...chunkGraph.inputs,
            ...filter.args,
            ...chunkGraph.maps,
            ...(chunkSeek > 0 ? ['-ss', num(chunkSeek)] : []),
            '-t',
            num(chunk.duration),
            '-r',
            num(chunkGraph.fps),
            ...(spec.sequence
              ? ['-start_number', String(chunk.firstFrame + 1), '-f', 'image2', target]
              : ['-c:v', 'ffv1', '-pix_fmt', mezz, '-f', 'matroska', `${target}.part`]),
          ];
          await runFfmpeg(ffmpeg, args, {
            signal: chunkAbort.signal,
            onProgress: (step) => report(Math.min(frames, doneFrames + step.frame) * 0.5),
          });
          if (!spec.sequence) await renameWithRetry(`${target}.part`, target);
        } finally {
          if (chunkGraph.ass !== null) await rm(chunkCaptions, { force: true });
          for (const path of extraPaths) await rm(path, { force: true });
          if (scriptPath !== null) await rm(scriptPath, { force: true });
        }
      };
      let nextChunk = 0;
      const runners = Array.from({ length: Math.min(workers, chunks.length) }, async () => {
        for (;;) {
          if (chunkAbort.signal.aborted) return;
          const chunk = chunks[nextChunk];
          nextChunk += 1;
          if (chunk === undefined) return;
          try {
            await renderChunk(chunk);
          } catch (error) {
            if (chunkFailure === undefined) chunkFailure = error;
            abortChunks();
            throw error;
          }
          doneFrames += chunk.frames;
        }
      });
      await Promise.allSettled(runners);
      if (chunkFailure !== undefined) throw chunkFailure;
      if (chunkAbort.signal.aborted) throw cancelled();
      if (!spec.sequence) {
        let audioPath: string | null = null;
        const pass = audioPass(format, sampleRate);
        if (pass !== null) {
          const audioGraph = compile(project, {
            projectDir: opts.projectDir,
            audioOnly: true,
            ...(master === undefined ? {} : { master }),
            sampleRate,
            compFiles: prepared.files,
            clipCompFiles: prepared.clipCompFiles,
            window: { start, duration },
          });
          if (audioGraph.audioLabel !== null) {
            audioPath = join(tempDir, `audio${pass.extension}`);
            const audioSeek = start - audioGraph.windowStart;
            const filter = await filterComplexArgs(
              audioGraph.filterComplex,
              join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}-audio.txt`),
            );
            try {
              await runFfmpeg(
                ffmpeg,
                [
                  '-hide_banner',
                  '-loglevel',
                  'error',
                  '-nostats',
                  '-y',
                  ...audioGraph.inputs,
                  ...filter.args,
                  ...audioGraph.maps,
                  ...(audioSeek > 0 ? ['-ss', num(audioSeek)] : []),
                  '-t',
                  num(duration),
                  '-vn',
                  ...pass.args,
                  audioPath,
                ],
                { signal: chunkAbort.signal },
              );
            } finally {
              if (filter.script !== null) await rm(filter.script, { force: true });
            }
          }
        }
        const listPath = join(tempDir, 'chunks.txt');
        await writeConcatList(listPath, targets);
        await runFfmpeg(
          ffmpeg,
          muxArgs({
            listPath,
            audioPath,
            outPath: partPath,
            codec,
            format,
            alpha,
            float,
            color: project.color,
            duration,
            fps: outFps,
            ...(opts.fields === undefined ? {} : { fields: opts.fields }),
          }),
          {
            signal: chunkAbort.signal,
            onProgress: (step) => report(frames * 0.5 + frames * 0.5 * Math.min(1, step.frame / Math.max(1, frames))),
          },
        );
      }
    } finally {
      opts.signal?.removeEventListener('abort', abortChunks);
      await removeDir(tempDir).catch(() => undefined);
    }
  }

  try {
    await writeCubes(graph.cubes);
    await mkdir(dirname(opts.outPath), { recursive: true });
    if (workers > 1) {
      await runParallel();
    } else {
      if (spec.sequence) await mkdir(partPath, { recursive: true });
      const filter = await filterComplexArgs(
        graph.filterComplex,
        join(opts.projectDir, '.xuemint', `filter-graph-${process.pid}.txt`),
      );
      graphScript = filter.script;
      const target = spec.sequence ? join(partPath, `frame-%06d${spec.frameExtension}`) : partPath;
      await runFfmpeg(
        ffmpeg,
        buildArgs(graph, filter.args, duration, target, codec, format, seek, sampleRate, alpha, project.color, opts.fields, outFps),
        { onProgress: opts.onProgress, signal: opts.signal },
      );
    }
    if (spec.sequence) await rm(opts.outPath, { recursive: true, force: true });
    await renameWithRetry(partPath, opts.outPath);
    if (cacheKey !== null) await storeRender(opts.projectDir, cacheKey, opts.outPath, spec.sequence).catch(() => undefined);
    if (opts.postRender !== undefined) await runPostRender(opts.postRender);
    if (opts.logPath !== undefined) {
      await appendRenderLog(
        opts.logPath,
        renderLogEvent('done', { outPath: opts.outPath, format, frames, duration, elapsedMs: Date.now() - startedAt }),
      ).catch(() => undefined);
    }
    return { outPath: opts.outPath, duration, frames };
  } catch (error) {
    await removeDir(partPath).catch(() => undefined);
    if (opts.logPath !== undefined) {
      await appendRenderLog(
        opts.logPath,
        renderLogEvent('error', { outPath: opts.outPath, format, message: error instanceof Error ? error.message : String(error) }),
      ).catch(() => undefined);
    }
    throw error;
  } finally {
    if (captions !== null) await rm(captionsPath, { force: true });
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