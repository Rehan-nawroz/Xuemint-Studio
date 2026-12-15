import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSse, type Message, type ModelProvider, type ProviderEvent } from '@xuemint/agent';
import { boot, call, createProject, stop, type Boot } from './helpers.js';
import { makeClip } from './media-fixtures.js';

function callEvent(name: string, args: Record<string, unknown>, id = 'call_1'): ProviderEvent {
  return { type: 'tool-call', call: { id, name, arguments: JSON.stringify(args) } };
}

function scripted(turns: ProviderEvent[][]): ModelProvider {
  return {
    id: 'fake',
    async *complete() {
      const next = turns.shift() ?? [{ type: 'text', delta: 'Nothing else.' }, { type: 'done', reason: 'stop' }];
      yield* next;
    },
  };
}

function textTurn(text: string): ProviderEvent[] {
  return [{ type: 'text', delta: text }, { type: 'done', reason: 'stop' }];
}

function toolTurn(...events: ProviderEvent[]): ProviderEvent[] {
  return [...events, { type: 'done', reason: 'tool-calls' }];
}

async function collect(response: Response): Promise<any[]> {
  const events: any[] = [];
  for await (const event of parseSse(response.body as unknown as AsyncIterable<Uint8Array>)) events.push(JSON.parse(event.data));
  return events;
}

async function post(target: Boot, path: string, body: unknown): Promise<Response> {
  return fetch(`${target.studio.url}${path}`, {
    method: 'POST',
    headers: { cookie: target.cookie, 'x-xuemint-studio': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function deleteTurn(target: Boot, path: string): Promise<void> {
  await fetch(`${target.studio.url}${path}`, {
    method: 'DELETE',
    headers: { cookie: target.cookie, 'x-xuemint-studio': '1' },
  });
}

async function approval(target: Boot, path: string, id: string, approved: boolean): Promise<void> {
  const response = await post(target, `${path}/approvals/${id}`, { approved });
  expect(response.status).toBe(200);
}

/** Every conversation of a project is stored under `.xuemint/chats`. */
async function chatFiles(film: string): Promise<string[]> {
  const dir = join(film, '.xuemint', 'chats');
  return (await readdir(dir)).filter((name) => name.endsWith('.jsonl'));
}

async function transcript(film: string): Promise<string> {
  const files = await chatFiles(film);
  expect(files).toHaveLength(1);
  return readFile(join(film, '.xuemint', 'chats', files[0]!), 'utf8');
}

let target: Boot;
let film: string;
let provider: ModelProvider;
let speechCalls: number;
let speechBytes: Uint8Array | null;

beforeEach(async () => {
  provider = scripted([]);
  film = '';
  speechCalls = 0;
  speechBytes = null;
  target = await boot({
    providerFactory: async () => provider,
    speech: async () => {
      speechCalls += 1;
      if (speechBytes === null) {
        const path = join(tmpdir(), `xuemint chat speech ${process.pid}.mp3`);
        await makeClip(path, 'audio');
        speechBytes = new Uint8Array(await readFile(path));
      }
      return { bytes: speechBytes, mime: 'audio/mpeg' };
    },
  });
  const created = await createProject(target);
  film = join(target.root, created.body.project.dir);
});

afterEach(async () => {
  await stop(target);
});

describe('chat over HTTP', () => {
  it('streams a turn as server-sent events with tool results and text', async () => {
    provider = scripted([
      toolTurn(callEvent('project_read', { project: film })),
      textTurn('The film has one clip.'),
    ]);
    const response = await post(target, 'api/projects/trip/chat', { message: 'read it' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = await collect(response);
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['tool', 'tool-result', 'text', 'done']));
    expect(events.at(-1)!.type).toBe('done');
    expect(events.find((event) => event.type === 'text').delta).toContain('one clip');
  });

  it('waits for an approval and applies nothing when refused', async () => {
    const current = await call(target, 'GET', 'api/projects/trip');
    provider = scripted([
      toolTurn(
        callEvent('project_apply', {
          project: film,
          ops: [{ op: 'project.replace', args: { project: current.body.project } }],
        }),
      ),
    ]);
    const response = await post(target, 'api/projects/trip/chat', { message: 'replace everything' });
    const events: any[] = [];
    for await (const event of parseSse(response.body as unknown as AsyncIterable<Uint8Array>)) {
      const parsed = JSON.parse(event.data);
      events.push(parsed);
      if (parsed.type === 'approval') {
        await approval(target, 'api/projects/trip/chat', parsed.id, false);
      }
      if (parsed.type === 'done') break;
    }
    expect(events.some((event) => event.type === 'approval')).toBe(true);
    const read = await call(target, 'GET', 'api/projects/trip');
    expect(read.body.project.revision).toBe(0);
  });

  it('cancels the turn and stops calling tools', async () => {
    provider = {
      id: 'slow',
      async *complete() {
        await new Promise((resolve) => setTimeout(resolve, 80));
        yield { type: 'text', delta: 'late' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    const response = await post(target, 'api/projects/trip/chat', { message: 'go' });
    await deleteTurn(target, 'api/projects/trip/chat');
    const events = await collect(response);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'cancelled' });
  });

  it('keeps a retried question from piling up in the transcript', async () => {
    provider = {
      id: 'down',
      async *complete(): AsyncGenerator<ProviderEvent> {
        throw new Error('the provider is down');
      },
    };
    const failed = await collect(await post(target, 'api/projects/trip/chat', { message: 'trim it' }));
    expect(failed.at(-1)).toMatchObject({ type: 'error' });

    provider = scripted([textTurn('Done.')]);
    const retried = await collect(await post(target, 'api/projects/trip/chat', { message: 'trim it' }));
    expect(retried.at(-1)).toMatchObject({ type: 'done' });

    const raw = await transcript(film);
    const questions = raw
      .split('\n')
      .filter((line) => line.includes('"role":"user"') && line.includes('trim it'));
    expect(questions).toHaveLength(1);
    expect(raw).toContain('Done.');
  });

  it('keeps the steps already taken when an interrupted turn is retried', async () => {
    /* Together these exceed the 24k context budget, which used to make a retry shed
       the interrupted turn's tool results as old history. */
    const notes = `START-${'kit '.repeat(4700)}-END`;
    const more = `MORE-${'ink '.repeat(2200)}-MORE-END`;
    await writeFile(join(film, 'notes.txt'), notes, 'utf8');
    await writeFile(join(film, 'more.txt'), more, 'utf8');
    let calls = 0;
    provider = {
      id: 'flaky',
      async *complete(): AsyncGenerator<ProviderEvent> {
        calls += 1;
        if (calls === 1) {
          yield callEvent('directory_inspect', { project: film, path: film, file: 'notes.txt' }, 'call_notes');
          yield callEvent('directory_inspect', { project: film, path: film, file: 'more.txt' }, 'call_more');
          yield { type: 'done', reason: 'tool-calls' };
          return;
        }
        throw new Error('provider capacity is exhausted');
      },
    };
    const failed = await collect(await post(target, 'api/projects/trip/chat', { message: 'read the notes' }));
    expect(failed.at(-1)).toMatchObject({ type: 'error' });

    const seen: Message[][] = [];
    provider = {
      id: 'back',
      async *complete(request) {
        seen.push([...request.messages]);
        yield { type: 'text', delta: 'Read them.' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    const retried = await collect(await post(target, 'api/projects/trip/chat', { message: 'read the notes' }));
    expect(retried.at(-1)).toMatchObject({ type: 'done' });

    expect(seen).toHaveLength(1);
    const sent = seen[0]!;
    expect(sent.filter((message) => message.role === 'user' && message.content === 'read the notes')).toHaveLength(1);
    const tools = sent.filter((message) => message.role === 'tool');
    expect(tools).toHaveLength(2);
    expect(tools.map((message) => message.content.length).every((length) => length > 8000)).toBe(true);
    expect(tools.some((message) => message.content === '{"truncated":true}')).toBe(false);
    expect(tools[0]?.content).toContain('-END');
    expect(tools[1]?.content).toContain('-MORE-END');

    /* The whole results are kept, not sliced, so later retries still see what the tools returned. */
    const raw = await transcript(film);
    expect(raw).toContain('-MORE-END');
    expect(raw).not.toContain('{"truncated":true}');
  });

  it('records a voice-over and places it after an approval', async () => {
    await call(target, 'PUT', 'api/providers/openai', {
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      apiKey: 'sk-secret',
    });
    provider = scripted([
      toolTurn(callEvent('voice_over', { project: film, text: 'Welcome to Kyoto', voice: 'alloy', start: 0 })),
      textTurn('The voice-over now plays from the start.'),
    ]);
    const response = await post(target, 'api/projects/trip/chat', { message: 'say a welcome out loud' });
    const events: any[] = [];
    for await (const event of parseSse(response.body as unknown as AsyncIterable<Uint8Array>)) {
      const parsed = JSON.parse(event.data);
      events.push(parsed);
      /* The tool spends provider credit, so the person is asked first. */
      if (parsed.type === 'approval') await approval(target, 'api/projects/trip/chat', parsed.id, true);
    }
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'stop' });
    expect(speechCalls).toBe(1);
    const result = events.find((event) => event.type === 'tool-result');
    expect(result.revision).toBeGreaterThan(0);
    const project = await call(target, 'GET', 'api/projects/trip');
    const clips = project.body.project.tracks.flatMap((track: any) => track.clips);
    expect(clips.some((clip: any) => typeof clip.assetId === 'string')).toBe(true);
  });

  it('remembers the conversation and tool calls across turns', async () => {
    provider = scripted([
      toolTurn(callEvent('project_read', { project: film })),
      textTurn('The film has one clip.'),
    ]);
    await collect(await post(target, 'api/projects/trip/chat', { message: 'what is in it?' }));
    const raw = await transcript(film);
    expect(raw).toContain('what is in it?');
    expect(raw).toContain('The film has one clip.');
    expect(raw).toContain('project_read');
    expect(raw).toContain('"role":"tool"');

    const seen: Message[][] = [];
    provider = {
      id: 'history',
      async *complete(request) {
        seen.push([...request.messages]);
        yield { type: 'text', delta: 'Still one clip.' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    await collect(await post(target, 'api/projects/trip/chat', { message: 'and now?' }));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(
      expect.arrayContaining([
        { role: 'user', content: 'what is in it?' },
        expect.objectContaining({ role: 'assistant', content: 'The film has one clip.' }),
        { role: 'user', content: 'and now?' },
      ]),
    );
    expect(seen[0]!.at(-1)).toEqual({ role: 'user', content: 'and now?' });
  });

  it('rejects a second turn for the same project', async () => {
    let release: (() => void) | undefined;
    provider = {
      id: 'waiting',
      async *complete() {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        yield { type: 'text', delta: 'done' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    const first = await post(target, 'api/projects/trip/chat', { message: 'first' });
    const second = await post(target, 'api/projects/trip/chat', { message: 'second' });
    expect(second.status).toBe(409);
    expect((await second.json()).error.code).toBe('TURN_IN_PROGRESS');
    await deleteTurn(target, 'api/projects/trip/chat');
    release?.();
    await collect(first);
  });

  it('keeps a running turn visible so a reloaded window can rejoin it', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = () => resolve();
    });
    provider = {
      id: 'live',
      async *complete() {
        yield { type: 'text', delta: 'Let me look.' };
        await gate;
        yield { type: 'done', reason: 'stop' };
      },
    };

    const response = await post(target, 'api/projects/trip/chat', { message: 'look' });
    expect(response.status).toBe(200);

    let live = await call(target, 'GET', 'api/projects/trip/chat');
    for (let attempt = 0; attempt < 20 && live.body.run === undefined; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      live = await call(target, 'GET', 'api/projects/trip/chat');
    }

    expect(live.body.messages).toEqual([{ role: 'user', content: 'look' }]);
    expect(live.body.run).toMatchObject({
      items: [expect.objectContaining({ kind: 'message', content: 'Let me look.' })],
    });

    release();
    const events = await collect(response);
    expect(events.at(-1)).toMatchObject({ type: 'done' });

    const after = await call(target, 'GET', 'api/projects/trip/chat');
    expect(after.body.run).toBeUndefined();
    expect(after.body.messages.at(-1)).toEqual({ role: 'assistant', content: 'Let me look.' });
  });

  it('restores failed steps with their reason once the turn is over', async () => {
    provider = scripted([
      toolTurn(callEvent('project_apply', { project: film, ops: [{ op: 'clip.update', args: { clipId: 'clp_missing', opacity: 0.5 } }] })),
      textTurn('That step did not land.'),
    ]);
    await collect(await post(target, 'api/projects/trip/chat', { message: 'edit it' }));

    const state = await call(target, 'GET', 'api/projects/trip/chat');
    const failed = (state.body.items as Array<{ kind: string; status?: string; error?: string }> | undefined)?.find(
      (item) => item.kind === 'tool',
    );
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed?.error).toBeTruthy();
    expect(state.body.messages.at(-1)).toEqual({ role: 'assistant', content: 'That step did not land.' });
  });

  it('carries a picture with the turn and keeps it in the transcript', async () => {
    const seen: Message[][] = [];
    provider = {
      id: 'inspect',
      async *complete(request) {
        seen.push([...request.messages]);
        yield { type: 'text', delta: 'A quiet ridge.' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    const picture = { mime: 'image/jpeg', data: 'AAAA' };
    const response = await post(target, 'api/projects/trip/chat', { message: 'grade it like this', images: [picture] });
    expect(response.status).toBe(200);
    await collect(response);

    expect(seen[0]!.find((message) => message.role === 'user')).toEqual({
      role: 'user',
      content: 'grade it like this',
      images: [picture],
    });
    const state = await call(target, 'GET', 'api/projects/trip/chat');
    expect(state.body.messages[0]).toEqual({ role: 'user', content: 'grade it like this', images: [picture] });
    expect(state.body.items[0]).toMatchObject({ kind: 'message', role: 'user', images: [picture] });

    /* A picture without words is still a question, and the history names it. */
    provider = scripted([textTurn('I see a ridge.')]);
    const alone = await post(target, 'api/projects/trip/chat', { message: '', chat: null, images: [picture] });
    expect(alone.status).toBe(200);
    await collect(alone);
    const list = await call(target, 'GET', 'api/projects/trip/chats');
    expect(list.body.chats[0].title).toBe('A shared picture');
  });

  it('refuses a picture the providers cannot take', async () => {
    const response = await post(target, 'api/projects/trip/chat', {
      message: 'hi',
      images: [{ mime: 'text/plain', data: 'AAAA' }],
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_ARGS');
  });

  it('keeps each conversation apart and lists only the open project', async () => {
    provider = scripted([textTurn('First answer.')]);
    const first = await post(target, 'api/projects/trip/chat', { message: 'first question' });
    const firstId = first.headers.get('x-chat-id');
    expect(firstId).toBeTruthy();
    await collect(first);

    provider = scripted([textTurn('Second answer.')]);
    const second = await post(target, 'api/projects/trip/chat', { message: 'second question', chat: null });
    const secondId = second.headers.get('x-chat-id');
    expect(secondId).not.toBe(firstId);
    await collect(second);

    /* Another film keeps a list of its own. */
    const other = await createProject(target, 'Other');
    provider = scripted([textTurn('Other answer.')]);
    await collect(
      await post(target, `api/projects/${encodeURIComponent(other.body.project.dir)}/chat`, { message: 'other question' }),
    );

    const list = await call(target, 'GET', 'api/projects/trip/chats');
    expect(list.body.chats.map((entry: { title: string }) => entry.title)).toEqual(['second question', 'first question']);
    expect(list.body.chats.map((entry: { id: string }) => entry.id)).toEqual([secondId, firstId]);

    const older = await call(target, 'GET', `api/projects/trip/chat?chat=${firstId}`);
    expect(older.body.chat).toEqual({ id: firstId, title: 'first question' });
    expect(older.body.messages).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'First answer.' },
    ]);

    const newest = await call(target, 'GET', 'api/projects/trip/chat');
    expect(newest.body.chat.id).toBe(secondId);
    expect(newest.body.messages.at(-1)).toEqual({ role: 'assistant', content: 'Second answer.' });

    /* A turn in an older conversation must not see the newer one. */
    const seen: Message[][] = [];
    provider = {
      id: 'inspect',
      async *complete(request) {
        seen.push([...request.messages]);
        yield { type: 'text', delta: 'Still the first.' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    await collect(await post(target, 'api/projects/trip/chat', { message: 'more', chat: firstId }));
    expect(seen[0]).toEqual(expect.arrayContaining([{ role: 'user', content: 'first question' }]));
    expect(seen[0]!.some((message) => message.role === 'user' && message.content === 'second question')).toBe(false);
  });

  it('imports an older single transcript as the first conversation', async () => {
    const dir = join(film, '.xuemint');
    await mkdir(dir, { recursive: true });
    const older = [
      { at: new Date().toISOString(), role: 'user', content: 'An older question' },
      { at: new Date().toISOString(), role: 'assistant', content: 'An older answer' },
    ];
    await writeFile(join(dir, 'chat.jsonl'), `${older.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8');

    const list = await call(target, 'GET', 'api/projects/trip/chats');
    expect(list.body.chats).toHaveLength(1);
    expect(list.body.chats[0].title).toBe('An older question');

    const state = await call(target, 'GET', `api/projects/trip/chat?chat=${list.body.chats[0].id}`);
    expect(state.body.messages).toEqual([
      { role: 'user', content: 'An older question' },
      { role: 'assistant', content: 'An older answer' },
    ]);
    expect(await readdir(dir)).not.toContain('chat.jsonl');
  });

  it('names a conversation whose file opens with a byte-order mark', async () => {
    const dir = join(film, '.xuemint', 'chats');
    await mkdir(dir, { recursive: true });
    const record = { at: new Date().toISOString(), role: 'user', content: 'A marked question' };
    await writeFile(join(dir, 'c_marked.jsonl'), `\uFEFF${JSON.stringify(record)}\n`, 'utf8');

    const list = await call(target, 'GET', 'api/projects/trip/chats');
    expect(list.body.chats).toEqual([
      expect.objectContaining({ id: 'c_marked', title: 'A marked question' }),
    ]);
  });

  it('briefs the editor with the chosen skill and offers the research and motion tools', async () => {
    const seen: Array<{ system: string; tools: string[] }> = [];
    provider = {
      id: 'inspect',
      async *complete(request) {
        const system = request.messages.find((message) => message.role === 'system')?.content ?? '';
        seen.push({ system, tools: request.tools.map((tool) => tool.name) });
        yield { type: 'text', delta: 'Ready.' };
        yield { type: 'done', reason: 'stop' };
      },
    };
    const plain = await post(target, 'api/projects/trip/chat', { message: 'hello' });
    expect(plain.status).toBe(200);
    await collect(plain);
    expect(seen[0]!.system).not.toContain('Active skill — Integration promo video');
    expect(seen[0]!.tools).toEqual(expect.arrayContaining(['web_read', 'directory_inspect', 'motion_init', 'motion_stage']));

    const skilled = await post(target, 'api/projects/trip/chat', {
      message: 'Gmail on https://omnirush.example',
      chat: null,
      skill: 'integration-promo',
    });
    expect(skilled.status).toBe(200);
    await collect(skilled);
    expect(seen[1]!.system).toContain('Skill: integration-promo — Integration promo video');
    expect(seen[1]!.system).toContain('Active skill — Integration promo video');
    expect(seen[1]!.system).toContain('web_read');
    expect(seen[1]!.system).toContain('motion_stage');
  });

  it('refuses a skill this studio does not know', async () => {
    const response = await post(target, 'api/projects/trip/chat', { message: 'hello', skill: 'made-up' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_ARGS');

    const wrongType = await post(target, 'api/projects/trip/chat', { message: 'hello', skill: 7 });
    expect(wrongType.status).toBe(400);
    expect((await wrongType.json()).error.code).toBe('INVALID_ARGS');
  });

  it('calls research tools over chat without moving the timeline', async () => {
    provider = scripted([
      toolTurn(callEvent('web_read', { project: film, url: 'http://127.0.0.1/private' })),
      textTurn('That address is private.'),
    ]);
    const events = await collect(await post(target, 'api/projects/trip/chat', { message: 'read it', skill: 'integration-promo' }));
    const result = events.find((event) => event.type === 'tool-result');
    expect(result).toBeTruthy();
    const body = JSON.parse(result.content);
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/private|public|internal|local/i);
    const read = await call(target, 'GET', 'api/projects/trip');
    expect(read.body.project.revision).toBe(0);
  });
});
