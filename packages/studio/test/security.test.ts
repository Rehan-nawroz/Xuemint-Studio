import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, rawGet, stop, type Boot } from './helpers.js';
import { isLoopbackHost, isLoopbackOrigin, newToken, tokenEquals } from '../src/security.js';

let target: Boot;

beforeEach(async () => {
  target = await boot();
});

afterEach(async () => {
  await stop(target);
});

describe('tokens', () => {
  it('makes 24 random bytes as base64url', () => {
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(newToken()).not.toBe(newToken());
  });

  it('compares hashed values and treats a missing token as wrong', () => {
    expect(tokenEquals('abc', 'abc')).toBe(true);
    expect(tokenEquals('abc', 'abd')).toBe(false);
    expect(tokenEquals(undefined, 'abc')).toBe(false);
    expect(tokenEquals('', '')).toBe(false);
  });
});

describe('hosts and origins', () => {
  it('accepts only loopback on the listening port', () => {
    expect(isLoopbackHost('127.0.0.1:4321', 4321)).toBe(true);
    expect(isLoopbackHost('localhost:4321', 4321)).toBe(true);
    expect(isLoopbackHost('[::1]:4321', 4321)).toBe(true);
    expect(isLoopbackHost('127.0.0.1:4322', 4321)).toBe(false);
    expect(isLoopbackHost('evil.example:4321', 4321)).toBe(false);
    expect(isLoopbackHost(undefined, 4321)).toBe(false);
  });

  it('accepts only loopback origins', () => {
    expect(isLoopbackOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(isLoopbackOrigin('http://localhost:4321')).toBe(true);
    expect(isLoopbackOrigin('https://evil.example')).toBe(false);
    expect(isLoopbackOrigin('nope')).toBe(false);
  });
});

describe('the API boundary', () => {
  it('refuses the API without the token cookie', async () => {
    const response = await fetch(`${target.studio.url}api/projects`);
    expect(response.status).toBe(401);
    expect(((await response.json()) as any).error.code).toBe('UNAUTHORIZED');
  });

  it('accepts a bearer token', async () => {
    const response = await fetch(`${target.studio.url}api/projects`, {
      headers: { authorization: `Bearer ${target.studio.token}` },
    });
    expect(response.status).toBe(200);
  });

  it('sets the cookie and redirects when the launch token is right', async () => {
    const login = await fetch(`${target.studio.url}?token=${encodeURIComponent(target.studio.token)}`, { redirect: 'manual' });
    expect(login.status).toBe(302);
    expect(login.headers.get('location')).toBe('/');
    const cookie = login.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('xuemint_studio=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('refuses a wrong launch token', async () => {
    const login = await fetch(`${target.studio.url}?token=nope`, { redirect: 'manual' });
    expect(login.status).toBe(401);
    expect(((await login.json()) as any).error.code).toBe('UNAUTHORIZED');
  });

  it('refuses a mutation without the studio header', async () => {
    const created = await createProject(target);
    const response = await fetch(`${target.studio.url}api/projects/${created.body.project.dir}/ops`, {
      method: 'POST',
      headers: { cookie: target.cookie, 'content-type': 'application/json', origin: 'http://127.0.0.1:9999' },
      body: JSON.stringify({ ops: [], baseRevision: 0 }),
    });
    expect(response.status).toBe(403);
  });

  it('refuses a mutation from a foreign origin even with the header', async () => {
    const created = await createProject(target);
    const response = await call(
      target,
      'POST',
      `api/projects/${created.body.project.dir}/ops`,
      { ops: [], baseRevision: 0 },
      { origin: 'https://evil.example' },
    );
    expect(response.status).toBe(403);
  });

  it('refuses a host that is not the loopback listener', async () => {
    const response = await rawGet(`${target.studio.url}api/projects`, { cookie: target.cookie, host: 'evil.example' });
    expect(response.status).toBe(403);
  });
});
