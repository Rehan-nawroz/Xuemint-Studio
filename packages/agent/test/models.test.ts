import { describe, expect, it, vi } from 'vitest';
import { listModels } from '../src/models.js';

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('listModels', () => {
  it('reads an OpenAI-compatible model list with the bearer key', async () => {
    const fetch = vi.fn(async () => reply({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }, { id: 'gpt-4o' }, { nope: true }] }));
    const models = await listModels({ id: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1/' }, 'sk-test', fetch);

    expect(models).toEqual([
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
    ]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/models');
    expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer sk-test' });
  });

  it('reads the Anthropic list with its version header and display names', async () => {
    const fetch = vi.fn(async () => reply({ data: [{ id: 'claude-sonnet-5', display_name: 'Claude Sonnet 5' }] }));
    const models = await listModels({ id: 'claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'sk-ant', fetch);

    expect(models).toEqual([{ id: 'claude-sonnet-5', label: 'Claude Sonnet 5' }]);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect((init as RequestInit).headers).toMatchObject({
      'x-api-key': 'sk-ant',
      'anthropic-version': '2023-06-01',
    });
  });

  it('surfaces the provider message when the key is refused', async () => {
    const fetch = vi.fn(async () => reply({ error: { message: 'Incorrect API key provided' } }, 401));
    await expect(listModels({ id: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1' }, 'bad', fetch))
      .rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('Incorrect API key provided') });
  });

  it('turns a network failure into a provider error', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    await expect(listModels({ id: 'openai', kind: 'openai', baseUrl: 'https://api.openai.com/v1' }, 'sk', fetch))
      .rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('ENOTFOUND') });
  });
});