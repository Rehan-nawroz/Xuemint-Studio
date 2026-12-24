import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url));

describe('studio environment token (B6)', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  it('uses XUEMINT_STUDIO_TOKEN instead of generating a fresh token', async () => {
    root = await mkdtemp(join(tmpdir(), 'xuemint env token '));
    const token = 'scripted-token-1234567890abcdef';
    const child = spawn(process.execPath, [entry], {
      env: { ...process.env, XUEMINT_STUDIO_ROOT: root, XUEMINT_STUDIO_PORT: '0', XUEMINT_STUDIO_TOKEN: token },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const line = await new Promise<string>((resolve, reject) => {
        let out = '';
        const timer = setTimeout(() => reject(new Error(`Studio printed no startup line (stdout: ${out})`)), 30000);
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          const newline = out.indexOf('\n');
          if (newline >= 0) {
            clearTimeout(timer);
            resolve(out.slice(0, newline).trim());
          }
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Studio exited with code ${String(code)}`));
        });
      });
      const match = /listening at (http:\/\/\S+?)\?token=(\S+)/.exec(line);
      expect(match).not.toBeNull();
      const studioUrl = match![1]!.endsWith('/') ? match![1]! : `${match![1]}/`;
      expect(decodeURIComponent(match![2]!)).toBe(token);

      const allowed = await fetch(`${studioUrl}api/projects`, { headers: { authorization: `Bearer ${token}` } });
      expect(allowed.status).toBe(200);
      const refused = await fetch(`${studioUrl}api/projects`, { headers: { authorization: 'Bearer wrong-token' } });
      expect(refused.status).toBe(401);
    } finally {
      if (child.exitCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill();
        await exited;
      }
    }
  }, 45000);
});
