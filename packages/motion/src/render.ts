import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { XuemintError } from '@xuemint/schema';
import { loadManifest, writeGeneratedSources } from './manifest.js';
import { requireComposition } from './scaffold.js';

/**
 * Renders need a Chromium. Remotion will download its own headless shell when nothing is found,
 * but a browser already on the machine is faster and works offline, so it is used first.
 */
const WINDOWS_CANDIDATES = [
  'Google\\Chrome\\Application\\chrome.exe',
  'Microsoft\\Edge\\Application\\msedge.exe',
  'Chromium\\Application\\chrome.exe',
];
const POSIX_CANDIDATES: Record<string, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ],
};

/** `XUEMINT_BROWSER` wins, then a browser already installed here, then Remotion's own download. */
export function resolveBrowserExecutable(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  present: (path: string) => boolean = existsSync,
): string | undefined {
  const override = env.XUEMINT_BROWSER?.trim();
  if (override !== undefined && override !== '') return present(override) ? override : undefined;

  const found: string[] = [];
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(
      (root): root is string => typeof root === 'string' && root !== '',
    );
    for (const root of roots) for (const tail of WINDOWS_CANDIDATES) found.push(join(root, tail));
  } else {
    for (const candidate of POSIX_CANDIDATES[platform] ?? []) found.push(candidate);
  }
  return found.find((candidate) => present(candidate));
}

export type MotionRenderOptions = {
  /** The composition id from the manifest. */
  composition: string;
  /** Where to write the mp4. Defaults to `out/<id>.mp4` inside the motion workspace. */
  outPath?: string;
  /** Per-render props; they replace the composition's defaults for this render only. */
  inputProps?: Record<string, unknown>;
  /** Downscale factor, 0 < scale <= 1. A half-size draft renders four times faster. */
  scale?: number;
  browserExecutable?: string;
  timeoutInMilliseconds?: number;
  onProgress?: (fraction: number) => void;
};

export type MotionRenderResult = {
  outPath: string;
  composition: string;
  /** Output pixel size of the written file: the composition size multiplied by `scale`. */
  width: number;
  height: number;
  /** The composition's own pixel size before `scale` is applied. */
  compositionWidth: number;
  compositionHeight: number;
  /** The downscale factor this render used (1 when unscaled). */
  scale: number;
  fps: number;
  frames: number;
  /** Seconds of film the composition covers, from its fps and frame count. */
  duration: number;
};

export type MotionStillFormat = 'png' | 'jpeg' | 'webp';

export type MotionStillOptions = {
  /** The composition id from the manifest. */
  composition: string;
  /** 0-based frame numbers to render. Pass frames or times (or both). */
  frames?: number[];
  /** Timestamps in seconds; each resolves to the nearest frame inside the composition. */
  times?: number[];
  /** Image format. Defaults to png. */
  format?: MotionStillFormat;
  /** Directory for the still files. Defaults to `out/stills` inside the motion workspace. */
  outDir?: string;
  /** Downscale factor, 0 < scale <= 1. */
  scale?: number;
  inputProps?: Record<string, unknown>;
  browserExecutable?: string;
  timeoutInMilliseconds?: number;
};

export type MotionStillResult = {
  composition: string;
  format: MotionStillFormat;
  /** Output pixel size of the stills (composition size multiplied by `scale`). */
  width: number;
  height: number;
  scale: number;
  stills: Array<{ frame: number; time: number; outPath: string; width: number; height: number }>;
};

/**
 * Bundle the workspace, render one composition, and write an mp4.
 *
 * The generated root is rewritten from the manifest first, so the composition Remotion renders
 * is always the one the manifest describes — there is no second place for it to drift from.
 */
export async function renderComposition(
  motionDir: string,
  options: MotionRenderOptions,
): Promise<MotionRenderResult> {
  const manifest = await loadManifest(motionDir);
  const composition = requireComposition(manifest, options.composition);
  await writeGeneratedSources(motionDir, manifest);

  const outPath = options.outPath ?? join(motionDir, 'out', `${composition.id}.mp4`);
  await mkdir(dirname(outPath), { recursive: true });

  const browserExecutable = options.browserExecutable ?? resolveBrowserExecutable();
  const inputProps = options.inputProps ?? composition.props ?? {};

  try {
    const serveUrl = await bundle({
      entryPoint: join(motionDir, 'src', 'index.ts'),
      rootDir: motionDir,
      onProgress: () => {},
      enableCaching: true,
    });

    const selected = await selectComposition({
      serveUrl,
      id: composition.id,
      inputProps,
      ...(browserExecutable === undefined ? {} : { browserExecutable }),
      timeoutInMilliseconds: options.timeoutInMilliseconds ?? 60_000,
    });

    await renderMedia({
      serveUrl,
      composition: selected,
      codec: 'h264',
      outputLocation: outPath,
      overwrite: true,
      inputProps,
      ...(browserExecutable === undefined ? {} : { browserExecutable }),
      ...(options.scale === undefined ? {} : { scale: options.scale }),
      timeoutInMilliseconds: options.timeoutInMilliseconds ?? 60_000,
      onProgress: ({ progress }) => options.onProgress?.(progress),
    });

    const scale = options.scale ?? 1;
    return {
      outPath,
      composition: composition.id,
      /* The file is written at the scaled size, so report what was written, not the manifest size. */
      width: Math.round(selected.width * scale),
      height: Math.round(selected.height * scale),
      compositionWidth: selected.width,
      compositionHeight: selected.height,
      scale,
      fps: selected.fps,
      frames: selected.durationInFrames,
      duration: selected.durationInFrames / selected.fps,
    };
  } catch (error) {
    if (error instanceof XuemintError) throw error;
    throw new XuemintError(
      'RENDER_FAILED',
      `Could not render composition "${composition.id}": ${error instanceof Error ? error.message : String(error)}`,
      { composition: composition.id, outPath },
    );
  }
}

/** Frame numbers a still request resolves to, validated against the composition's length. */
function resolveStillFrames(
  options: Pick<MotionStillOptions, 'frames' | 'times'>,
  composition: { id: string; fps: number; durationInFrames: number },
): number[] {
  const last = composition.durationInFrames - 1;
  const wanted = new Set<number>();
  for (const frame of options.frames ?? []) {
    if (!Number.isInteger(frame) || frame < 0 || frame > last) {
      throw new XuemintError(
        'INVALID_ARGS',
        `Frame ${frame} is outside composition "${composition.id}" (frames 0–${last}).`,
        { composition: composition.id, frame, lastFrame: last },
      );
    }
    wanted.add(frame);
  }
  for (const time of options.times ?? []) {
    if (!Number.isFinite(time) || time < 0) {
      throw new XuemintError('INVALID_ARGS', `Time ${time} is not a valid timestamp: pass seconds at or after 0.`, {
        composition: composition.id,
        time,
      });
    }
    wanted.add(Math.max(0, Math.min(last, Math.round(time * composition.fps))));
  }
  if (wanted.size === 0) {
    throw new XuemintError('INVALID_ARGS', 'Pass frames (0-based) or times (seconds) to render stills.', {
      composition: composition.id,
    });
  }
  return [...wanted].sort((a, b) => a - b);
}

/**
 * Render selected frames of a composition to PNG/JPEG/WebP without rendering the whole film.
 * One bundle and one composition selection serve every requested frame, so a multi-frame preview
 * pays the startup cost once.
 */
export async function renderStills(motionDir: string, options: MotionStillOptions): Promise<MotionStillResult> {
  const manifest = await loadManifest(motionDir);
  const composition = requireComposition(manifest, options.composition);
  const frames = resolveStillFrames(options, composition);
  await writeGeneratedSources(motionDir, manifest);

  const format = options.format ?? 'png';
  const scale = options.scale ?? 1;
  const outDir = options.outDir ?? join(motionDir, 'out', 'stills');
  await mkdir(outDir, { recursive: true });

  const browserExecutable = options.browserExecutable ?? resolveBrowserExecutable();
  const inputProps = options.inputProps ?? composition.props ?? {};
  const extension = format === 'jpeg' ? 'jpg' : format;

  try {
    const serveUrl = await bundle({
      entryPoint: join(motionDir, 'src', 'index.ts'),
      rootDir: motionDir,
      onProgress: () => {},
      enableCaching: true,
    });

    const selected = await selectComposition({
      serveUrl,
      id: composition.id,
      inputProps,
      ...(browserExecutable === undefined ? {} : { browserExecutable }),
      timeoutInMilliseconds: options.timeoutInMilliseconds ?? 60_000,
    });

    const width = Math.round(selected.width * scale);
    const height = Math.round(selected.height * scale);
    const stills: MotionStillResult['stills'] = [];
    for (const frame of frames) {
      const outPath = join(outDir, `${composition.id}-f${String(frame).padStart(4, '0')}.${extension}`);
      await renderStill({
        serveUrl,
        composition: selected,
        frame,
        output: outPath,
        imageFormat: format,
        overwrite: true,
        inputProps,
        ...(browserExecutable === undefined ? {} : { browserExecutable }),
        ...(options.scale === undefined ? {} : { scale: options.scale }),
        timeoutInMilliseconds: options.timeoutInMilliseconds ?? 60_000,
      });
      stills.push({ frame, time: Number((frame / selected.fps).toFixed(3)), outPath, width, height });
    }

    return { composition: composition.id, format, width, height, scale, stills };
  } catch (error) {
    if (error instanceof XuemintError) throw error;
    throw new XuemintError(
      'RENDER_FAILED',
      `Could not render stills for composition "${composition.id}": ${error instanceof Error ? error.message : String(error)}`,
      { composition: composition.id, frames },
    );
  }
}