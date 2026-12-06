import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { XuemintError } from '@xuemint/schema';

export const MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

export type HostResolver = (hostname: string) => Promise<string[]>;

const BLOCKED_HOST_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

/** Parse an absolute web URL and refuse credentials, odd ports and non-HTTP schemes. */
export function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new XuemintError('INVALID_ARGS', 'Enter a valid web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new XuemintError('INVALID_ARGS', 'Only http and https addresses can be imported.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new XuemintError('INVALID_ARGS', 'Addresses with embedded credentials are not allowed.');
  }
  if (url.hostname === '') throw new XuemintError('INVALID_ARGS', 'The address has no host.');
  return url;
}

export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    const [a = 0, b = 0] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const value = address.toLowerCase();
    if (value === '::' || value === '::1') return true;
    if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7));
    if (value.startsWith('fc') || value.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(value)) return true;
    if (value.startsWith('ff')) return true;
    return false;
  }
  return true;
}

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host === 'localhost.localdomain') return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (isIP(host) !== 0) return isPrivateAddress(host);
  return false;
}

async function systemResolve(hostname: string): Promise<string[]> {
  const entries = await lookup(hostname, { all: true, verbatim: true });
  return entries.map((entry) => entry.address);
}

/** Refuse URLs that point into the local machine or a private network. */
export async function assertPublicHttpUrl(raw: string, resolver: HostResolver = systemResolve): Promise<URL> {
  const url = parseHttpUrl(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isPrivateHostname(host)) {
    throw new XuemintError('INVALID_ARGS', 'Private and local network addresses cannot be imported.');
  }
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new XuemintError('INVALID_ARGS', 'The address could not be resolved.');
  }
  if (addresses.length === 0 || addresses.some((address) => isPrivateAddress(address))) {
    throw new XuemintError('INVALID_ARGS', 'The address resolves to a private or local network.');
  }
  return url;
}

/** Resolve a caller path and prove it stays under root; returns the absolute path. */
export function assertContainedPath(root: string, candidate: string): string {
  const base = resolve(root);
  const target = resolve(base, candidate);
  const rel = relative(base, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new XuemintError('INVALID_ARGS', 'The path must point inside the project.');
  }
  return target;
}

/** A safe local name for a downloaded file; never trust a remote filename. */
export function sanitizeFilename(name: string, fallback = 'asset'): string {
  const cleaned = basename(name)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+/, '')
    .replace(/-+/g, '-')
    .slice(0, 120)
    .replace(/[.-]+$/, '');
  return cleaned === '' ? fallback : cleaned;
}