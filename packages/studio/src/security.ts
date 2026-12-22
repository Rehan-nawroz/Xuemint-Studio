import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Everything the Studio serves may only talk to itself; the UI needs no CDN. */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' blob:; connect-src 'self'";

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Hash both sides first, so a length difference cannot show up in the timing. */
export function tokenEquals(given: string | undefined, expected: string): boolean {
  if (given === undefined || given === '' || expected === '') return false;
  const left = createHash('sha256').update(given).digest();
  const right = createHash('sha256').update(expected).digest();
  return timingSafeEqual(left, right);
}

export function isLoopbackHost(host: string | undefined, port: number): boolean {
  if (host === undefined || host === '') return false;
  let url: URL;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return false;
  }
  if (!LOOPBACK.has(url.hostname)) return false;
  const effective = url.port === '' ? 80 : Number(url.port);
  return effective === port;
}

/** The dev server proxies to the API from another loopback port, so only the host is checked. */
export function isLoopbackOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return false;
  try {
    return LOOPBACK.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}
