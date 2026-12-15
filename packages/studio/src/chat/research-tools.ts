import { open, readdir, realpath, stat } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { ProjectStore } from '@xuemint/core';
import type { ToolDefinition, ToolResult } from '@xuemint/mcp';
import { XuemintError } from '@xuemint/schema';
import { assertPublicHttpUrl, type HostResolver } from '../net/guard.js';

export type ResearchToolDeps = {
  storeFor(given: string): Promise<ProjectStore>;
  /** Studio root: relative directory paths resolve against this. */
  root: string;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
  resolver?: HostResolver;
};

const USER_AGENT = 'Xuemint-Studio research';
const MAX_REDIRECTS = 3;
const WEB_TIMEOUT_MS = 12_000;
const CSS_TIMEOUT_MS = 4_000;
const MAX_PAGE_BYTES = 600 * 1024;
const MAX_CSS_BYTES = 150 * 1024;
const MAX_TEXT_CHARS = 8000;
const MAX_HEADINGS = 20;
const MAX_LOGOS = 8;
const MAX_COLORS = 10;
const MAX_CSS_SHEETS = 2;

const MAX_TREE_ENTRIES = 250;
const MAX_TREE_DEPTH = 3;
const MAX_README_CHARS = 6000;
const MAX_DOCS = 20;
const MAX_FILE_BYTES = 250 * 1024;
const MAX_FILE_CHARS = 20_000;

const IGNORED_TREE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  'target',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
]);

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env(?:$|\.)/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^secrets.*\.(?:json|ya?ml|txt)$/i,
  /credential/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /\.(?:pem|key|p12|pfx)$/i,
];

const TEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc', '.org',
  '.json', '.jsonc', '.json5', '.yml', '.yaml', '.toml', '.xml', '.plist',
  '.html', '.htm', '.xhtml', '.css', '.scss', '.sass', '.less',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.astro',
  '.py', '.pyi', '.rb', '.php', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.m', '.mm',
  '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.cs', '.fs', '.lua', '.pl', '.r', '.scala', '.dart', '.ex', '.exs',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.sql', '.graphql', '.gql', '.proto',
  '.csv', '.tsv', '.ini', '.cfg', '.conf',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tif', '.tiff', '.psd', '.ai', '.sketch', '.fig', '.heic', '.avif',
  '.pdf', '.zip', '.gz', '.tgz', '.bz2', '.xz', '.tar', '.rar', '.7z',
  '.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.mp4', '.mov', '.avi', '.mkv', '.webm', '.wmv',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.dat', '.class', '.jar', '.war', '.o', '.obj', '.a', '.lib', '.wasm', '.pyc',
  '.db', '.sqlite', '.sqlite3', '.iso', '.dmg', '.msi', '.pkg', '.deb', '.rpm',
]);

function failure(error: unknown): ToolResult {
  if (error instanceof XuemintError) {
    return { ok: false, code: error.code, message: error.message, details: error.details };
  }
  return { ok: false, code: 'IO_FAILED', message: error instanceof Error ? error.message : String(error) };
}

/* ------------------------------------------------------------------ */
/* Web reading                                                         */
/* ------------------------------------------------------------------ */

type TextFetchRequest = {
  url: string;
  timeoutMs: number;
  maxBytes: number;
  accept: string;
  acceptType(type: string): boolean;
  typeError: string;
  sizeError: string;
  timeoutError: string;
  fetchImpl: typeof fetch;
  resolver?: HostResolver;
};

type TextFetchResult = { finalUrl: string; type: string; text: string };

function mediaType(header: string | null): string {
  return (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

async function readBodyText(
  response: Response,
  maxBytes: number,
  sizeError: string,
  timeoutError: string,
  signal: AbortSignal,
): Promise<string> {
  if (response.body === null) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array | string>) {
      const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
      total += bytes.byteLength;
      if (total > maxBytes) throw new XuemintError('INVALID_ARGS', sizeError);
      chunks.push(bytes);
    }
  } catch (error) {
    if (error instanceof XuemintError) throw error;
    if (signal.aborted) throw new XuemintError('INVALID_ARGS', timeoutError);
    throw new XuemintError('INVALID_ARGS', `The address could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

/**
 * Fetch text from a public URL. Every redirect hop goes back through the public-address
 * guard, credentials are never forwarded, and the body limit is enforced while it streams.
 */
async function fetchText(request: TextFetchRequest): Promise<TextFetchResult> {
  const fetcher = request.fetchImpl;
  const signal = AbortSignal.timeout(request.timeoutMs);
  let current = request.url;
  let response: Response | null = null;
  let finalUrl = '';
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await assertPublicHttpUrl(current, request.resolver);
    let got: Response;
    try {
      got = await fetcher(checked, {
        redirect: 'manual',
        signal,
        headers: { accept: request.accept, 'user-agent': USER_AGENT },
      });
    } catch (error) {
      if (signal.aborted) throw new XuemintError('INVALID_ARGS', request.timeoutError);
      throw new XuemintError('INVALID_ARGS', `The address could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (got.status >= 300 && got.status < 400) {
      const location = got.headers.get('location');
      await got.body?.cancel().catch(() => undefined);
      if (location === null) throw new XuemintError('INVALID_ARGS', 'The address redirected without a destination.');
      if (hop === MAX_REDIRECTS) throw new XuemintError('INVALID_ARGS', 'The address redirected too many times.');
      let next: URL;
      try {
        next = new URL(location, checked);
      } catch {
        throw new XuemintError('INVALID_ARGS', 'The address redirected to an invalid destination.');
      }
      current = next.href;
      continue;
    }
    response = got;
    finalUrl = checked.href;
    break;
  }
  if (response === null) throw new XuemintError('INVALID_ARGS', 'The address could not be read.');
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new XuemintError('INVALID_ARGS', `The address answered with ${response.status}.`);
  }
  const type = mediaType(response.headers.get('content-type'));
  if (!request.acceptType(type)) {
    await response.body?.cancel().catch(() => undefined);
    throw new XuemintError('INVALID_ARGS', request.typeError);
  }
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > request.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new XuemintError('INVALID_ARGS', request.sizeError);
  }
  const text = await readBodyText(response, request.maxBytes, request.sizeError, request.timeoutError, signal);
  return { finalUrl, type, text };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', bull: '•', times: '×', deg: '°', euro: '€', pound: '£', yen: '¥', cent: '¢',
  laquo: '«', raquo: '»', rarr: '→', larr: '←', uarr: '↑', darr: '↓', ensp: ' ', emsp: ' ', thinsp: ' ',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const hex = entity[1] === 'x' || entity[1] === 'X';
      const code = hex ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Strip tags first, then decode, so escaped markup stays visible as text. */
function readableFromHtml(value: string): string {
  return collapse(decodeEntities(value.replace(/<[^>]*>/g, ' ')));
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const name = (match[1] ?? '').toLowerCase();
    if (name === '' || name in attrs) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

const HEX_COLOR = /#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi;

function countColors(source: string, counts: Map<string, number>): void {
  for (const match of source.matchAll(HEX_COLOR)) {
    let hex = match[0].slice(1).toLowerCase();
    if (hex.length === 3) {
      const [r = '', g = '', b = ''] = hex;
      hex = `${r}${r}${g}${g}${b}${b}`;
    }
    const color = `#${hex}`;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
}

/**
 * Frequency-rank hex colours. Pure black and white are still kept, but ranked after the
 * chromatic colours so a brand palette is not crowded out by a page's default neutrals.
 */
function rankColors(counts: Map<string, number>): string[] {
  const neutrals = new Set(['#000000', '#ffffff']);
  return [...counts.entries()]
    .sort(([left, a], [right, b]) => {
      const neutral = Number(neutrals.has(left)) - Number(neutrals.has(right));
      if (neutral !== 0) return neutral;
      if (a !== b) return b - a;
      return left.localeCompare(right);
    })
    .slice(0, MAX_COLORS)
    .map(([color]) => color);
}

function resolveCandidates(base: URL, groups: string[][]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const group of groups) {
    for (const raw of group) {
      const value = raw.trim();
      if (value === '' || value.toLowerCase().startsWith('data:')) continue;
      let resolved: URL;
      try {
        resolved = new URL(value, base);
      } catch {
        continue;
      }
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      if (seen.has(resolved.href)) continue;
      seen.add(resolved.href);
      result.push(resolved.href);
      if (result.length >= MAX_LOGOS) return result;
    }
  }
  return result;
}

type PageMetadata = {
  title: string;
  description: string;
  siteName: string;
  themeColor: string;
  ogImage: string;
  iconHrefs: string[];
  stylesheetHrefs: string[];
  logoSrcs: string[];
  inlineCss: string[];
  headings: string[];
  text: string;
  truncated: boolean;
};

function extractMetadata(html: string): PageMetadata {
  let titleTag = '';
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  if (titleMatch !== null) titleTag = collapse(decodeEntities(titleMatch[1] ?? ''));

  let description = '';
  let ogTitle = '';
  let ogDescription = '';
  let ogSiteName = '';
  let applicationName = '';
  let themeColor = '';
  let ogImage = '';

  for (const match of html.matchAll(/<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    const key = (attrs.name ?? attrs.property ?? attrs.itemprop ?? '').trim().toLowerCase();
    const content = collapse(attrs.content ?? '');
    if (key === '' || content === '') continue;
    if (key === 'description' && description === '') description = content;
    else if (key === 'og:title' && ogTitle === '') ogTitle = content;
    else if (key === 'og:description' && ogDescription === '') ogDescription = content;
    else if (key === 'og:site_name' && ogSiteName === '') ogSiteName = content;
    else if (key === 'application-name' && applicationName === '') applicationName = content;
    else if (key === 'theme-color' && themeColor === '') themeColor = content;
    else if (key === 'og:image' && ogImage === '') ogImage = content;
  }

  const iconHrefs: string[] = [];
  const stylesheetHrefs: string[] = [];
  for (const match of html.matchAll(/<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    const rel = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter((part) => part !== '');
    const href = (attrs.href ?? '').trim();
    if (href === '' || rel.length === 0) continue;
    if (rel.includes('icon') || rel.includes('apple-touch-icon') || rel.includes('shortcut')) iconHrefs.push(href);
    else if (rel.includes('stylesheet')) stylesheetHrefs.push(href);
  }

  const logoSrcs: string[] = [];
  for (const match of html.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    const src = (attrs.src ?? '').trim();
    if (src === '') continue;
    const alt = (attrs.alt ?? '').toLowerCase();
    if (alt.includes('logo') || src.toLowerCase().includes('logo')) logoSrcs.push(src);
  }

  const inlineCss: string[] = [];
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) inlineCss.push(match[1] ?? '');
  for (const match of html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) inlineCss.push(match[1] ?? match[2] ?? '');

  const headings: string[] = [];
  const seenHeadings = new Set<string>();
  for (const match of html.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]\s*>/gi)) {
    const heading = readableFromHtml(match[1] ?? '');
    if (heading === '' || seenHeadings.has(heading)) continue;
    seenHeadings.add(heading);
    headings.push(heading);
    if (headings.length >= MAX_HEADINGS) break;
  }

  const withoutHidden = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const readable = readableFromHtml(withoutHidden);
  const truncated = readable.length > MAX_TEXT_CHARS;

  return {
    title: titleTag !== '' ? titleTag : ogTitle,
    description: description !== '' ? description : ogDescription,
    siteName: ogSiteName !== '' ? ogSiteName : applicationName,
    themeColor,
    ogImage,
    iconHrefs,
    stylesheetHrefs,
    logoSrcs,
    inlineCss,
    headings,
    text: truncated ? readable.slice(0, MAX_TEXT_CHARS) : readable,
    truncated,
  };
}

type WebReadData = {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  siteName: string;
  themeColor: string;
  logoCandidates: string[];
  colors: string[];
  headings: string[];
  text: string;
  truncated: boolean;
};

function plainTextData(url: string, finalUrl: string, raw: string): WebReadData {
  const readable = collapse(raw);
  const truncated = readable.length > MAX_TEXT_CHARS;
  return {
    url,
    finalUrl,
    title: '',
    description: '',
    siteName: '',
    themeColor: '',
    logoCandidates: [],
    colors: [],
    headings: [],
    text: truncated ? readable.slice(0, MAX_TEXT_CHARS) : readable,
    truncated,
  };
}

async function readWebPage(url: string, deps: ResearchToolDeps): Promise<WebReadData> {
  const fetcher = deps.fetchImpl ?? fetch;
  const page = await fetchText({
    url,
    fetchImpl: fetcher,
    resolver: deps.resolver,
    timeoutMs: WEB_TIMEOUT_MS,
    maxBytes: MAX_PAGE_BYTES,
    accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
    acceptType: (type) => type === 'text/html' || type === 'application/xhtml+xml' || type === 'text/plain',
    typeError: 'The address is not a readable web page; it must be HTML or plain text.',
    sizeError: 'The page is larger than the 600 KB reading limit.',
    timeoutError: 'The page took too long to answer.',
  });
  if (page.type === 'text/plain') return plainTextData(url, page.finalUrl, page.text);

  const finalUrl = new URL(page.finalUrl);
  const meta = extractMetadata(page.text);
  const logoCandidates = resolveCandidates(finalUrl, [
    meta.iconHrefs,
    meta.ogImage === '' ? [] : [meta.ogImage],
    meta.logoSrcs,
  ]);

  const colorCounts = new Map<string, number>();
  for (const css of meta.inlineCss) countColors(css, colorCounts);

  const sheets: URL[] = [];
  const seenSheets = new Set<string>();
  for (const raw of meta.stylesheetHrefs) {
    let sheet: URL;
    try {
      sheet = new URL(raw, finalUrl);
    } catch {
      continue;
    }
    if (sheet.protocol !== 'http:' && sheet.protocol !== 'https:') continue;
    if (sheet.origin !== finalUrl.origin) continue;
    if (seenSheets.has(sheet.href)) continue;
    seenSheets.add(sheet.href);
    sheets.push(sheet);
    if (sheets.length >= MAX_CSS_SHEETS) break;
  }
  for (const sheet of sheets) {
    try {
      const css = await fetchText({
        url: sheet.href,
        fetchImpl: fetcher,
        resolver: deps.resolver,
        timeoutMs: CSS_TIMEOUT_MS,
        maxBytes: MAX_CSS_BYTES,
        accept: 'text/css,*/*;q=0.1',
        acceptType: (type) => type.startsWith('text/') || type === 'application/octet-stream',
        typeError: 'The stylesheet is not text.',
        sizeError: 'The stylesheet is larger than the reading limit.',
        timeoutError: 'The stylesheet took too long to answer.',
      });
      countColors(css.text, colorCounts);
    } catch {
      // A missing or refused stylesheet only costs us some colour hints.
    }
  }

  return {
    url,
    finalUrl: page.finalUrl,
    title: meta.title,
    description: meta.description,
    siteName: meta.siteName,
    themeColor: meta.themeColor,
    logoCandidates,
    colors: rankColors(colorCounts),
    headings: meta.headings,
    text: meta.text,
    truncated: meta.truncated,
  };
}

/* ------------------------------------------------------------------ */
/* Directory inspection                                                */
/* ------------------------------------------------------------------ */

type TreeEntry = { path: string; kind: 'dir' | 'file'; size?: number };
type ReadmeInfo = { file: string; text: string } | null;
type InspectedFile = { path: string; text: string; truncated: boolean };

type DirectoryInspectData = {
  dir: string;
  entries: TreeEntry[];
  truncatedTree: boolean;
  readme: ReadmeInfo;
  docs: string[];
  manifest: Record<string, unknown> | null;
  file?: InspectedFile;
};

async function readHead(absolute: string, maxBytes: number): Promise<{ bytes: Uint8Array; total: number }> {
  const handle = await open(absolute, 'r');
  try {
    const info = await handle.stat();
    const length = Math.min(info.size, maxBytes);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const result = await handle.read(buffer, read, length - read, read);
      if (result.bytesRead <= 0) break;
      read += result.bytesRead;
    }
    return { bytes: buffer.subarray(0, read), total: info.size };
  } finally {
    await handle.close();
  }
}

async function resolveDirectory(input: string, root: string): Promise<string> {
  const dirAbs = isAbsolute(input) ? resolve(input) : resolve(root, input);
  let info: Stats;
  try {
    info = await stat(dirAbs);
  } catch {
    throw new XuemintError('INVALID_ARGS', `The software directory could not be found: ${input}`);
  }
  if (!info.isDirectory()) {
    throw new XuemintError('INVALID_ARGS', `The path is not a directory: ${input}`);
  }
  return dirAbs;
}

/** Extensionless or unknown-extension files must still look like text, not just lack NUL bytes. */
function looksBinary(head: Uint8Array): boolean {
  if (head.length === 0) return false;
  let controls = 0;
  for (const byte of head) {
    if (byte === 9 || byte === 10 || byte === 13) continue;
    if (byte < 32 || byte === 127) controls += 1;
  }
  return controls * 10 > head.length;
}

function assertInspectablePath(relPosix: string): void {
  const lower = relPosix.toLowerCase();
  const segments = lower.split('/');
  if (lower.includes('.git') || lower.includes('.xuemint') || segments.includes('node_modules')) {
    throw new XuemintError('INVALID_ARGS', 'That path is inside a private or generated directory and cannot be read.');
  }
  const name = segments[segments.length - 1] ?? '';
  if (SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(name))) {
    throw new XuemintError('INVALID_ARGS', 'That file looks like a secret or credential file and cannot be read.');
  }
}

async function readInspectedFile(dirAbs: string, requested: string): Promise<InspectedFile> {
  if (isAbsolute(requested)) {
    throw new XuemintError('INVALID_ARGS', 'The file path must be relative to the inspected directory.');
  }
  const target = resolve(dirAbs, requested);
  const rel = relative(dirAbs, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new XuemintError('INVALID_ARGS', 'The file must stay inside the inspected directory.');
  }
  const relPosix = rel.split(sep).join('/');
  assertInspectablePath(relPosix);

  let realDir: string;
  try {
    realDir = await realpath(dirAbs);
  } catch {
    throw new XuemintError('INVALID_ARGS', 'The software directory could not be read.');
  }
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    throw new XuemintError('INVALID_ARGS', `The file could not be found: ${requested}`);
  }
  const realRel = relative(realDir, realTarget);
  if (realRel === '' || realRel.startsWith('..') || isAbsolute(realRel)) {
    throw new XuemintError('INVALID_ARGS', 'The file must stay inside the inspected directory.');
  }
  /* Check the resolved path too, so a symlink cannot smuggle a secret or hidden folder in. */
  assertInspectablePath(realRel.split(sep).join('/'));

  let info: Stats;
  try {
    info = await stat(realTarget);
  } catch {
    throw new XuemintError('INVALID_ARGS', `The file could not be read: ${requested}`);
  }
  if (!info.isFile()) {
    throw new XuemintError('INVALID_ARGS', `The path is not a file: ${requested}`);
  }
  if (info.size > MAX_FILE_BYTES) {
    throw new XuemintError('INVALID_ARGS', 'The file is larger than the 250 KB reading limit.');
  }

  let bytes: Uint8Array;
  try {
    bytes = (await readHead(realTarget, MAX_FILE_BYTES)).bytes;
  } catch {
    throw new XuemintError('INVALID_ARGS', `The file could not be read: ${requested}`);
  }
  const extension = extname(realRel).toLowerCase();
  if (BINARY_EXTENSIONS.has(extension)) {
    throw new XuemintError('INVALID_ARGS', 'The file appears to be binary and cannot be read as text.');
  }
  const head = bytes.subarray(0, 4096);
  if (head.includes(0)) {
    throw new XuemintError('INVALID_ARGS', 'The file appears to be binary and cannot be read as text.');
  }
  if (!TEXT_EXTENSIONS.has(extension) && looksBinary(head)) {
    throw new XuemintError('INVALID_ARGS', 'The file appears to be binary and cannot be read as text.');
  }
  const decoded = new TextDecoder('utf-8').decode(bytes);
  const truncated = decoded.length > MAX_FILE_CHARS;
  return { path: relPosix, text: truncated ? decoded.slice(0, MAX_FILE_CHARS) : decoded, truncated };
}

async function readPackageManifest(absolute: string): Promise<Record<string, unknown> | null> {
  try {
    const head = await readHead(absolute, MAX_FILE_BYTES);
    const data = JSON.parse(new TextDecoder('utf-8').decode(head.bytes)) as unknown;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    const manifest: Record<string, unknown> = {};
    for (const key of ['name', 'description', 'version', 'homepage'] as const) {
      if (typeof record[key] === 'string') manifest[key] = record[key];
    }
    if (Array.isArray(record.keywords)) {
      const keywords = record.keywords.filter((item): item is string => typeof item === 'string');
      if (keywords.length > 0) manifest.keywords = keywords;
    }
    const repository = record.repository;
    if (typeof repository === 'string') manifest.repository = repository;
    else if (typeof repository === 'object' && repository !== null && !Array.isArray(repository)) {
      const url = (repository as Record<string, unknown>).url;
      if (typeof url === 'string') manifest.repository = url;
    }
    return Object.keys(manifest).length > 0 ? manifest : null;
  } catch {
    return null;
  }
}

async function readTomlManifest(absolute: string): Promise<Record<string, unknown> | null> {
  try {
    const head = await readHead(absolute, 60 * 1024);
    const lines = new TextDecoder('utf-8').decode(head.bytes).split(/\r?\n/).slice(0, 60);
    const manifest: Record<string, unknown> = {};
    for (const line of lines) {
      const match = /^\s*(name|description)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
      if (match === null) continue;
      const key = match[1] as 'name' | 'description';
      const value = (match[2] ?? match[3] ?? '').trim();
      if (value !== '' && manifest[key] === undefined) manifest[key] = value;
    }
    return Object.keys(manifest).length > 0 ? manifest : null;
  } catch {
    return null;
  }
}

async function inspectDirectory(
  parsed: { path: string; file?: string },
  deps: ResearchToolDeps,
): Promise<DirectoryInspectData> {
  const dirAbs = await resolveDirectory(parsed.path, deps.root);
  const entries: TreeEntry[] = [];
  let truncatedTree = false;

  const walk = async (absolute: string, prefix: string, depth: number): Promise<void> => {
    let children: Dirent[];
    try {
      children = await readdir(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (entries.length >= MAX_TREE_ENTRIES) {
        truncatedTree = true;
        return;
      }
      if (child.name.startsWith('.')) continue;
      if (!child.isDirectory() && !child.isFile()) continue;
      const rel = prefix === '' ? child.name : `${prefix}/${child.name}`;
      if (child.isDirectory()) {
        if (IGNORED_TREE_DIRS.has(child.name.toLowerCase())) continue;
        entries.push({ path: rel, kind: 'dir' });
        if (depth < MAX_TREE_DEPTH) {
          await walk(join(absolute, child.name), rel, depth + 1);
        } else {
          try {
            const probe = await readdir(join(absolute, child.name));
            if (probe.some((name) => !name.startsWith('.'))) truncatedTree = true;
          } catch {
            // An unreadable nested folder simply has nothing more to show.
          }
        }
        continue;
      }
      try {
        const info = await stat(join(absolute, child.name));
        if (!info.isFile()) continue;
        entries.push({ path: rel, kind: 'file', size: info.size });
      } catch {
        // The file vanished or cannot be statted; skip it rather than fail the inspection.
      }
    }
  };
  await walk(dirAbs, '', 1);

  const rootFiles = entries
    .filter((entry) => entry.kind === 'file' && !entry.path.includes('/'))
    .map((entry) => entry.path);
  const pickRootFile = (names: string[]): string | undefined => {
    const byLower = new Map<string, string>();
    for (const name of rootFiles) {
      const lower = name.toLowerCase();
      if (!byLower.has(lower)) byLower.set(lower, name);
    }
    for (const wanted of names) {
      const hit = byLower.get(wanted.toLowerCase());
      if (hit !== undefined) return hit;
    }
    return undefined;
  };

  let readme: ReadmeInfo = null;
  const readmeName = pickRootFile(['README.md', 'readme.md', 'README.txt', 'README']);
  if (readmeName !== undefined) {
    try {
      const head = await readHead(join(dirAbs, readmeName), MAX_README_CHARS * 4);
      const decoded = new TextDecoder('utf-8').decode(head.bytes);
      readme = { file: readmeName, text: decoded.length > MAX_README_CHARS ? decoded.slice(0, MAX_README_CHARS) : decoded };
    } catch {
      readme = null;
    }
  }

  const docs: string[] = [];
  try {
    const docsAbs = join(dirAbs, 'docs');
    const docsInfo = await stat(docsAbs);
    if (docsInfo.isDirectory()) {
      const docEntries = await readdir(docsAbs, { withFileTypes: true });
      const names = docEntries
        .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && /\.(?:md|mdx)$/i.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
      for (const name of names) {
        docs.push(`docs/${name}`);
        if (docs.length >= MAX_DOCS) break;
      }
    }
  } catch {
    // No docs directory is normal for many projects.
  }

  let manifest: Record<string, unknown> | null = null;
  const packageName = pickRootFile(['package.json']);
  if (packageName !== undefined) manifest = await readPackageManifest(join(dirAbs, packageName));
  if (manifest === null) {
    const cargoName = pickRootFile(['Cargo.toml']);
    if (cargoName !== undefined) manifest = await readTomlManifest(join(dirAbs, cargoName));
  }
  if (manifest === null) {
    const pyprojectName = pickRootFile(['pyproject.toml']);
    if (pyprojectName !== undefined) manifest = await readTomlManifest(join(dirAbs, pyprojectName));
  }

  const data: DirectoryInspectData = { dir: dirAbs, entries, truncatedTree, readme, docs, manifest };
  if (parsed.file !== undefined) data.file = await readInspectedFile(dirAbs, parsed.file);
  return data;
}

/* ------------------------------------------------------------------ */
/* Tool definitions                                                    */
/* ------------------------------------------------------------------ */

const WEB_READ = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    url: z.string().min(1).max(2000).describe('Public http(s) address of the website to read.'),
  })
  .strict();

const DIRECTORY_INSPECT = z
  .object({
    project: z.string().min(1).describe('Project directory: absolute, or relative to the studio root.'),
    path: z
      .string()
      .min(1)
      .max(1000)
      .describe('Software directory to inspect: absolute, or relative to the studio root.'),
    file: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe('Optional relative path of one text file inside the directory to read.'),
  })
  .strict();

/**
 * Read-only research tools for the integration promo skill: one reads a public website's
 * branding and copy, the other inspects a local software directory and one safe text file.
 * Both report the project's current revision, because a read must never move the timeline.
 */
export function researchTools(deps: ResearchToolDeps): ToolDefinition[] {
  const webRead: ToolDefinition = {
    name: 'web_read',
    title: 'web.read',
    description:
      'Read a public web page and return its branding and copy: title, description, site name, theme colour, logo candidates, dominant hex colours, headings, and readable text. Use it on the product website before writing a promo.',
    inputSchema: WEB_READ,
    annotations: { title: 'web.read', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(args) {
      try {
        const parsed = WEB_READ.parse(args);
        const store = await deps.storeFor(parsed.project);
        const data = await readWebPage(parsed.url, deps);
        return { ok: true, revision: store.read().revision, data };
      } catch (error) {
        return failure(error);
      }
    },
  };

  const directoryInspect: ToolDefinition = {
    name: 'directory_inspect',
    title: 'directory.inspect',
    description:
      'Inspect a local software directory before making a promo: a bounded file tree (build folders and hidden entries skipped), README, top-level docs list, manifest summary, and optionally one readable text file inside it. Never returns secrets or credential files.',
    inputSchema: DIRECTORY_INSPECT,
    annotations: { title: 'directory.inspect', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(args) {
      try {
        const parsed = DIRECTORY_INSPECT.parse(args);
        const store = await deps.storeFor(parsed.project);
        const data = await inspectDirectory(parsed, deps);
        return { ok: true, revision: store.read().revision, data };
      } catch (error) {
        return failure(error);
      }
    },
  };

  return [webRead, directoryInspect];
}
