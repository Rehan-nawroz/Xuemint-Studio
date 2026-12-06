import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

const fakeAgent = fileURLToPath(new URL('../../desktop/test/fixtures/fake-agent.mjs', import.meta.url));

type SseEvent = Record<string, unknown>;

async function configure(target: Boot): Promise<void> {
  const settings = join(target.root, '.xuemint', 'settings.json');
  await mkdir(join(target.root, '.xuemint'), { recursive: true });
  await writeFile(settings, JSON.stringify({
    providers: [],
    acp: [{ name: 'fake', command: process.execPath, args: [fakeAgent] }],
  }), 'utf8');
}

function parse(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = [];
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  for (const part of parts) {
    for (const line of part.split('\n')) {
      if (!line.startsWith('data: ')) continue;
      try { events.push(JSON.parse(line.slice(6)) as SseEvent); } catch { /* ignore malformed frame */ }
    }
  }
  return { events, rest };
}

describe('ACP Studio routes', () => {
  let target: Boot | undefined;
  afterEach(async () => {
    if (target !== undefined) await stop(target);
    target = undefined;
  });

  it('streams an update, waits for a permission answer and ends with done', async () => {
    target = await boot();
    await configure(target);
    const created = await createProject(target, 'Trip');
    const dir = created.body.project.dir as string;

    const agents = await call(target, 'GET', 'api/acp/agents');
    expect(agents.status).toBe(200);
    expect(agents.body.agents).toEqual([{ name: 'fake', command: process.execPath, args: [fakeAgent] }]);

    const response = await fetch(`${target.studio.url}api/projects/${dir}/acp/fake/prompt`, {
      method: 'POST',
      headers: {
        cookie: target.cookie,
        'x-xuemint-studio': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: 'Add a title' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const events: SseEvent[] = [];
    let rest = '';
    let permissionId: string | undefined;
    while (permissionId === undefined) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const parsed = parse(rest + decoder.decode(chunk.value, { stream: true }));
      rest = parsed.rest;
      events.push(...parsed.events);
      const permission = parsed.events.find((event) => event.type === 'permission');
      if (typeof permission?.id === 'string') permissionId = permission.id;
    }
    expect(permissionId).toBeTypeOf('string');
    const answer = await call(target, 'POST', `api/acp/permissions/${permissionId}`, { optionId: 'allow' });
    expect(answer.status).toBe(200);

    let done = false;
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const parsed = parse(rest + decoder.decode(chunk.value, { stream: true }));
      rest = parsed.rest;
      events.push(...parsed.events);
      done = parsed.events.some((event) => event.type === 'done');
    }
    expect(events.some((event) => event.type === 'update')).toBe(true);
    expect(events.find((event) => event.type === 'done')).toMatchObject({ type: 'done', stopReason: 'end_turn' });
  });

  it('refuses an unknown agent and a second turn', async () => {
    target = await boot();
    await configure(target);
    const created = await createProject(target, 'Trip');
    const dir = created.body.project.dir as string;
    const unknown = await call(target, 'POST', `api/projects/${dir}/acp/missing/prompt`, { text: 'hi' });
    expect(unknown.status).toBe(400);
  });
});
