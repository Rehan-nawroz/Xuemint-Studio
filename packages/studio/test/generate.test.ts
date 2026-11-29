import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

/* A 0.2-second silent MP3, so the project store's real probe sees valid audio. */
const MP3 = Buffer.from(
  'SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYzLjEuMTAyAAAAAAAAAAAAAAD/4zjAAAAAAAAAAAAASW5mbwAAAA8AAAAFAAADqABiYmJiYmJiYmJiYmJiYmJiYmJiiYmJiYmJiYmJiYmJiYmJiYmJiYmxsbGxsbGxsbGxsbGxsbGxsbGxsdjY2NjY2NjY2NjY2NjY2NjY2NjY//////////////////////////8AAAAATGF2YzYzLjEuAAAAAAAAAAAAAAAAJALAAAAAAAAAA6h0Ltk0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/4yjEAAAAA0gAAAAATEFNRVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4yjEfAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=',
  'base64',
);

let target: Boot;
let called: number;

beforeEach(async () => {
  called = 0;
  target = await boot({
    speech: async () => {
      called += 1;
      return { bytes: new Uint8Array(MP3), mime: 'audio/mpeg' };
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
    apiKey: 'sk-secret',
  });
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
