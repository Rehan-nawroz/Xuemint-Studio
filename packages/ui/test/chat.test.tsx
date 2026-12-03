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

  it('fetches the provider model list and sends the chosen model with the turn', async () => {
    let picked: ChatModelChoice | undefined;
    const transport: ChatTransport = {
      async start(_dir, _message, _onEvent, choice) {
        picked = choice;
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

    expect(screen.getAllByText('Mintdit Editor').length).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getByRole('button', { name: /tighten the opening/i }));
    expect(fake.started()).toBe(true);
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

    await waitFor(() => expect(document.querySelectorAll('.chat__message--assistant')).toHaveLength(2));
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
});
