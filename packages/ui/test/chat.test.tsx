// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StudioError, type StudioApi } from '../src/api/client.js';
import { ChatPanel } from '../src/chat/ChatPanel.js';
import type { ChatEvent, ChatModelChoice, ChatTransport } from '../src/chat/transport.js';

const CALL = { id: 'call_1', name: 'project_apply', arguments: '{}' };

function fakeChat(): { transport: ChatTransport; emit(event: ChatEvent): void; decisions: Array<{ id: string; approved: boolean }>; started(): boolean } {
  let listener: ((event: ChatEvent) => void) | undefined;
  let starts = 0;
  const decisions: Array<{ id: string; approved: boolean }> = [];
  const transport: ChatTransport = {
    async start(_dir, _message, onEvent) {
      starts += 1;
      listener = onEvent;
      return undefined;
    },
    async decide(_dir, id, approved) {
      decisions.push({ id, approved });
    },
    async cancel() {},
  };
  return { transport, emit: (event) => listener?.(event), decisions, started: () => starts > 0 };
}

describe('ChatPanel', () => {
  it('streams text and shows a tool card with its revision', async () => {
    const fake = fakeChat();
    render(<ChatPanel dir="trip" transport={fake.transport} />);
    const box = screen.getByLabelText(/message/i);
    await userEvent.setup().type(box, 'trim the intro{Enter}');
    fake.emit({ type: 'tool', call: CALL, risk: 'write', summary: 'Remove 2 clips' });
    fake.emit({ type: 'tool-result', call: CALL, content: '{"ok":true}', revision: 7 });
    fake.emit({ type: 'text', delta: 'The intro is shorter.' });
    fake.emit({ type: 'done', reason: 'stop', messages: [], revision: 7 });
    expect(await screen.findByText(/remove 2 clips/i)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Tool project_apply')).getByText(/rev 7/i)).toBeInTheDocument();
    expect(screen.getByText(/the intro is shorter/i)).toBeInTheDocument();
  });

  it('asks before a destructive change and disables the composer while pending', async () => {
    const fake = fakeChat();
    const transport: ChatTransport = {
      ...fake.transport,
      async start(_dir, _message, onEvent) {
        onEvent({ type: 'approval', id: 'apr_1', call: CALL, summary: 'Replace the film' });
        /* The real stream stays open while it waits for the answer. */
        await new Promise<void>(() => undefined);
      },
    };
    render(<ChatPanel dir="trip" transport={transport} />);
    await userEvent.setup().type(screen.getByLabelText(/message/i), 'replace it{Enter}');
    expect(await screen.findByRole('button', { name: /apply anyway/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/message/i)).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /apply anyway/i })).toBeNull());
    expect(screen.getByLabelText(/message/i)).toBeDisabled();
  });

  it('keeps the Studio error code when the request itself fails', async () => {
    const fake = fakeChat();
    const transport: ChatTransport = {
      ...fake.transport,
      async start() {
        throw new StudioError('PROVIDER_MISSING', 'No provider is configured.', 400);
      },
    };
    render(<ChatPanel dir="trip" transport={transport} />);
    await userEvent.setup().type(screen.getByLabelText(/message/i), 'hello{Enter}');
    expect(await screen.findByText(/PROVIDER_MISSING/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/^PROVIDER_MISSING/);
    expect(screen.getByText(/no provider is configured/i)).toBeInTheDocument();
  });

  it('shows an error code and retries only on demand', async () => {
    const fake = fakeChat();
    const transport: ChatTransport = {
      ...fake.transport,
      async start(_dir, _message, onEvent) {
        onEvent({ type: 'error', code: 'PROVIDER_ERROR', message: 'The key was rejected.' });
      },
    };
    render(<ChatPanel dir="trip" transport={transport} />);
    await userEvent.setup().type(screen.getByLabelText(/message/i), 'hello{Enter}');
    expect(await screen.findByText(/PROVIDER_ERROR/)).toBeInTheDocument();
expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('retries the same turn without repeating the message bubble', async () => {
    let attempt = 0;
    const transport: ChatTransport = {
      async start(_dir, _message, onEvent) {
        attempt += 1;
        if (attempt === 1) {
          onEvent({ type: 'error', code: 'PROVIDER_ERROR', message: 'Busy.' });
          return undefined;
        }
        onEvent({ type: 'text', delta: 'Here it is.' });
        onEvent({ type: 'done', reason: 'stop', messages: [], revision: 1 });
        return undefined;
      },
      async decide() {},
      async cancel() {},
    };
    render(<ChatPanel dir="retry-trip" transport={transport} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/message/i), 'hello{Enter}');
    const retry = await screen.findByRole('button', { name: /retry/i });
    await user.click(retry);
    expect(await screen.findByText('Here it is.')).toBeInTheDocument();
    expect(screen.getAllByText('hello')).toHaveLength(1);
    expect(attempt).toBe(2);
  });

  it('fetches the provider model list and sends the chosen model with the turn', async () => {
    let picked: ChatModelChoice | undefined;
    const transport: ChatTransport = {
      async start(_dir, _message, _onEvent, choice) {
        picked = choice;
        return undefined;
      },
      async decide() {},
      async cancel() {},
    };
    const client = {
      get: async (path: string) =>
        path === 'api/providers'
          ? { providers: [{ id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test', hasSecret: true }] }
          : { models: [{ id: 'gpt-4o', label: 'GPT-4o' }] },
    } as unknown as StudioApi;

    render(<ChatPanel dir="model-trip" transport={transport} client={client} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: /chat model/i }));
    const dialog = await screen.findByRole('dialog', { name: /choose chat model/i });
    await user.click(within(dialog).getByRole('button', { name: /gpt-4o/i }));

    expect(screen.getByRole('button', { name: /chat model: gpt-4o/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/message/i), 'hello{Enter}');
    expect(picked).toEqual({ providerId: 'openai', model: 'gpt-4o' });
  });

  it('shows what the editor is doing, with a clock, until the turn ends', async () => {
    let emit: ((event: ChatEvent) => void) | undefined;
    const transport: ChatTransport = {
      async start(_dir, _message, onEvent) {
        emit = onEvent;
        await new Promise<void>(() => undefined);
      },
      async decide() {},
      async cancel() {},
    };
    render(<ChatPanel dir="progress-trip" transport={transport} />);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/message/i), 'edit it{Enter}');
    expect(await screen.findByText('Reading your request…')).toBeInTheDocument();

    emit!({ type: 'tool', call: { id: 'call_2', name: 'project_apply', arguments: '{}' }, risk: 'write', summary: 'Trim two clips' });
    expect(await screen.findByText('Editing the film…')).toBeInTheDocument();

    emit!({ type: 'tool-result', call: { id: 'call_2', name: 'project_apply', arguments: '{}' }, content: '{"ok":true}', revision: 3 });
    expect(await screen.findByText('Thinking about the next step…')).toBeInTheDocument();

emit!({ type: 'done', reason: 'stop', messages: [], revision: 3 });
    await waitFor(() => expect(screen.queryByText('Thinking about the next step…')).not.toBeInTheDocument());
    expect(screen.queryByText('Reading your request…')).not.toBeInTheDocument();
  });

  it('starts from the editor card with ready-made prompts', async () => {
    const fake = fakeChat();
    render(<ChatPanel dir="start-trip" transport={fake.transport} />);

    expect(screen.getAllByText('Xuemint Editor').length).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getByRole('button', { name: /tighten the opening/i }));
    expect(fake.started()).toBe(true);
  });

  it('opens on the centered hero and brings the chat bar in once a turn starts', async () => {
    const fake = fakeChat();
    render(<ChatPanel dir="hero-trip" transport={fake.transport} onClose={() => undefined} />);

    expect(document.querySelector('.chat-panel--empty')).not.toBeNull();
    expect(screen.getByRole('button', { name: /close the chat/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /chat options/i })).toBeNull();
    expect(screen.getByLabelText(/message/i)).toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText(/message/i), 'hello{Enter}');

    expect(document.querySelector('.chat-panel--empty')).toBeNull();
    expect(screen.getByRole('button', { name: /close the chat/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /chat options/i })).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
  });

  it('keeps conversation history reachable from the hero when this film has chats', async () => {
    const client = {
      get: async (path: string) =>
        path.endsWith('/chats')
          ? { chats: [{ id: 'c_old', title: 'Old question', at: new Date().toISOString() }] }
          : { messages: [], revision: 0, chat: { id: 'c_old', title: 'Old question' } },
    } as unknown as StudioApi;
    render(<ChatPanel dir="hero-history" client={client} />);
    await waitFor(() => expect(document.querySelector('.chat-panel--empty')).not.toBeNull());
    const trigger = await screen.findByRole('button', { name: /chat history/i });
    await waitFor(() => expect(trigger).toHaveTextContent('Old question'));
  });

  it('opens a fresh reply bubble after a tool step', async () => {
    const fake = fakeChat();
    render(<ChatPanel dir="bubble-trip" transport={fake.transport} />);
    await userEvent.setup().type(screen.getByLabelText(/message/i), 'go{Enter}');

    fake.emit({ type: 'text', delta: 'Before.' });
    fake.emit({ type: 'tool', call: CALL, risk: 'write', summary: 'Trimmed' });
    fake.emit({ type: 'tool-result', call: CALL, content: '{"ok":true}', revision: 1 });
    fake.emit({ type: 'text', delta: 'After.' });
    fake.emit({ type: 'done', reason: 'stop', messages: [], revision: 1 });

    await waitFor(() => expect(document.querySelectorAll('.chat-msg--assistant')).toHaveLength(2));
    expect(screen.getByText('Before.')).toBeInTheDocument();
    expect(screen.getByText('After.')).toBeInTheDocument();
  });

  it('restores a turn that is still running after a reload', async () => {
    const client = {
      get: async () => ({
        messages: [{ role: 'user', content: 'Tighten it' }],
        revision: 4,
        run: {
          startedAt: Date.now() - 2000,
          items: [
            { kind: 'message', id: 'run_0', role: 'assistant', content: 'Let me look.' },
            { kind: 'tool', id: 'call_1', call: { id: 'call_1', name: 'project_read', arguments: '{}' }, summary: 'project.read', risk: 'read', status: 'done', revision: 4 },
          ],
        },
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="restore-trip" client={client} />);

    expect(await screen.findByText('Tighten it')).toBeInTheDocument();
    expect(screen.getByText('Let me look.')).toBeInTheDocument();
    expect(screen.getByText('Read the film')).toBeInTheDocument();
    expect(await screen.findByText(/thinking about the next step/i)).toBeInTheDocument();
    expect(screen.getByText('rev 4')).toBeInTheDocument();
  });

  it('restores the saved transcript when no turn is running', async () => {
    const client = {
      get: async () => ({
        messages: [{ role: 'user', content: 'Earlier ask' }, { role: 'assistant', content: 'Earlier answer' }],
        revision: 2,
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="history-trip" client={client} />);

    expect(await screen.findByText('Earlier ask')).toBeInTheDocument();
    expect(screen.getByText('Earlier answer')).toBeInTheDocument();
    expect(screen.getByText('rev 2')).toBeInTheDocument();
  });

  it('restores steps from the items key the Studio sends', async () => {
    const client = {
      get: async () => ({
        messages: [{ role: 'user', content: 'Tighten it' }, { role: 'assistant', content: 'Done.' }],
        revision: 6,
        items: [
          { kind: 'message', id: 'i1', role: 'user', content: 'Tighten it' },
          {
            kind: 'tool',
            id: 'i2',
            call: { id: 'call_1', name: 'project_apply', arguments: '{}' },
            summary: 'clip.trim, title.add',
            risk: 'write',
            status: 'done',
            revision: 6,
          },
          { kind: 'message', id: 'i3', role: 'assistant', content: 'Done.' },
        ],
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="items-trip" client={client} />);

    expect(await screen.findByText('Tighten it')).toBeInTheDocument();
    expect(screen.getByText('Edited the film')).toBeInTheDocument();
    expect(screen.getByText('clip.trim, title.add')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Tool project_apply')).getByText(/rev 6/i)).toBeInTheDocument();
  });

  it('opens a step to show the operation behind it', async () => {
    const fake = fakeChat();
    render(<ChatPanel dir="step-trip" transport={fake.transport} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/message/i), 'trim it{Enter}');

    fake.emit({ type: 'tool', call: CALL, risk: 'write', summary: 'clip.trim' });
    fake.emit({ type: 'tool-result', call: CALL, content: '{"ok":true}', revision: 2 });
    fake.emit({ type: 'done', reason: 'stop', messages: [], revision: 2 });

    const row = await screen.findByRole('button', { name: /edited the film/i });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('project.apply')).toBeInTheDocument();
  });

  it('shows failed steps and a warning from a restored transcript', async () => {
    const client = {
      get: async () => ({
        messages: [{ role: 'user', content: 'Do it' }, { role: 'assistant', content: 'Done!' }],
        revision: 5,
        history: [
          { kind: 'message', id: 'h1', role: 'user', content: 'Do it' },
          {
            kind: 'tool',
            id: 'h2',
            call: { id: 'call_1', name: 'project_apply', arguments: '{}' },
            summary: 'clip.teleport',
            risk: 'write',
            status: 'failed',
            revision: null,
            error: 'Unknown operation "clip_teleport".',
          },
          { kind: 'message', id: 'h3', role: 'assistant', content: 'Done!' },
        ],
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="failed-trip" client={client} />);

    expect(await screen.findByText('Do it')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText(/unknown operation/i)).toBeInTheDocument();
    expect(screen.getByText(/1 step failed/i)).toBeInTheDocument();
    expect(screen.getByText('Done!')).toBeInTheDocument();
  });

  it('lists this project conversations and opens the one picked', async () => {
    const client = {
      get: async (path: string) => {
        if (path.endsWith('/chats')) {
          return {
            chats: [
              { id: 'c_two', title: 'Second question', at: new Date().toISOString() },
              { id: 'c_one', title: 'First question', at: new Date(Date.now() - 3_600_000).toISOString() },
            ],
          };
        }
        if (path.includes('chat=c_one')) {
          return {
            messages: [
              { role: 'user', content: 'First question' },
              { role: 'assistant', content: 'First answer' },
            ],
            revision: 1,
            items: [
              { kind: 'message', id: 'a1', role: 'user', content: 'First question' },
              { kind: 'message', id: 'a2', role: 'assistant', content: 'First answer' },
            ],
            chat: { id: 'c_one', title: 'First question' },
          };
        }
        return {
          messages: [
            { role: 'user', content: 'Second question' },
            { role: 'assistant', content: 'Second answer' },
          ],
          revision: 2,
          items: [
            { kind: 'message', id: 'b1', role: 'user', content: 'Second question' },
            { kind: 'message', id: 'b2', role: 'assistant', content: 'Second answer' },
          ],
          chat: { id: 'c_two', title: 'Second question' },
        };
      },
    } as unknown as StudioApi;

    render(<ChatPanel dir="history-dir" client={client} />);
    const trigger = await screen.findByRole('button', { name: /chat history/i });
    await waitFor(() => expect(trigger).toHaveTextContent('Second question'));
    expect(await screen.findByText('Second answer')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(trigger);
    expect(screen.getByRole('menu', { name: /chat history/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /new chat/i })).toBeInTheDocument();

    await user.click(screen.getByRole('menuitem', { name: /first question/i }));
    expect(await screen.findByText('First answer')).toBeInTheDocument();
    expect(screen.queryByText('Second answer')).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent('First question');
  });

  it('starts a new chat and asks the server for a fresh conversation', async () => {
    const asked: Array<string | null | undefined> = [];
    const transport: ChatTransport = {
      async start(_dir, _message, onEvent, _choice, chat) {
        asked.push(chat);
        onEvent({ type: 'text', delta: 'A fresh answer.' });
        onEvent({ type: 'done', reason: 'stop', messages: [], revision: 1 });
        return 'c_new';
      },
      async decide() {},
      async cancel() {},
    };
    const client = {
      get: async () => ({
        chats: [{ id: 'c_old', title: 'Old question', at: new Date().toISOString() }],
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="fresh-dir" client={client} transport={transport} />);
    const trigger = await screen.findByRole('button', { name: /chat history/i });
    await waitFor(() => expect(trigger).toHaveTextContent('Old question'));

    const user = userEvent.setup();
    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: /new chat/i }));
    expect(trigger).toHaveTextContent('New AI chat');

    await user.type(screen.getByLabelText(/message/i), 'fresh start{Enter}');
    await waitFor(() => expect(asked).toEqual([null]));
    expect(await screen.findByText('A fresh answer.')).toBeInTheDocument();
  });

  it('shows the picture that came with a saved question', async () => {
    const picture = { mime: 'image/jpeg', data: 'AAAA' };
    const client = {
      get: async () => ({
        messages: [{ role: 'user', content: 'grade it like this', images: [picture] }],
        revision: 2,
        items: [
          { kind: 'message', id: 'p1', role: 'user', content: 'grade it like this', images: [picture] },
          { kind: 'message', id: 'p2', role: 'assistant', content: 'Warmer now.' },
        ],
        chat: { id: 'c_pics', title: 'grade it like this' },
      }),
    } as unknown as StudioApi;

    render(<ChatPanel dir="pictures" client={client} />);
    const shot = await screen.findByRole('img', { name: /attached picture/i });
    expect(shot).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA');
    expect(screen.getAllByText('grade it like this').length).toBeGreaterThan(0);
  });

  it('offers a picture beside the starting points', async () => {
    render(<ChatPanel dir="attach" />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/add a picture or a starting point/i));
    expect(screen.getByRole('menuitem', { name: /attach a picture/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /attach a picture/i })).toHaveTextContent(/drop or paste/i);
  });

  it('picks a skill from the add menu, shows its chip and placeholder, and sends it with the turn', async () => {
    window.localStorage.clear();
    const calls: Array<{ message: string; choice: ChatModelChoice | undefined; chat: string | null | undefined; skill: string | null | undefined }> = [];
    const transport: ChatTransport = {
      async start(_dir, message, _onEvent, choice, chat, _pictures, skill) {
        calls.push({ message, choice, chat, skill });
        return undefined;
      },
      async decide() {},
      async cancel() {},
    };
    render(<ChatPanel dir="skill-trip" transport={transport} />);
    const user = userEvent.setup();
    const box = screen.getByLabelText(/message/i);
    expect(box.getAttribute('placeholder')).toMatch(/ask anything/i);

    await user.click(screen.getByLabelText(/add a picture or a starting point/i));
    const option = screen.getByRole('menuitemradio', { name: /integration promo/i });
    expect(option).toHaveAttribute('aria-checked', 'false');
    await user.click(option);

    expect(screen.getByText('Skill')).toBeInTheDocument();
    expect(screen.getByText('Integration promo')).toBeInTheDocument();
    expect(screen.getByLabelText(/message/i)).toHaveAttribute(
      'placeholder',
      'Paste the website or folder, name the software to feature, then send.',
    );

    await user.type(screen.getByLabelText(/message/i), 'Gmail on https://omnirush.example{Enter}');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ message: 'Gmail on https://omnirush.example', skill: 'integration-promo' });

    /* The pick stays on for this film and is remembered when the panel comes back. */
    expect(window.localStorage.getItem('xuemint.chat.skill.skill-trip')).toBe('integration-promo');
    const again = render(<ChatPanel dir="skill-trip" transport={transport} />);
    expect(screen.getAllByText('Integration promo').length).toBeGreaterThan(1);
    again.unmount();

    /* Dismissing the chip clears the skill for the next turn. */
    await user.click(screen.getByRole('button', { name: /remove skill/i }));
    expect(screen.queryByRole('button', { name: /remove skill/i })).toBeNull();
    expect(window.localStorage.getItem('xuemint.chat.skill.skill-trip')).toBeNull();
    await user.type(screen.getByLabelText(/message/i), 'just edit{Enter}');
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ message: 'just edit', skill: null });
  });

  it('keeps skills per film and marks the active one in the menu', async () => {
    window.localStorage.clear();
    window.localStorage.setItem('xuemint.chat.skill.film-a', 'integration-promo');
    const fake = fakeChat();
    render(<ChatPanel dir="film-a" transport={fake.transport} />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/add a picture or a starting point/i));
    expect(screen.getByRole('menuitemradio', { name: /integration promo/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /integration promo/i })).toHaveTextContent(/research a product/i);
  });

  it('sends no skill field on a plain transport request', async () => {
    const bodies: unknown[] = [];
    const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"type":"done","reason":"stop","messages":[],"revision":0}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch;
    const { httpChatTransport } = await import('../src/chat/transport.js');
    const push = httpChatTransport('', fetcher);
    await push.start('trip', 'hello', () => undefined);
    await push.start('trip', 'Gmail on host', () => undefined, undefined, undefined, undefined, 'integration-promo');
    expect(bodies[0]).toEqual({ message: 'hello' });
    expect(bodies[1]).toEqual({ message: 'Gmail on host', skill: 'integration-promo' });
  });
});
