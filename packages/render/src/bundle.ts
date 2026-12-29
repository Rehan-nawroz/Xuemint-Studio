import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { applyBatchVariables, defaultOutForFormat, exportFormatSpec, parseProject, serializeProject, variablesPayloadProblem, XuemintError, type Project } from '@xuemint/schema';
import { renderProject, type RenderOptions, type RenderResult } from './render.js';

/**
 * A project packed for cloud render (BM13): the document plus every asset, LUT and font it
 * references, base64-encoded by project-relative path. The AWS Lambda and GCP Cloud Run
 * handlers exchange this bundle through object storage.
 */
export type ProjectBundle = {
  project: Project;
  files: Record<string, string>;
};

const BUNDLE_DIRS = ['assets', 'luts', 'fonts'];

async function collectDir(root: string, dir: string, files: Record<string, string>): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) await collectDir(root, rel, files);
    else if (entry.isFile()) files[rel] = (await readFile(join(root, rel))).toString('base64');
  }
}

/** Pack a project directory (project.json + assets/, luts/, fonts/) into one JSON bundle. */
export async function bundleFromDir(dir: string): Promise<ProjectBundle> {
  const root = resolve(dir);
  let text: string;
  try {
    text = await readFile(join(root, 'project.json'), 'utf8');
  } catch {
    throw new XuemintError('INVALID_PROJECT', `${dir} has no project.json to bundle.`, { dir });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new XuemintError('INVALID_PROJECT', `${dir}/project.json is not valid JSON: ${(error as Error).message}`, { dir });
  }
  const project = parseProject(raw);
  const files: Record<string, string> = {};
  for (const sub of BUNDLE_DIRS) await collectDir(root, sub, files);
  return { project, files };
}

/** Validate a variables payload and apply it to a copy of the bundle's project. */
export function applyBundleVariables(
  bundle: ProjectBundle,
  variables: Record<string, unknown>,
  options: { strict?: boolean } = {},
): ProjectBundle {
  const problem = variablesPayloadProblem(variables);
  if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, {});
  const project = parseProject(bundle.project);
  const applied = applyBatchVariables(project, variables, options);
  return { ...bundle, project: applied.project };
}

/** Write a bundle into a directory (project.json + decoded files) and return the parsed project. */
export async function writeBundle(dir: string, bundle: ProjectBundle): Promise<Project> {
  const root = resolve(dir);
  const project = parseProject(bundle.project);
  await mkdir(root, { recursive: true });
  for (const [rel, base64] of Object.entries(bundle.files)) {
    const target = resolve(root, rel);
    if (target !== root && !target.startsWith(root + sep)) {
      throw new XuemintError('INVALID_ARGS', `Bundle file "${rel}" must stay inside the project directory.`, { file: rel });
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(base64, 'base64'));
  }
  await writeFile(join(root, 'project.json'), serializeProject(project), 'utf8');
  return project;
}

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.exr': 'image/x-exr',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.tga': 'image/x-tga',
  '.wav': 'audio/wav',
  '.aiff': 'audio/aiff',
  '.json': 'application/json',
};

/** The MIME type for an output file, so object stores serve it with the right Content-Type. */
export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

export type BundleRenderOptions = Omit<RenderOptions, 'projectDir' | 'outPath'> & {
  /** Output file name inside the temporary output folder; defaults to `film<format extension>`. */
  outName?: string;
};

export type BundleRenderResult = {
  result: RenderResult;
  /** The main output file name (the video, playlist or frame folder name). */
  outName: string;
  /** Every output file: the main file first, then siblings such as HLS segments. */
  files: Array<{ name: string; bytes: Uint8Array }>;
};

/**
 * Render a bundle in a scratch directory and return the output bytes. Used by the hosted
 * Lambda and Cloud Run handlers; the caller uploads the files to object storage.
 */
export async function renderBundle(bundle: ProjectBundle, options: BundleRenderOptions = {}): Promise<BundleRenderResult> {
  const work = await mkdtemp(join(tmpdir(), 'xuemint-bundle-'));
  try {
    const projectDir = join(work, 'project');
    const outDir = join(work, 'out');
    await mkdir(outDir, { recursive: true });
    const project = await writeBundle(projectDir, bundle);
    const format = options.format ?? 'h264';
    const spec = exportFormatSpec(format);
    const outName = options.outName ?? defaultOutForFormat(format);
    const outPath = join(outDir, outName);
    const { outName: _ignored, ...renderOptions } = options;
    const result = await renderProject(project, { ...renderOptions, format, projectDir, outPath });
    const files: Array<{ name: string; bytes: Uint8Array }> = [];
    if (spec.sequence) {
      const frames = (await readdir(outPath)).sort();
      for (const frame of frames) files.push({ name: `${outName}/${frame}`, bytes: new Uint8Array(await readFile(join(outPath, frame))) });
    } else {
      const names = (await readdir(outDir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
      const ordered = [outName, ...names.filter((name) => name !== outName)];
      for (const name of ordered) {
        if (!names.includes(name)) continue;
        files.push({ name, bytes: new Uint8Array(await readFile(join(outDir, name))) });
      }
    }
    return { result, outName, files };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The project-relative path of a file inside a bundle directory, for callers that log or upload it. */
export function bundlePath(dir: string, file: string): string {
  return relative(resolve(dir), resolve(dir, file)).split(sep).join('/');
}
