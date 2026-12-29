import { createConnection } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProjectAt } from '@xuemint/core';
import { findChrome } from '@xuemint/render';
import { startStudio, type StudioHandle } from '../src/start.js';
import { controlPortFromArgv, controlProof } from '../src/control-server.js';

type Reply = { id: unknown; ok: boolean; result?: any; error?: string };

type Connection = {
  ready: Promise<void>;
  ended: Promise<void>;
  send(value: unknown): void;
  sendRaw(data: Buffer): void;
  next(): Promise<Reply>;
  close(): void;
};

function connect(port: number): Connection {
  const socket = createConnection({ host: '127.0.0.1', port });
  let buffer = '';
  const replies: Reply[] = [];
  const waiters: Array<(reply: Reply) => void> = [];
  let endedResolve!: () => void;
  const ended = new Promise<void>((resolve) => {
    endedResolve = resolve;
  });
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (line.trim() === '') continue;
      const parsed = JSON.parse(line) as Reply;
      const waiter = waiters.shift();
      if (waiter !== undefined) waiter(parsed);
      else replies.push(parsed);
    }
  });
  socket.on('close', () => endedResolve());
  socket.on('error', () => undefined);
  const ready = new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('error', reject);
  });
  return {
    ready,
    ended,
    send(value: unknown) {
      socket.write(typeof value === 'string' ? value : `${JSON.stringify(value)}\n`);
    },
    sendRaw(data: Buffer) {
      socket.write(data);
    },
    next() {
      const queued = replies.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise<Reply>((resolve) => waiters.push(resolve));
    },
    close() {
      socket.destroy();
    },
  };
}

async function open(port: number): Promise<Connection> {
  const conn = connect(port);
  await conn.ready;
  return conn;
}

async function call(conn: Connection, id: unknown, method: string, params?: Record<string, unknown>): Promise<Reply> {
  conn.send({ id, method, ...(params === undefined ? {} : { params }) });
  return conn.next();
}

const FIXTURE_JS = `
let count = 0;
const countEl = document.querySelector('[data-automation-id="fixture.count"]');
document.querySelector('[data-automation-id="fixture.increment"]').addEventListener('click', () => {
  count += 1;
  countEl.textContent = String(count);
});
const nameEl = document.querySelector('[data-automation-id="fixture.name"]');
const valueEl = document.querySelector('[data-automation-id="fixture.value"]');
nameEl.addEventListener('input', () => { valueEl.textContent = nameEl.value; });
window.addEventListener('keydown', (event) => {
  document.querySelector('[data-automation-id="fixture.key"]').textContent = event.key;
});
`;

const FIXTURE_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Xuemint Fixture UI</title></head>
<body>
  <button data-automation-id="fixture.increment" aria-label="Increment">+</button>
  <span data-automation-id="fixture.count">0</span>
  <input data-automation-id="fixture.name" />
  <span data-automation-id="fixture.value"></span>
  <span data-automation-id="fixture.key">-</span>
  <script src="/assets/app.js"></script>
</body>
</html>`;

let root = '';
let uiDir = '';
let studio: StudioHandle;
let port = 0;
let token = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint-control-server-'));
  uiDir = join(root, 'ui');
  await mkdir(join(uiDir, 'assets'), { recursive: true });
  await writeFile(join(uiDir, 'index.html'), FIXTURE_HTML, 'utf8');
  await writeFile(join(uiDir, 'assets', 'app.js'), FIXTURE_JS, 'utf8');
  await createProjectAt(join(root, 'film'), { name: 'Demo', width: 320, height: 180, fps: 10 });
  studio = await startStudio({
    root,
    port: 0,
    uiDir,
    version: '9.9.9',
    controlPort: 0,
    controlDir: join(root, 'control'),
  });
  expect(studio.control).toBeDefined();
  port = studio.control!.port;
  token = studio.control!.token;
});

afterAll(async () => {
  await studio.close();
  await rm(root, { recursive: true, force: true });
});

describe('task 55 rank 7 TCP control channel', () => {
  it('writes a per-launch token file and requires authentication before anything runs', async () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const tokenFile = studio.control!.tokenFile;
    expect((await readFile(tokenFile, 'utf8')).trim()).toBe(token);
    expect((await stat(join(root, 'control', `${port}.pid`))).size).toBeGreaterThan(0);

    const conn = await open(port);
    const refused = await call(conn, 1, 'engine.commands');
    expect(refused).toEqual({ id: 1, ok: false, error: 'authentication required' });
    await conn.ended;

    const wrong = await open(port);
    const bad = await call(wrong, 'w', 'auth', { token: '0'.repeat(64) });
    expect(bad).toEqual({ id: 'w', ok: false, error: 'authentication required' });
    await wrong.ended;
  });

  it('signs in with the challenge handshake and rejects a bad proof', async () => {
    const clientNonce = randomBytes(32).toString('hex');
    const conn = await open(port);
    const challenge = await call(conn, 1, 'auth.challenge', { clientNonce });
    expect(challenge.ok).toBe(true);
    const serverNonce = challenge.result.serverNonce as string;
    expect(serverNonce).toMatch(/^[0-9a-f]{64}$/);
    expect(challenge.result.serverProof).toBe(controlProof(token, 'server', clientNonce, serverNonce));
    const proof = controlProof(token, 'client', clientNonce, serverNonce);
    const signed = await call(conn, 2, 'auth', { proof });
    expect(signed).toEqual({ id: 2, ok: true, result: { authenticated: true } });
    const again = await call(conn, 3, 'auth', { token });
    expect(again).toEqual({ id: 3, ok: false, error: 'already authenticated' });
    const commands = await call(conn, 4, 'engine.commands', { filter: 'layer.newSolid' });
    expect(commands.ok).toBe(true);
    expect(commands.result.map((command: { id: string }) => command.id)).toEqual(['layer.newSolid']);
    conn.close();

    const badNonce = randomBytes(32).toString('hex');
    const bad = await open(port);
    const badChallenge = await call(bad, 1, 'auth.challenge', { clientNonce: badNonce });
    const wrongProof = controlProof('0'.repeat(64), 'client', badNonce, badChallenge.result.serverNonce as string);
    expect(await call(bad, 2, 'auth', { proof: wrongProof })).toEqual({ id: 2, ok: false, error: 'authentication required' });
    await bad.ended;
  });

  it('runs the command catalog, state and script methods', async () => {
    const conn = await open(port);
    expect(await call(conn, 'a', 'auth', { token })).toEqual({ id: 'a', ok: true, result: { authenticated: true } });

    const listed = await call(conn, 1, 'engine.commands');
    expect(listed.ok).toBe(true);
    const ids = listed.result.map((command: { id: string }) => command.id);
    for (const id of ['layer.newSolid', 'prop.set', 'keys.easyEase', 'project.state']) expect(ids).toContain(id);

    const described = await call(conn, 2, 'engine.describe', { command: 'prop.set' });
    expect(described.ok).toBe(true);
    expect(described.result.command.id).toBe('prop.set');
    expect(described.result.schema.required).toEqual(['clipId', 'property', 'value']);

    const created = await call(conn, 3, 'engine.execute', {
      command: 'layer.newSolid',
      params: { color: '#112233', at: 0, duration: 1 },
    });
    expect(created.ok).toBe(true);
    const clipId = created.result.layer as string;
    expect(clipId).toMatch(/^clp_/);

    const moved = await call(conn, 4, 'engine.execute', {
      command: 'prop.set',
      params: { clipId, property: 'position', value: [0.25, 0.75] },
    });
    expect(moved).toEqual({ id: 4, ok: true, result: { clipId, property: 'position', value: [0.25, 0.75] } });

    const state = await call(conn, 5, 'get_state');
    expect(state.ok).toBe(true);
    expect(state.result.app).toEqual({ name: 'xuemint-studio', version: '9.9.9', commands: ids.length });
    expect(state.result.revision).toBeGreaterThan(0);
    const clip = state.result.state.tracks[0].clips[0];
    expect(clip).toMatchObject({ id: clipId, start: 0, duration: 1 });

    const scripted = await call(conn, 6, 'script.run', {
      code: `const layer = app.project.layer(${JSON.stringify(clipId)}); layer.property('x').setValue(0.4); return layer.property('x').value;`,
    });
    expect(scripted.ok).toBe(true);
    expect(scripted.result.result).toBe(0.4);
    expect(scripted.result.ops).toEqual([{ op: 'clip.update', args: { clipId, x: 0.4 } }]);

    const rawState = await call(conn, 7, 'engine.execute', { command: 'project.state' });
    expect(rawState.result.tracks[0].clips[0]).toMatchObject({ id: clipId });

    expect(await call(conn, 8, 'nope.method')).toEqual({ id: 8, ok: false, error: 'method not found: nope.method' });
    const badCommand = await call(conn, 9, 'engine.execute', { command: 'no.such.command' });
    expect(badCommand.ok).toBe(false);
    expect(badCommand.error).toMatch(/No control command/);
    conn.close();
  });

  it('renders a frame to a PNG through render.frame', async () => {
    const conn = await open(port);
    await call(conn, 0, 'auth', { token });
    const project = 'frames';
    await createProjectAt(join(root, project), { name: 'Frames', width: 320, height: 180, fps: 10 });
    const created = await call(conn, 1, 'engine.execute', {
      project,
      command: 'layer.newSolid',
      params: { color: '#FF0000', at: 0, duration: 1 },
    });
    expect(created.ok).toBe(true);
    const rendered = await call(conn, 2, 'render.frame', { project, at: 0, width: 64, out: 'out/frame.png' });
    expect(rendered.ok).toBe(true);
    expect(rendered.result).toMatchObject({ file: 'out/frame.png', at: 0, width: 64, height: 36 });
    const data = await readFile(join(root, project, 'out', 'frame.png'));
    expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const escaped = await call(conn, 3, 'render.frame', { project, at: 0, out: '../escape.png' });
    expect(escaped.ok).toBe(false);
    expect(escaped.error).toMatch(/must stay inside the project directory/);
    conn.close();
  });

  it('closes the connection on malformed requests', async () => {
    const badJson = await open(port);
    badJson.send('this is not json\n');
    const badJsonReply = await badJson.next();
    expect(badJsonReply.ok).toBe(false);
    expect(badJsonReply.error).toMatch(/closing the connection/);
    await badJson.ended;

    const noMethod = await open(port);
    noMethod.send({ id: 4, params: {} });
    const noMethodReply = await noMethod.next();
    expect(noMethodReply).toMatchObject({ id: 4, ok: false });
    expect(noMethodReply.error).toMatch(/string method; closing the connection/);
    await noMethod.ended;

    const badUtf8 = await open(port);
    badUtf8.sendRaw(Buffer.from([0xff, 0xfe, 0x0a]));
    const badUtf8Reply = await badUtf8.next();
    expect(badUtf8Reply.ok).toBe(false);
    expect(badUtf8Reply.error).toMatch(/not valid UTF-8; closing the connection/);
    await badUtf8.ended;

    const blank = await open(port);
    blank.send('\n\n');
    blank.send({ id: 'ok', method: 'auth', params: { token } });
    expect(await blank.next()).toEqual({ id: 'ok', ok: true, result: { authenticated: true } });
    blank.close();
  });

  it('drives the UI page through ui.inspect, ui.elements, ui.click, ui.type, ui.key and ui.screenshot', async () => {
    if (findChrome() === null) return;
    const conn = await open(port);
    await call(conn, 0, 'auth', { token });
    const inspected = await call(conn, 1, 'ui.inspect');
    expect(inspected.ok).toBe(true);
    expect(inspected.result.title).toBe('Xuemint Fixture UI');
    expect(inspected.result.elements).toBeGreaterThanOrEqual(4);

    const elements = await call(conn, 2, 'ui.elements', { prefix: 'fixture.' });
    expect(elements.ok).toBe(true);
    const ids = elements.result.map((element: { id: string }) => element.id);
    for (const id of ['fixture.increment', 'fixture.count', 'fixture.name', 'fixture.key']) expect(ids).toContain(id);
    const button = elements.result.find((element: { id: string }) => element.id === 'fixture.increment');
    expect(button.label).toBe('Increment');
    expect(button.rect.width).toBeGreaterThan(0);

    await call(conn, 3, 'ui.click', { id: 'fixture.increment' });
    await call(conn, 4, 'ui.click', { id: 'fixture.increment' });
    const afterClicks = await call(conn, 5, 'ui.elements', { prefix: 'fixture.count' });
    expect(afterClicks.result[0].label).toBe('2');

    await call(conn, 6, 'ui.click', { id: 'fixture.name' });
    await call(conn, 7, 'ui.type', { text: 'Ada' });
    const typed = await call(conn, 8, 'ui.elements', { prefix: 'fixture.value' });
    expect(typed.result[0].label).toBe('Ada');

    await call(conn, 9, 'ui.key', { key: 'Escape' });
    const keyed = await call(conn, 10, 'ui.elements', { prefix: 'fixture.key' });
    expect(keyed.result[0].label).toBe('Escape');

    const shot = await call(conn, 11, 'ui.screenshot', { out: 'shot.png' });
    expect(shot.ok).toBe(true);
    expect(shot.result.out).toBe(join(root, 'shot.png'));
    expect(shot.result.width).toBe(1440);
    const data = await readFile(join(root, 'shot.png'));
    expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    const crop = await call(conn, 12, 'ui.screenshot', { id: 'fixture.increment', base64: true });
    expect(crop.ok).toBe(true);
    expect(crop.result.png.length).toBeGreaterThan(20);
    expect(crop.result.out).toBeUndefined();
    conn.close();
  });

  it('parses --control and XUEMINT_CONTROL_PORT', () => {
    expect(controlPortFromArgv(['--control', '9877'], {})).toBe(9877);
    expect(controlPortFromArgv(['--control=9878'], {})).toBe(9878);
    expect(controlPortFromArgv([], { XUEMINT_CONTROL_PORT: '9879' })).toBe(9879);
    expect(controlPortFromArgv(['--control', '9877'], { XUEMINT_CONTROL_PORT: '9879' })).toBe(9877);
    expect(controlPortFromArgv([], {})).toBeUndefined();
    expect(() => controlPortFromArgv(['--control', '0'], {})).toThrow(/1 to 65535/);
    expect(() => controlPortFromArgv(['--control', '70000'], {})).toThrow(/1 to 65535/);
    expect(() => controlPortFromArgv(['--control', 'abc'], {})).toThrow(/1 to 65535/);
    expect(() => controlPortFromArgv(['--control'], {})).toThrow(/needs a port/);
    expect(() => controlPortFromArgv([], { XUEMINT_CONTROL_PORT: 'nope' })).toThrow(/1 to 65535/);
  });

  it('rejects a bad control token and removes the token file on close', async () => {
    const localRoot = await mkdtemp(join(tmpdir(), 'xuemint-control-close-'));
    try {
      await expect(startStudio({ root: localRoot, port: 0, version: '0.0.0', controlPort: 0, controlToken: 'abc' })).rejects.toThrow(
        /64 hexadecimal characters/,
      );
      const second = await startStudio({
        root: localRoot,
        port: 0,
        version: '0.0.0',
        controlPort: 0,
        controlDir: join(localRoot, 'control'),
      });
      const file = second.control!.tokenFile;
      expect((await readFile(file, 'utf8')).trim()).toBe(second.control!.token);
      await second.close();
      await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(stat(join(localRoot, 'control', `${second.control!.port}.pid`))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(localRoot, { recursive: true, force: true });
    }
  });
});
