import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { XuemintError, type XuemintErrorCode } from '@xuemint/schema';
import type { ModelProvider } from '@xuemint/agent';
import { ProjectStore } from '@xuemint/core';
import { probeMedia, renderProject, subtitles } from '@xuemint/render';
import { readJson, sendJson } from './body.js';
import { Router } from './router.js';
import {
  clearTrashPending,
  coverFor,
  createProject,
  fileExists,
  isTrashPending,
  listProjects,
  markTrashPending,
  moveToTrash,
  pathExists,
  projectDirPath,
  sweepTrash,
} from './routes/projects.js';
import { applyOps, historyOf, payloadOf, redoOp, undoOp } from './routes/ops.js';
import { analyzeAudio } from './routes/audio.js';
import { trackClipRoute } from './routes/track.js';
import { stabilizeClipRoute } from './routes/stabilize.js';
import { subjectClipRoute } from './routes/subject.js';
import { warpClipRoute } from './routes/warp.js';
import { assetOf, receiveAsset } from './routes/assets.js';
import { fontOf, receiveFont } from './routes/fonts.js';
import { lutOf, receiveLut } from './routes/luts.js';
import { contentType, parseRange } from './media/serve.js';
import { cachedWaveform } from './media/peaks.js';
import { thumbnail } from './media/thumbs.js';
import { replaceCaptions } from './routes/subtitles.js';
import { RenderQueue } from './jobs.js';
import { TaskQueue } from './tasks.js';
import { addRender, addStill, buildProxies, cacheStats, clearCache, jobSnapshot, listJobs, proxiesClear, proxiesList, sendJobEvents } from './routes/renders.js';
import { importFromUrl } from './routes/import-url.js';
import { importLibraryItem, readLibrary, serveLibraryItem } from './library.js';
import { filmCachePath, filmCompare, filmContactSheet, filmOverview, filmStill } from './routes/film.js';
import { sendTaskEvents } from './routes/tasks.js';
import { readBoard, writeBoard } from './routes/board.js';
import { saveBrowserReference } from './routes/browser.js';
import { serveUi } from './routes/static.js';
import { CONTENT_SECURITY_POLICY, isLoopbackHost, isLoopbackOrigin, newToken, tokenEquals } from './security.js';
import { ChatService, studioProviderFactory, type ProviderFactory } from './chat/service.js';
import { addChatRoutes } from './routes/chat.js';
import { deleteProvider, listProviderModels, listProviders, putProvider, putSettings } from './routes/providers.js';
import { addAcpRoutes, type AcpRoutes } from './routes/acp.js';
import { addGenerateRoutes, type ImageGenerator, type SpeechSynthesizer } from './routes/generate.js';
import { addStickerRoutes } from './routes/stickers.js';
import { addPluginRoutes } from './routes/plugins.js';
import { addStockRoutes } from './routes/stock.js';
import { addControlRoutes } from './routes/control.js';
import { startControlServer, type ControlServerHandle } from './control-server.js';
import { addShareRoutes } from './routes/share.js';
import { CloudService } from './cloud/service.js';
import { CLOUD_PROVIDERS } from './cloud/providers.js';
import type { CloudProvider } from './cloud/types.js';
import { addCloudRoutes } from './routes/cloud.js';
import { createMcpHandler, type McpHttpHandler } from '@xuemint/mcp';
import { GithubClient, PluginCatalogService, PluginHost, vfxRegistry } from '@xuemint/plugins';
import { addPluginCatalogRoutes } from './routes/plugin-catalog.js';

export type StartOptions = {
  root: string;
  port?: number;
  host?: string;
  token?: string;
  uiDir?: string;
  version: string;
  /** Tests inject a scripted model; the Studio otherwise reads the configured provider. */
  providerFactory?: ProviderFactory;
  /** Tests inject a scripted voice; the Studio otherwise calls the configured provider. */
  speech?: SpeechSynthesizer;
  /** Tests inject a scripted image generator; the Studio otherwise calls the configured provider. */
  image?: ImageGenerator;
  /** Tests inject a scripted GitHub transport; the Studio otherwise uses the network. */
  pluginCatalog?: { fetch?: typeof fetch };
  /** Tests inject a scripted cloud connector; the Studio otherwise offers the built-in drives. */
  cloudProviders?: readonly CloudProvider[];
  /** Start the TCP JSON-lines control channel on 127.0.0.1:<controlPort> (0 = ephemeral). */
  controlPort?: number;
  /** 64-hex control token override; defaults to XUEMINT_CONTROL_TOKEN, then a random launch token. */
  controlToken?: string;
  /** Control token folder; defaults to XUEMINT_CONTROL_DIR, then <root>/.xuemint/control. */
  controlDir?: string;
  /** Browser executable override for the control channel's ui.* methods. */
  controlChrome?: string;
};

export type StudioHandle = {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
  control?: { port: number; token: string; tokenFile: string };
};

const COOKIE = 'xuemint_studio';
const DEFAULT_PORT = 4321;

function statusFor(code: XuemintErrorCode): number {
  if (code === 'UNAUTHORIZED') return 401;
  if (code === 'FORBIDDEN_HOST' || code === 'PLUGIN_PERMISSION_REQUIRED') return 403;
  if (code === 'PLUGIN_DISABLED' || code === 'PLUGIN_CONFIRMATION_REQUIRED' || code === 'PLUGIN_LIMIT' || code === 'PLUGIN_CONFLICT') return 409;
  if (code === 'PLUGIN_INVALID' || code === 'PLUGIN_INPUT_INVALID') return 400;
  if (code === 'PLUGIN_REMOTE') return 502;
  if (code === 'PROVIDER_MISSING') return 400;
  if (code === 'PROVIDER_ERROR') return 502;
  if (code === 'STALE_REVISION' || code === 'TURN_IN_PROGRESS' || code === 'PROJECT_LOCKED') return 409;
  if (code === 'NOTHING_TO_UNDO' || code === 'NOTHING_TO_REDO') return 409;
  if (code === 'OVERLAP' || code === 'TRACK_LOCKED' || code === 'TRACK_NOT_EMPTY' || code === 'ASSET_IN_USE' || code === 'TEMPLATE_IN_USE') return 409;
  if (code === 'RANGE_NOT_SATISFIABLE') return 416;
  if (code === 'COVER_UNAVAILABLE' || code.endsWith('_NOT_FOUND') || code === 'APPROVAL_NOT_FOUND') return 404;
  if (code === 'ENCODER_MISSING') return 409;
  if (
    code === 'INVALID_ARGS' ||
    code === 'INVALID_PROJECT' ||
    code === 'UNKNOWN_OP' ||
    code === 'EMPTY_BATCH' ||
    code === 'UNSUPPORTED_SCHEMA' ||
    code === 'ASSET_UNREADABLE' ||
    code === 'INVALID_DURATION' ||
    code === 'SPLIT_OUTSIDE_CLIP' ||
    code === 'NOT_TEXT_CLIP'
  ) {
    return 400;
  }
  return 500;
}

function failure(res: ServerResponse, error: unknown): void {
  // A media stream can fail after its headers are on the wire, usually because the player aborted it.
  // There is no response left to rewrite, and writing one here would take the whole Studio down.
  if (res.headersSent || res.writableEnded || res.destroyed) {
    if (!res.destroyed) res.destroy();
    return;
  }
  if (error instanceof XuemintError) {
    sendJson(res, statusFor(error.code), {
      error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) },
    });
    return;
  }
  const message = error instanceof Error ? error.message : 'The Studio failed for an unknown reason.';
  sendJson(res, 500, { error: { code: 'IO_FAILED', message } });
}

function cookies(header: string | undefined): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    jar[part.slice(0, separator).trim()] = part.slice(separator + 1).trim();
  }
  return jar;
}

/* A bearer token serves scripts and tests; the browser uses the cookie from the launch URL. */
function presentedToken(req: IncomingMessage): string | undefined {
  const authorization = req.headers.authorization;
  if (authorization?.startsWith('Bearer ')) return authorization.slice('Bearer '.length).trim();
  return cookies(req.headers.cookie)[COOKIE];
}

export async function startStudio(options: StartOptions): Promise<StudioHandle> {
  const root = resolve(options.root);
  await mkdir(root, { recursive: true });
  await mkdir(join(root, '.trash'), { recursive: true });
  const token = options.token ?? newToken();
  const uiDir = options.uiDir === undefined ? undefined : resolve(options.uiDir);
  const requestedPort = options.port ?? DEFAULT_PORT;
  const host = options.host ?? '127.0.0.1';
  const stores = new Map<string, Promise<ProjectStore>>();
  const renders = new RenderQueue();
  const tasks = new TaskQueue();
  let trashTimer: NodeJS.Timeout | undefined;
  let port = requestedPort;
  let studioUrl = '';
  let mcpHandler: McpHttpHandler | undefined;

  async function openStore(dir: string): Promise<ProjectStore> {
    const dirPath = projectDirPath(root, dir);
    if (await isTrashPending(dirPath)) {
      throw new XuemintError('PROJECT_NOT_FOUND', `There is no project named "${dir}".`, { dir });
    }
    if (!(await fileExists(join(dirPath, 'project.json')))) {
      throw new XuemintError('PROJECT_NOT_FOUND', `There is no project named \"${dir}\".`, { dir });
    }
    const existing = stores.get(dirPath);
    if (existing) return existing;
    const opening = ProjectStore.open(dirPath, { probe: probeMedia });
    stores.set(dirPath, opening);
    opening.catch(() => {
      stores.delete(dirPath);
    });
    return opening;
  }

  /** The MCP bridge is confined to one project directory under the Studio root. */
  function underRoot(target: string): boolean {
    const rel = relative(root, target);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(sep);
  }

  async function closeStore(dirPath: string): Promise<void> {
    const pending = stores.get(dirPath);
    if (pending === undefined) return;
    stores.delete(dirPath);
    try {
      await (await pending).close();
    } catch {
      // A store that never opened holds no lock.
    }
  }

  const settingsPath = join(root, '.xuemint', 'settings.json');
  const secretsPath = join(root, '.xuemint', 'secrets.json');
  const plugins = new PluginHost({ root });
  const pluginCatalog = new PluginCatalogService({
    root,
    host: plugins,
    appVersion: options.version,
    ...(options.pluginCatalog?.fetch === undefined
      ? {}
      : { client: new GithubClient({ fetch: options.pluginCatalog.fetch }) }),
  });
  const chat = new ChatService({
    root,
    settingsPath,
    secretsPath,
    openStore,
    pluginHost: plugins,
    providerFactory: options.providerFactory ?? studioProviderFactory(root),
    ...(options.speech === undefined ? {} : { speak: options.speech }),
    ...(options.image === undefined ? {} : { imagine: options.image }),
  });

  const router = new Router();
  const cloud = new CloudService({ root, providers: options.cloudProviders ?? CLOUD_PROVIDERS });
  addStockRoutes(router, root, openStore, (dir) => projectDirPath(root, dir));
  addCloudRoutes(
    router,
    cloud,
    openStore,
    (dir) => projectDirPath(root, dir),
    () => `${studioUrl}oauth/callback`,
  );
  router.add('GET', '/api/health', async ({ res }) => {
    sendJson(res, 200, { ok: true, name: 'xuemint-studio', version: options.version });
  });
  router.add('GET', '/api/projects', async ({ res }) => {
    sendJson(res, 200, { projects: await listProjects(root) });
  });
  router.add('POST', '/api/projects', async ({ res, body }) => {
    sendJson(res, 201, { project: await createProject(root, await body()) });
  });
  router.add('GET', '/api/projects/:dir', async ({ res, params }) => {
    sendJson(res, 200, payloadOf(await openStore(params.dir!)));
  });
  router.add('POST', '/api/projects/:dir/ops', async ({ res, params, body }) => {
    sendJson(res, 200, await applyOps(await openStore(params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/audio/analyze', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await analyzeAudio(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/track', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await trackClipRoute(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/stabilize', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await stabilizeClipRoute(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/subject', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await subjectClipRoute(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/warp', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await warpClipRoute(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/undo', async ({ res, params }) => {
    sendJson(res, 200, await undoOp(await openStore(params.dir!)));
  });
  router.add('POST', '/api/projects/:dir/redo', async ({ res, params }) => {
    sendJson(res, 200, await redoOp(await openStore(params.dir!)));
  });
  router.add('PUT', '/api/projects/:dir/assets', async ({ req, res, params, url }) => {
    const store = await openStore(params.dir!);
    const projectDir = projectDirPath(root, params.dir!);
    const name = url.searchParams.get('name') ?? 'upload.bin';
    sendJson(res, 201, { asset: await receiveAsset(store, projectDir, name, req) });
  });
  router.add('PUT', '/api/projects/:dir/fonts', async ({ req, res, params, url }) => {
    const store = await openStore(params.dir!);
    const projectDir = projectDirPath(root, params.dir!);
    const name = url.searchParams.get('name') ?? 'font.ttf';
    sendJson(res, 201, { font: await receiveFont(store, projectDir, name, req) });
  });
  router.add('GET', '/api/projects/:dir/fonts/:fontId', async ({ req, res, params }) => {
    const store = await openStore(params.dir!);
    const font = fontOf(store, params.fontId!);
    const file = join(projectDirPath(root, params.dir!), font.path);
    const info = await stat(file);
    const range = parseRange(info.size, req.headers.range);
    res.writeHead(range === undefined ? 200 : 206, {
      'content-type': contentType(font.path),
      'content-length': range === undefined ? info.size : range.end - range.start + 1,
      ...(range === undefined ? {} : { 'content-range': `bytes ${range.start}-${range.end}/${info.size}` }),
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    await pipeline(createReadStream(file, range), res);
  });
  router.add('PUT', '/api/projects/:dir/luts', async ({ req, res, params, url }) => {
    const store = await openStore(params.dir!);
    const projectDir = projectDirPath(root, params.dir!);
    const name = url.searchParams.get('name') ?? 'upload.cube';
    sendJson(res, 201, { lut: await receiveLut(store, projectDir, name, req) });
  });
  router.add('GET', '/api/projects/:dir/luts/:lutId', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    const lut = lutOf(store, params.lutId!);
    const file = join(projectDirPath(root, params.dir!), lut.path);
    const text = await readFile(file, 'utf8');
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'private, max-age=3600',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(text);
  });
  router.add('GET', '/api/library', async ({ res, url }) => {
    const numberParam = (name: string): number | undefined => {
      const raw = url.searchParams.get(name);
      if (raw === null || raw.trim() === '') return undefined;
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    };
    const items = await readLibrary({
      q: url.searchParams.get('q') ?? undefined,
      kind: url.searchParams.get('kind') ?? undefined,
      orientation: url.searchParams.get('orientation') ?? undefined,
      tag: url.searchParams.get('tag') ?? undefined,
      category: url.searchParams.get('category') ?? undefined,
      bpm: numberParam('bpm'),
      bpmMin: numberParam('bpmMin'),
      bpmMax: numberParam('bpmMax'),
    });
    sendJson(res, 200, { items });
  });
  router.add('GET', '/api/library/:id/file', async ({ req, res, params }) => {
    await serveLibraryItem(req, res, params.id!);
  });
  router.add('POST', '/api/projects/:dir/library/:id', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 201, { asset: await importLibraryItem(store, params.id!) });
  });
  router.add('POST', '/api/projects/:dir/assets/import-url', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 201, { asset: await importFromUrl(store, projectDirPath(root, params.dir!), await body()) });
  });
  router.add('GET', '/api/projects/:dir/media/:assetId', async ({ req, res, params }) => {
    const store = await openStore(params.dir!);
    const asset = assetOf(store, params.assetId!);
    const file = join(projectDirPath(root, params.dir!), asset.path);
    const info = await stat(file);
    const range = parseRange(info.size, req.headers.range);
    res.writeHead(range === undefined ? 200 : 206, {
      'content-type': contentType(asset.path),
      'content-length': range === undefined ? info.size : range.end - range.start + 1,
      ...(range === undefined ? {} : { 'content-range': `bytes ${range.start}-${range.end}/${info.size}` }),
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    await pipeline(createReadStream(file, range), res);
  });
  router.add('GET', '/api/projects/:dir/assets/:assetId/thumb', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    const asset = assetOf(store, params.assetId!);
    if (asset.kind === 'audio') {
      throw new XuemintError('COVER_UNAVAILABLE', 'An audio file has no picture.', { assetId: asset.id });
    }
    const projectDir = projectDirPath(root, params.dir!);
    const file = await thumbnail(join(projectDir, asset.path), join(projectDir, '.xuemint', `thumb-${asset.id}.jpg`));
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': 'image/jpeg',
      'content-length': data.length,
      'cache-control': 'no-cache',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
  router.add('GET', '/api/projects/:dir/assets/:assetId/peaks', async ({ res, params, url }) => {
    const store = await openStore(params.dir!);
    const asset = assetOf(store, params.assetId!);
    const raw = Number(url.searchParams.get('buckets') ?? '800');
    const buckets = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 4000) : 800;
    const projectDir = projectDirPath(root, params.dir!);
    const peaks = await cachedWaveform(
      join(projectDir, asset.path),
      join(projectDir, '.xuemint', `peaks-${asset.id}-${buckets}.json`),
      buckets,
    );
    sendJson(res, 200, { peaks });
  });
  router.add('GET', '/api/projects/:dir/subtitles', async ({ res, params, url }) => {
    const format = url.searchParams.get('format') === 'vtt' ? 'vtt' : 'srt';
    const text = subtitles((await openStore(params.dir!)).read(), { format });
    res.writeHead(200, {
      'content-type': format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'content-disposition': `attachment; filename="captions.${format}"`,
      'cache-control': 'no-store',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(text);
  });
  router.add('POST', '/api/projects/:dir/subtitles', async ({ res, params, body }) => {
    const input = (await body()) as { format?: string; text?: string } | undefined;
    if (typeof input?.text !== 'string') {
      throw new XuemintError('INVALID_ARGS', 'An import needs a text string with SRT cues.', {});
    }
    sendJson(res, 200, await replaceCaptions(await openStore(params.dir!), input.text));
  });
  router.add('POST', '/api/projects/:dir/subtitles/import', async ({ res, params, body }) => {
    const input = (await body()) as { format?: string; text?: string } | undefined;
    if (typeof input?.text !== 'string') {
      throw new XuemintError('INVALID_ARGS', 'An import needs a text string with SRT cues.', {});
    }
    sendJson(res, 200, await replaceCaptions(await openStore(params.dir!), input.text));
  });
  router.add('POST', '/api/projects/:dir/renders', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    const vfxPlugins = vfxRegistry(await plugins.vfx());
    const jobId = addRender(renders, store, projectDirPath(root, params.dir!), params.dir!, await body(), vfxPlugins);
    sendJson(res, 202, { jobId });
  });
  router.add('GET', '/api/jobs', async ({ res }) => {
    sendJson(res, 200, { jobs: listJobs(renders) });
  });
  router.add('GET', '/api/jobs/:jobId/events', async ({ req, res, params }) => {
    sendJobEvents(renders, params.jobId!, req, res);
  });
  router.add('GET', '/api/jobs/:jobId', async ({ res, params }) => {
    sendJson(res, 200, jobSnapshot(renders, params.jobId!));
  });
  router.add('GET', '/api/tasks/:taskId/events', async ({ req, res, params }) => {
    sendTaskEvents(tasks, params.taskId!, req, res);
  });
  router.add('DELETE', '/api/tasks/:taskId', async ({ res, params }) => {
    if (tasks.get(params.taskId!) === undefined) throw new XuemintError('JOB_NOT_FOUND', 'No task has that id.', { taskId: params.taskId });
    await tasks.cancel(params.taskId!);
    sendJson(res, 200, { ok: true });
  });
  router.add('DELETE', '/api/jobs/:jobId', async ({ res, params }) => {
    const job = renders.get(params.jobId!);
    if (job === undefined) throw new XuemintError('JOB_NOT_FOUND', 'No render has that id.', { jobId: params.jobId });
    await renders.cancel(params.jobId!);
    sendJson(res, 200, { ok: true });
  });
  router.add('POST', '/api/projects/:dir/stills', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    const vfxPlugins = vfxRegistry(await plugins.vfx());
    const path = await addStill(projectDirPath(root, params.dir!), store, await body(), vfxPlugins);
    sendJson(res, 201, { path });
  });
  router.add('GET', '/api/projects/:dir/cache', async ({ res, params }) => {
    sendJson(res, 200, await cacheStats(projectDirPath(root, params.dir!)));
  });
  router.add('DELETE', '/api/projects/:dir/cache', async ({ res, params }) => {
    sendJson(res, 200, await clearCache(projectDirPath(root, params.dir!)));
  });
  router.add('GET', '/api/projects/:dir/proxies', async ({ res, params }) => {
    sendJson(res, 200, { proxies: await proxiesList(projectDirPath(root, params.dir!)) });
  });
  router.add('POST', '/api/projects/:dir/proxies', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 201, await buildProxies(projectDirPath(root, params.dir!), store));
  });
  router.add('DELETE', '/api/projects/:dir/proxies', async ({ res, params }) => {
    await proxiesClear(projectDirPath(root, params.dir!));
    sendJson(res, 200, { ok: true });
  });
  router.add('GET', '/api/projects/:dir/board', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await readBoard(store));
  });
  router.add('PUT', '/api/projects/:dir/board', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await writeBoard(store, await body()));
  });
  router.add('POST', '/api/projects/:dir/browser/reference', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 201, await saveBrowserReference(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('GET', '/api/projects/:dir/film', async ({ res, params }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 200, await filmOverview(store, projectDirPath(root, params.dir!)));
  });
  router.add('POST', '/api/projects/:dir/film/still', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    sendJson(res, 201, await filmStill(store, projectDirPath(root, params.dir!), await body()));
  });
  router.add('POST', '/api/projects/:dir/film/contact-sheet', async ({ res, params, body }) => {
    const store = await openStore(params.dir!);
    const taskId = filmContactSheet(tasks, store, projectDirPath(root, params.dir!), await body());
    sendJson(res, 202, { taskId });
  });
  router.add('POST', '/api/projects/:dir/film/compare', async ({ res, params, body }) => {
    await openStore(params.dir!);
    sendJson(res, 200, await filmCompare(projectDirPath(root, params.dir!), await body()));
  });
  router.add('GET', '/api/projects/:dir/film/cache/:name', async ({ res, params }) => {
    const file = filmCachePath(projectDirPath(root, params.dir!), params.name!);
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-length': data.length,
      'cache-control': 'private, max-age=3600',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
  router.add('GET', '/api/projects/:dir/cover', async ({ res, params }) => {
    const dirPath = projectDirPath(root, params.dir!);
    const file = await coverFor(dirPath, (await openStore(params.dir!)).read());
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': 'image/jpeg',
      'content-length': data.length,
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
  router.add('DELETE', '/api/projects/:dir', async ({ res, params }) => {
    const dirPath = projectDirPath(root, params.dir!);
    await openStore(params.dir!);
    await markTrashPending(dirPath);
    try {
      await closeStore(dirPath);
      if (!(await moveToTrash(root, dirPath, params.dir!))) scheduleTrashSweep(1000);
    } catch (error) {
      if (await pathExists(dirPath)) {
        await clearTrashPending(dirPath);
        throw error;
      }
    }
    res.writeHead(204, { 'content-security-policy': CONTENT_SECURITY_POLICY, 'cache-control': 'no-store' });
    res.end();
  });
  router.add('GET', '/api/projects/:dir/history', async ({ res, params, url }) => {
    const raw = Number(url.searchParams.get('limit') ?? '50');
    const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 500) : 50;
    sendJson(res, 200, { history: historyOf(await openStore(params.dir!), limit) });
  });

  addChatRoutes(router, chat);
  addControlRoutes(router, openStore);
  addShareRoutes(router, { root, openStore, projectDir: (dir) => projectDirPath(root, dir) });
  const acp: AcpRoutes = addAcpRoutes(router, {
    root,
    settingsPath,
    token,
    mcpUrl: () => `${studioUrl}mcp`,
    projectDir: async (dir) => {
      const dirPath = projectDirPath(root, dir);
      if (!(await fileExists(join(dirPath, 'project.json')))) {
        throw new XuemintError('PROJECT_NOT_FOUND', `There is no project named "${dir}".`, { dir });
      }
      return dirPath;
    },
  });
  addPluginCatalogRoutes(router, { catalog: pluginCatalog, host: plugins });
  addPluginRoutes(router, {
    host: plugins,
    root,
    openStore,
    projectDir: async (dir) => {
      const dirPath = projectDirPath(root, dir);
      if (!(await fileExists(join(dirPath, 'project.json')))) {
        throw new XuemintError('PROJECT_NOT_FOUND', `There is no project named "${dir}".`, { dir });
      }
      return dirPath;
    },
  });
  addGenerateRoutes(router, {
    settingsPath,
    secretsPath,
    openStore,
    projectDir: async (dir) => {
      const dirPath = projectDirPath(root, dir);
      if (!(await fileExists(join(dirPath, 'project.json')))) {
        throw new XuemintError('PROJECT_NOT_FOUND', `There is no project named "${dir}".`, { dir });
      }
      return dirPath;
    },
    tasks,
    ...(options.speech === undefined ? {} : { speak: options.speech }),
    ...(options.image === undefined ? {} : { imagine: options.image }),
  });
  addStickerRoutes(router, {
    openStore,
    projectDir: (dir) => projectDirPath(root, dir),
  });
  router.add('GET', '/api/providers', async ({ res }) => {
    await listProviders(root, res);
  });
  router.add('GET', '/api/providers/:id/models', async ({ res, params }) => {
    await listProviderModels(root, params.id!, res);
  });
  router.add('PUT', '/api/providers/:id', async ({ res, params, body }) => {
    await putProvider(root, params.id!, await body(), res);
  });
  router.add('DELETE', '/api/providers/:id', async ({ res, params }) => {
    await deleteProvider(root, params.id!, res);
  });
  router.add('PUT', '/api/settings', async ({ res, body }) => {
    await putSettings(root, await body(), res);
  });

  function assertMutation(req: IncomingMessage): void {
    if (req.headers['x-xuemint-studio'] !== '1') {
      throw new XuemintError('FORBIDDEN_HOST', 'A Studio mutation must carry the X-Xuemint-Studio header.', { reason: 'header' });
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !isLoopbackOrigin(origin)) {
      throw new XuemintError('FORBIDDEN_HOST', `Origin ${origin} is not loopback.`, { reason: 'origin' });
    }
  }

  function exchange(req: IncomingMessage, res: ServerResponse, url: URL): void {
    if (!tokenEquals(url.searchParams.get('token') ?? undefined, token)) {
      throw new XuemintError('UNAUTHORIZED', 'The Studio token is wrong or missing. Open the URL the Studio printed.', {});
    }
    res.writeHead(302, {
      'set-cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`,
      location: '/',
      'cache-control': 'no-store',
      'content-security-policy': CONTENT_SECURITY_POLICY,
    });
    res.end();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (!isLoopbackHost(req.headers.host, port)) {
        throw new XuemintError('FORBIDDEN_HOST', `The Studio only answers on its loopback address, not \"${req.headers.host ?? ''}\".`, {});
      }
      if (url.pathname === '/' && url.searchParams.has('token')) {
        exchange(req, res, url);
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!tokenEquals(presentedToken(req), token)) {
          throw new XuemintError('UNAUTHORIZED', 'The Studio API needs its token cookie or a bearer token.', {});
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') assertMutation(req);
      }
      if (mcpHandler !== undefined && (await mcpHandler(req, res, url))) return;
      if (await router.handle(req, res, url, () => readJson(req))) return;
      if (await serveUi(req, res, url, uiDir)) return;
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${url.pathname}.` } });
    } catch (error) {
      failure(res, error);
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });
  const address = server.address() as AddressInfo | null;
  port = address?.port ?? requestedPort;
  const displayHost = host.includes(':') ? `[${host}]` : host;
  const url = `http://${displayHost}:${port}/`;
  studioUrl = url;
  mcpHandler = await createMcpHandler({
    version: options.version,
    token,
    port,
    allowDir: (dir) => underRoot(resolve(dir)),
    storeFor: async (dir) => {
      const target = resolve(dir);
      if (!underRoot(target)) {
        throw new XuemintError('FORBIDDEN_HOST', 'That project is outside this Studio\'s root.', { path: dir });
      }
      return openStore(basename(target));
    },
    render: renderProject,
    cwd: root,
    keepOpen: true,
    pluginHost: plugins,
  });
  let control: ControlServerHandle | undefined;
  if (options.controlPort !== undefined) {
    try {
      control = await startControlServer({
        root,
        port: options.controlPort,
        ...(options.controlToken === undefined ? {} : { token: options.controlToken }),
        ...(options.controlDir === undefined ? {} : { tokenDir: options.controlDir }),
        uiUrl: `${url}?token=${encodeURIComponent(token)}`,
        ...(options.controlChrome === undefined ? {} : { chrome: options.controlChrome }),
        version: options.version,
        cwd: root,
        openStore: async (dir) => openStore(dir),
        onQuit: () => {
          void close();
        },
      });
    } catch (error) {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      throw error;
    }
  }

  const TRASH_RETRY_MS = 5000;

  function scheduleTrashSweep(delay = TRASH_RETRY_MS): void {
    if (trashTimer !== undefined || closing !== undefined) return;
    trashTimer = setTimeout(() => {
      trashTimer = undefined;
      if (closing !== undefined) return;
      void sweepTrash(root)
        .then((remaining) => {
          if (remaining > 0) scheduleTrashSweep();
        })
        .catch(() => scheduleTrashSweep());
    }, delay);
    trashTimer.unref();
  }

  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    closing ??= (async () => {
      if (trashTimer !== undefined) {
        clearTimeout(trashTimer);
        trashTimer = undefined;
      }
      chat.close();
      await acp.close();
      renders.shutdown();
      tasks.shutdown();
      await control?.close();
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      await Promise.all(
        [...stores.values()].map(async (pending) => {
          try {
            await (await pending).close();
          } catch {
            // A store that never opened holds no lock.
          }
        }),
      );
      stores.clear();
    })();
    return closing;
  }

  void sweepTrash(root)
    .then((remaining) => {
      if (remaining > 0) scheduleTrashSweep();
    })
    .catch(() => scheduleTrashSweep());

  return {
    url,
    port,
    token,
    close,
    ...(control === undefined ? {} : { control: { port: control.port, token: control.token, tokenFile: control.tokenFile } }),
  };
}