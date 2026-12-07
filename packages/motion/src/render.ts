import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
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
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Seconds of film the composition covers, from its fps and frame count. */
  duration: number;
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

    return {
      outPath,
      composition: composition.id,
      width: selected.width,
      height: selected.height,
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