// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from '../src/pages/Settings.js';
import type { StudioApi } from '../src/api/client.js';

function fakeClient() {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const client = {
    async get() {
      return {
        providers: [{ id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test', hasSecret: true }],
        defaultProvider: 'openai',
        approveDestructive: false,
        acp: [],
      };
    },
    async post() { return undefined; },
    async put(path: string, body?: unknown) {
      calls.push({ method: 'PUT', path, body });
      return { ok: true };
    },
    async del() { return undefined; },
    sse() { return () => {}; },
  } as StudioApi;
  return { client, calls };
}

/** The page opens on Appearance; most settings live in another pane. */
async function openPane(user: ReturnType<typeof userEvent.setup>, name: RegExp): Promise<void> {
  await user.click(await screen.findByRole('tab', { name }));
}

describe('Settings', () => {
  it('masks a saved key and only sends it when changed', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^Providers/);
    const key = await screen.findByLabelText('API key');
    expect(key.getAttribute('placeholder')).toMatch(/saved/i);
    await user.click(screen.getByRole('button', { name: /save provider/i }));
    const first = fake.calls.find((entry) => entry.path === 'api/providers/openai');
    expect(first?.body).not.toHaveProperty('apiKey');
    expect(first?.body).not.toHaveProperty('imageModel');
    await user.type(key, 'sk-new');
    await user.click(screen.getByRole('button', { name: /save provider/i }));
    const saved = fake.calls.filter((entry) => entry.path === 'api/providers/openai').at(-1);
    expect(saved?.body).toMatchObject({ apiKey: 'sk-new' });
  });

  it('saves an image model beside the chat model', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^Providers/);
    const fields = await screen.findAllByLabelText('Image model');
    await user.type(fields[0]!, 'image-test');
    await user.click(screen.getByRole('button', { name: /save provider/i }));
    const saved = fake.calls.filter((entry) => entry.path === 'api/providers/openai').at(-1);
    expect(saved?.body).toMatchObject({ model: 'gpt-test', imageModel: 'image-test' });
  });

  it('fills a preset service so only the key is needed', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^Providers/);

    await user.selectOptions(await screen.findByLabelText(/^Service/), 'gemini');
    expect(screen.getByLabelText(/^Provider id/)).toHaveValue('gemini');
    await user.type(screen.getByLabelText('New API key'), 'AIza-test');
    await user.click(screen.getByRole('button', { name: /add provider/i }));

    const added = fake.calls.find((entry) => entry.path === 'api/providers/gemini');
    expect(added?.body).toMatchObject({
      label: 'Google Gemini',
      kind: 'openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      apiKey: 'AIza-test',
    });
  });

  it('renames a preset id when that provider already exists', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^Providers/);

    await user.selectOptions(await screen.findByLabelText(/^Service/), 'openai');

    expect(screen.getByLabelText(/^Provider id/)).toHaveValue('openai-2');
  });

  it('saves the destructive switch and ACP agents', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^Approval/);
    await user.click(await screen.findByLabelText(/approve destructive/i));
    await openPane(user, /^ACP agents/);
    await user.click(await screen.findByRole('button', { name: /add acp agent/i }));
    await user.type(screen.getByLabelText(/agent name/i), 'Mira');
    await user.click(screen.getByRole('button', { name: /save settings/i }));
    const saved = fake.calls.find((entry) => entry.path === 'api/settings');
    expect(saved?.body).toMatchObject({ approveDestructive: true, acp: [{ name: 'Mira', command: '', args: [] }] });
  });

  it('switches pane with the keyboard', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await screen.findByRole('heading', { name: 'Appearance' });
    const appearance = await screen.findByRole('tab', { name: /^Appearance/ });
    appearance.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: /^Language/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'settings-tab-language');
  });

  it('shows the projects folder and adopts the one the shell picks', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    let picked = 0;
    window.xuemint = {
      reveal: () => undefined,
      openExternal: () => undefined,
      workspace: {
        root: async () => ({ root: 'D:\\Xuemint Projects' }),
        choose: async () => {
          picked += 1;
          return { root: 'E:\\Films', changed: true, restarting: true };
        },
      },
    };
    try {
      render(<Settings client={fake.client} />);
      await openPane(user, /^Projects folder/);
      expect(await screen.findByText('D:\\Xuemint Projects')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /change folder/i }));
      expect(picked).toBe(1);
      expect(await screen.findByText('E:\\Films')).toBeInTheDocument();
      expect(screen.getByText(/restarting xuemint studio/i)).toBeInTheDocument();
    } finally {
      delete window.xuemint;
    }
  });

  it('shows the running build in About and explains that the preview cannot update', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await openPane(user, /^About/);
    expect((await screen.findAllByText('Development build')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /check for updates/i })).toBeDisabled();
    expect(screen.getByText(/open the installed app to receive updates/i)).toBeInTheDocument();
  });
});
