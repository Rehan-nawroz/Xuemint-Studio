import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendText } from '../body.js';
import { CONTENT_SECURITY_POLICY } from '../security.js';
import { fileExists } from './projects.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const HINT = 'The Studio UI is not built. Run pnpm --filter @mintdit/ui build, or point MINTDIT_STUDIO_UI at a built UI directory.';

/** Only the page itself and its asset tree are public; everything else is an API route. */
export async function serveUi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  uiDir: string | undefined,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') return false;
  const wantsPage = url.pathname === '/';
  const wantsAsset =
    url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/') || url.pathname.startsWith('/previews/');
  if (!wantsPage && !wantsAsset) return false;
  if (uiDir === undefined) {
    sendText(res, 503, HINT);
    return true;
  }
  const relative = wantsPage ? 'index.html' : url.pathname.slice(1);
  const base = resolve(uiDir);
  const file = resolve(join(base, relative));
  if (file !== join(base, relative) || !file.startsWith(`${base}${sep}`)) {
    sendText(res, 404, 'Not found');
    return true;
  }
  if (!(await fileExists(file))) {
    if (wantsPage) {
      sendText(res, 503, HINT);
    } else {
      sendText(res, 404, 'Not found');
    }
    return true;
  }
  const data = await readFile(file);
  res.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': data.length,
    'content-security-policy': CONTENT_SECURITY_POLICY,
    'cache-control': wantsAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  res.end(method === 'HEAD' ? undefined : data);
  return true;
}
