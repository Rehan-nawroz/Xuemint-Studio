// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from '../src/pages/Settings.js';
import type { StudioApi } from '../src/api/client.js';
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, THEME_KEY, readStoredAppearance, setAppearance } from '../src/app/theme.js';
import { setLocale } from '../src/i18n/store.js';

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

beforeEach(() => {
  setAppearance(DEFAULT_APPEARANCE);
  window.localStorage.clear();
  document.cookie = `${APPEARANCE_KEY}=; Max-Age=0; Path=/`;
  document.cookie = `${THEME_KEY}=; Max-Age=0; Path=/`;
  setLocale('en');
});

describe('Settings', () => {
  it('applies appearance choices from the Appearance card', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await screen.findByRole('heading', { name: 'Appearance' });

    await user.selectOptions(screen.getByLabelText('Theme mode'), 'light');
    expect(document.documentElement.dataset.theme).toBe('light');
    await user.click(screen.getByRole('radio', { name: 'Forest' }));
    expect(document.documentElement.dataset.palette).toBe('forest');
    await user.selectOptions(screen.getByLabelText('Monitor theme'), 'dark');
    expect(document.documentElement.dataset.monitorTheme).toBe('dark');
    await user.click(screen.getByRole('switch', { name: /built-in browser/i }));
    await user.selectOptions(screen.getByLabelText('Font style'), 'serif');
    expect(document.documentElement.dataset.fontStyle).toBe('serif');
    await user.selectOptions(screen.getByLabelText('Text size'), 'large');
    expect(document.documentElement.dataset.textSize).toBe('large');
    await user.selectOptions(screen.getByLabelText('Content width'), 'wide');
    expect(document.documentElement.dataset.contentWidth).toBe('wide');
    await user.selectOptions(screen.getByLabelText('File icons'), 'rounded');
    expect(document.documentElement.dataset.fileIcons).toBe('rounded');
    await user.click(screen.getByRole('switch', { name: /blur and glass effects/i }));
    expect(document.documentElement.dataset.blur).toBe('off');

    expect(readStoredAppearance()).toMatchObject({
      themeMode: 'light',
      palette: 'forest',
      monitorTheme: 'dark',
      builtinBrowser: true,
      fontStyle: 'serif',
      textSize: 'large',
      contentWidth: 'wide',
      fileIcons: 'rounded',
      blurEffects: false,
    });
  });

  it('changes the display language from the Appearance card', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await screen.findByRole('heading', { name: 'Appearance' });
    try {
      await user.selectOptions(screen.getByLabelText('Language'), 'fr');
      expect(document.documentElement.lang).toBe('fr');
      expect(await screen.findByRole('heading', { name: 'Apparence' })).toBeInTheDocument();
    } finally {
      setLocale('en');
    }
  });

  it('searches the grouped settings sections and shows an empty state', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await screen.findByRole('heading', { name: 'Appearance' });
    const search = screen.getByRole('searchbox', { name: /search settings/i });

    await user.type(search, 'provider');
    expect(screen.getByRole('tab', { name: /^Providers/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^Appearance/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Providers' })).toBeInTheDocument();

    await user.clear(search);
    expect(screen.getByRole('tab', { name: /^Appearance/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument();

    await user.type(search, 'privacy');
    expect(screen.getByRole('tab', { name: /^Privacy Policy/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'no-such-setting');
    expect(screen.getByText(/no settings match your search/i)).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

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

  it('shows the Privacy Policy and Terms of Use sections with readable content', async () => {
    const fake = fakeClient();
    const user = userEvent.setup();
    render(<Settings client={fake.client} />);
    await screen.findByRole('heading', { name: 'Appearance' });

    await openPane(user, /^Privacy Policy/);
    expect(await screen.findByRole('heading', { name: 'Privacy Policy', level: 2 })).toBeInTheDocument();
    expect(screen.getByText(/what stays on your device/i)).toBeInTheDocument();
    expect(screen.getByText(/^Last updated December 30, 2026$/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /terms of use/i }).some((link) => link.getAttribute('href') === '#/settings/terms')).toBe(true);

    await openPane(user, /^Terms of Use/);
    expect(await screen.findByRole('heading', { name: 'Terms of Use', level: 2 })).toBeInTheDocument();
    expect(screen.getByText(/source-available license/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /privacy policy/i }).some((link) => link.getAttribute('href') === '#/settings/privacy')).toBe(true);
  });

  it('opens a deep-linked legal section and marks translated copies as convenience translations', async () => {
    const fake = fakeClient();
    setLocale('fr');
    try {
      render(<Settings client={fake.client} initialSection="privacy" />);
      expect(await screen.findByRole('heading', { name: 'Politique de confidentialité', level: 2 })).toBeInTheDocument();
      expect(screen.getByText(/la version anglaise fait foi/i)).toBeInTheDocument();
    } finally {
      setLocale('en');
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
