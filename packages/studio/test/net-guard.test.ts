import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { isPrivateAddress, isPrivateHostname, parseHttpUrl, sanitizeFilename, assertContainedPath, assertPublicHttpUrl } from '../src/net/guard.js';

it('accepts only absolute web URLs', () => {
  expect(parseHttpUrl('https://example.test/a.mp4').hostname).toBe('example.test');
  expect(() => parseHttpUrl('file:///etc/passwd')).toThrow(/http/);
  expect(() => parseHttpUrl('https://user:pass@example.test/a')).toThrow(/credentials/);
});

it('recognizes private IPv4 and IPv6 ranges', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.1.1', '192.168.1.2', '169.254.1.1', '100.64.0.1', '224.0.0.1', '::1', 'fd00::1', 'fe80::1']) {
    expect(isPrivateAddress(address), address).toBe(true);
  }
  expect(isPrivateAddress('93.184.216.34')).toBe(false);
});

it('rejects local names and private DNS answers', async () => {
  expect(isPrivateHostname('localhost')).toBe(true);
  expect(isPrivateHostname('printer.local')).toBe(true);
  await expect(assertPublicHttpUrl('http://127.0.0.1/a', async () => ['127.0.0.1'])).rejects.toThrow(/private/i);
  await expect(assertPublicHttpUrl('http://example.test/a', async () => ['10.0.0.4'])).rejects.toThrow(/private/);
  await expect(assertPublicHttpUrl('http://example.test/a', async () => ['93.184.216.34'])).resolves.toBeInstanceOf(URL);
});

it('contains paths and sanitizes download names', () => {
  expect(assertContainedPath(resolve('/tmp/project'), 'assets/a.mp4')).toBe(resolve('/tmp/project', 'assets/a.mp4'));
  expect(() => assertContainedPath(resolve('/tmp/project'), '../escape')).toThrow(/inside/);
  expect(sanitizeFilename('../../evil name!.mp4')).toBe('evil-name-.mp4');
  expect(sanitizeFilename('..')).toBe('asset');
});