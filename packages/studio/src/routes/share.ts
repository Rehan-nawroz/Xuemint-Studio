import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { XuemintError, formatVtt, parseSrt, parseVtt } from '@xuemint/schema';
import { PLAYER_SCRIPT, findLatestRender, renderSharePage, shareToken, type ProjectStore } from '@xuemint/core';
import { sendJson } from '../body.js';
import { contentType, parseRange } from '../media/serve.js';
import { CONTENT_SECURITY_POLICY } from '../security.js';
import type { Router } from '../router.js';

export type ShareRecord = {
  token: string;
  dir: string;
  title: string;
  /** Paths relative to the project folder. */
  video: string;
  poster: string | null;
  captions: string | null;
  createdAt: string;
};

const TOKEN = /^[a-f0-9]{8,32}$/;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function relativeInside(projectDir: string, given: string, label: string): string {
  const root = resolve(projectDir);
  const full = resolve(root, given);
  if (full !== root && !full.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `The ${label} path must stay inside the project folder.`, { [label]: given });
  }
  return full.slice(root.length + 1).replace(/\\/g, '/');
}

async function requireFile(full: string, label: string): Promise<void> {
  try {
    const info = await stat(full);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    throw new XuemintError('INVALID_ARGS', `The ${label} file does not exist in the project folder.`, { [label]: full });
  }
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new XuemintError('INVALID_ARGS', `The ${label} must be a string.`, { [label]: value });
  return value;
}

/**
 * Share links (BM18): a project's rendered film can be published as a local share page at
 * `/share/<token>` with the `<xuemint-player>` web component, poster and captions, without
 * exposing the Studio token. Share records live under `<root>/shares/<token>.json`.
 */
export function addShareRoutes(
  router: Router,
  options: { root: string; openStore: (dir: string) => Promise<ProjectStore>; projectDir: (dir: string) => string },
): void {
  const sharesDir = join(options.root, 'shares');

  async function readShare(token: string): Promise<ShareRecord> {
    if (!TOKEN.test(token)) throw new XuemintError('SHARE_NOT_FOUND', 'No share link has that token.', { token });
    try {
      return JSON.parse(await readFile(join(sharesDir, `${token}.json`), 'utf8')) as ShareRecord;
    } catch {
      throw new XuemintError('SHARE_NOT_FOUND', 'No share link has that token.', { token });
    }
  }

  async function streamFile(
    req: { headers: { range?: string } },
    res: Parameters<Parameters<Router['add']>[2]>[0]['res'],
    file: string,
    type: string,
  ): Promise<void> {
    const info = await stat(file);
    const range = parseRange(info.size, req.headers.range);
    res.writeHead(range === undefined ? 200 : 206, {
      'content-type': type,
      'content-length': range === undefined ? info.size : range.end - range.start + 1,
      ...(range === undefined ? {} : { 'content-range': `bytes ${range.start}-${range.end}/${info.size}` }),
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=300',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    await pipeline(createReadStream(file, range), res);
  }

  router.add('POST', '/api/projects/:dir/share', async ({ res, params, body }) => {
    const input = ((await body()) as { title?: unknown; video?: unknown; poster?: unknown; captions?: unknown } | undefined) ?? {};
    const store = await options.openStore(params.dir!);
    const project = store.read();
    const projectDir = options.projectDir(params.dir!);
    const title = optionalString(input.title, 'title') ?? project.name;
    const videoGiven = optionalString(input.video, 'video');
    const videoFull = videoGiven === undefined ? await findLatestRender(projectDir) : resolve(projectDir, videoGiven);
    if (videoFull === null) {
      throw new XuemintError('INVALID_ARGS', 'No rendered film was found in out/; render the film first or pass video.', { dir: params.dir });
    }
    const video = relativeInside(projectDir, videoFull, 'video');
    if (!VIDEO_EXTENSIONS.has(extname(video).toLowerCase())) {
      throw new XuemintError('INVALID_ARGS', 'A share film must be an mp4, webm, mov or m4v file.', { video });
    }
    await requireFile(join(projectDir, video), 'video');
    const posterGiven = optionalString(input.poster, 'poster');
    const poster = posterGiven === undefined ? null : relativeInside(projectDir, posterGiven, 'poster');
    if (poster !== null) {
      if (!IMAGE_EXTENSIONS.has(extname(poster).toLowerCase())) {
        throw new XuemintError('INVALID_ARGS', 'A share poster must be a png, jpg, webp or gif image.', { poster });
      }
      await requireFile(join(projectDir, poster), 'poster');
    }
    const captionsGiven = optionalString(input.captions, 'captions');
    const captions = captionsGiven === undefined ? null : relativeInside(projectDir, captionsGiven, 'captions');
    if (captions !== null) {
      const ext = extname(captions).toLowerCase();
      if (ext !== '.vtt' && ext !== '.srt') {
        throw new XuemintError('INVALID_ARGS', 'Share captions must be a .vtt or .srt file.', { captions });
      }
      await requireFile(join(projectDir, captions), 'captions');
    }
    const token = shareToken(randomBytes(16).toString('hex'));
    const record: ShareRecord = {
      token,
      dir: params.dir!,
      title,
      video,
      poster,
      captions,
      createdAt: new Date().toISOString(),
    };
    await mkdir(sharesDir, { recursive: true });
    await writeFile(join(sharesDir, `${token}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    sendJson(res, 201, {
      ok: true,
      token,
      url: `/share/${token}`,
      title,
      video,
      poster,
      captions,
      createdAt: record.createdAt,
    });
  });

  router.add('GET', '/api/projects/:dir/shares', async ({ res, params }) => {
    let names: string[] = [];
    try {
      names = await readdir(sharesDir);
    } catch {
      names = [];
    }
    const shares: ShareRecord[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const record = JSON.parse(await readFile(join(sharesDir, name), 'utf8')) as ShareRecord;
        if (record.dir === params.dir) shares.push(record);
      } catch {
        // A corrupt record is skipped rather than failing the list.
      }
    }
    shares.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    sendJson(res, 200, { shares: shares.map((record) => ({ ...record, url: `/share/${record.token}` })) });
  });

  router.add('DELETE', '/api/shares/:token', async ({ res, params }) => {
    const record = await readShare(params.token!);
    await rm(join(sharesDir, `${record.token}.json`), { force: true });
    sendJson(res, 200, { ok: true, token: record.token });
  });

  router.add('GET', '/share/:token', async ({ res, params }) => {
    const record = await readShare(params.token!);
    const html = renderSharePage({
      title: record.title,
      video: `/share/${record.token}/film`,
      ...(record.poster === null ? {} : { poster: `/share/${record.token}/poster` }),
      ...(record.captions === null ? {} : { captions: `/share/${record.token}/captions.vtt` }),
      playerSrc: `/share/${record.token}/player.js`,
      note: `Shared ${record.createdAt.slice(0, 10)}`,
    });
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(html);
  });

  router.add('GET', '/share/:token/player.js', async ({ res, params }) => {
    await readShare(params.token!);
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(PLAYER_SCRIPT);
  });

  router.add('GET', '/share/:token/film', async ({ req, res, params }) => {
    const record = await readShare(params.token!);
    const file = join(options.projectDir(record.dir), record.video);
    await streamFile(req, res, file, contentType(record.video));
  });

  router.add('GET', '/share/:token/poster', async ({ req, res, params }) => {
    const record = await readShare(params.token!);
    if (record.poster === null) throw new XuemintError('SHARE_NOT_FOUND', 'This share link has no poster.', { token: record.token });
    const file = join(options.projectDir(record.dir), record.poster);
    await streamFile(req, res, file, contentType(record.poster));
  });

  router.add('GET', '/share/:token/captions.vtt', async ({ res, params }) => {
    const record = await readShare(params.token!);
    if (record.captions === null) throw new XuemintError('SHARE_NOT_FOUND', 'This share link has no captions.', { token: record.token });
    const file = join(options.projectDir(record.dir), record.captions);
    const text = await readFile(file, 'utf8');
    const vtt = extname(record.captions).toLowerCase() === '.srt' ? formatVtt(parseSrt(text)) : formatVtt(parseVtt(text));
    res.writeHead(200, {
      'content-type': 'text/vtt; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    res.end(vtt);
  });
}
