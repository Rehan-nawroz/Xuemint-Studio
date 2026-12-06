import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

/* A 0.2-second silent MP3, so the project store's real probe sees valid audio. */
const MP3 = Buffer.from(
  'SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYzLjEuMTAyAAAAAAAAAAAAAAD/4zjAAAAAAAAAAAAASW5mbwAAAA8AAAAFAAADqABiYmJiYmJiYmJiYmJiYmJiYmJiiYmJiYmJiYmJiYmJiYmJiYmJiYmxsbGxsbGxsbGxsbGxsbGxsbGxsdjY2NjY2NjY2NjY2NjY2NjY2NjY//////////////////////////8AAAAATGF2YzYzLjEuAAAAAAAAAAAAAAAAJALAAAAAAAAAA6h0Ltk0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/4yjEAAAAA0gAAAAATEFNRVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=',
  'base64',
);

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

let target: Boot;
let called: number;
let imageCalls: number;
let imageFailure: string | null;
let imageBlocked: boolean;

beforeEach(async () => {
  called = 0;
  imageCalls = 0;
  imageFailure = null;
  imageBlocked = false;
  target = await boot({
    speech: async () => {
      called += 1;
      return { bytes: new Uint8Array(MP3), mime: 'audio/mpeg' };
    },
    image: async (_config, request) => {
      imageCalls += 1;
      if (imageBlocked) {
        await new Promise<never>((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true });
        });
      }
      if (imageFailure !== null) throw new Error(imageFailure);
      /* A distinct trailing byte keeps two results from deduplicating into one asset. */
      return [{ bytes: new Uint8Array([...PNG, imageCalls]), mime: 'image/png' }];
    },
  });
});

afterEach(async () => {
  await stop(target);
});

async function provider(): Promise<void> {
  await call(target, 'PUT', 'api/providers/openai', {
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-test',
    imageModel: 'image-test',
    apiKey: 'sk-secret',
  });
}

async function taskEvents(taskId: string): Promise<any[]> {
  const response = await fetch(`${target.studio.url}api/tasks/${taskId}/events`, { headers: { cookie: target.cookie } });
  expect(response.status).toBe(200);
  const text = await response.text();
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice('data: '.length)));
}

async function incomingFiles(): Promise<string[]> {
  return readdir(join(target.root, 'trip', '.xuemint', 'incoming')).catch(() => []);
}

describe('generated voice-over', () => {
  it('imports generated speech as an audio asset', async () => {
    await provider();
    await createProject(target);
    const response = await call(target, 'POST', 'api/projects/trip/generate/voice', {
      text: 'Welcome to Kyoto',
      voice: 'alloy',
      confirm: true,
    });
    expect(response.status).toBe(201);
    expect(response.body.asset).toMatchObject({ kind: 'audio' });
    expect(existsSync(join(target.root, 'trip', response.body.asset.path))).toBe(true);
    expect(called).toBe(1);
  });

  it('refuses to spend without an explicit confirmation', async () => {
    await provider();
    await createProject(target);
    const response = await call(target, 'POST', 'api/projects/trip/generate/voice', {
      text: 'hi',
      voice: 'alloy',
      confirm: false,
    });
    expect(response.status).toBe(400);
    expect(called).toBe(0);
  });

  it('reports a missing provider instead of calling anyone', async () => {
    await createProject(target);
    const response = await call(target, 'POST', 'api/projects/trip/generate/voice', {
      text: 'hi',
      voice: 'alloy',
      confirm: true,
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PROVIDER_MISSING');
    expect(called).toBe(0);
  });
});
describe('generated images', () => {
  it('refuses to spend without an explicit confirmation', async () => {
    await provider();
    await createProject(target);
    const response = await call(target, 'POST', 'api/projects/trip/generate/image', {
      prompt: 'A quiet valley',
      confirm: false,
    });
    expect(response.status).toBe(400);
    expect(imageCalls).toBe(0);
  });

  it('runs a cancellable job and imports each result as a generated asset', async () => {
    await provider();
    await createProject(target);
    const created = await call(target, 'POST', 'api/projects/trip/generate/image', {
      prompt: 'A quiet valley',
      size: '1024x1536',
      count: 2,
      confirm: true,
    });
    expect(created.status).toBe(202);
    expect(created.body.taskId).toMatch(/^task_/);
    const events = await taskEvents(created.body.taskId);
    const done = events.at(-1);
    expect(done).toMatchObject({ type: 'done' });
    expect(done.result.assets).toHaveLength(2);
    for (const asset of done.result.assets) {
      expect(asset).toMatchObject({ kind: 'image', origin: 'generated' });
      expect(existsSync(join(target.root, 'trip', asset.path))).toBe(true);
    }
    expect(imageCalls).toBe(2);
    expect(await incomingFiles()).toEqual([]);
    const project = await call(target, 'GET', 'api/projects/trip');
    expect(project.body.project.assets).toHaveLength(2);
  });

  it('leaves no asset behind when the provider fails', async () => {
    await provider();
    await createProject(target);
    imageFailure = 'the provider refused the prompt';
    const created = await call(target, 'POST', 'api/projects/trip/generate/image', {
      prompt: 'A quiet valley',
      confirm: true,
    });
    const events = await taskEvents(created.body.taskId);
    expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('refused the prompt') });
    expect(await incomingFiles()).toEqual([]);
    const project = await call(target, 'GET', 'api/projects/trip');
    expect(project.body.project.assets).toEqual([]);
  });

  it('cancels a running generation without importing anything', async () => {
    await provider();
    await createProject(target);
    imageBlocked = true;
    const created = await call(target, 'POST', 'api/projects/trip/generate/image', {
      prompt: 'A quiet valley',
      confirm: true,
    });
    for (let attempt = 0; attempt < 100 && imageCalls === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(imageCalls).toBe(1);
    const cancelled = await call(target, 'DELETE', `api/tasks/${created.body.taskId}`);
    expect(cancelled.status).toBe(200);
    const events = await taskEvents(created.body.taskId);
    expect(events.at(-1)).toEqual({ type: 'cancelled', taskId: created.body.taskId });
    const project = await call(target, 'GET', 'api/projects/trip');
    expect(project.body.project.assets).toEqual([]);
    expect(await incomingFiles()).toEqual([]);
  });

  it('reports a missing provider instead of calling anyone', async () => {
    await createProject(target);
    const response = await call(target, 'POST', 'api/projects/trip/generate/image', {
      prompt: 'A quiet valley',
      confirm: true,
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('PROVIDER_MISSING');
    expect(imageCalls).toBe(0);
  });
});
