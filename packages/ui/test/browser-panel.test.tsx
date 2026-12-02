// @vitest-environment jsdom
import './setup.js';
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserPanel } from '../src/browser/BrowserPanel.js';
import type { BrowserBridge, BrowserSnapshot } from '../src/bridge.js';
import type { StudioApi } from '../src/api/client.js';

type Fake = {
  bridge: BrowserBridge;
  emit: (snapshot: BrowserSnapshot) => void;
  calls: {
    create: ReturnType<typeof vi.fn>;
    navigate: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    back: ReturnType<typeof vi.fn>;
    capture: ReturnType<typeof vi.fn>;
  };
};

function fake(snapshot: BrowserSnapshot): Fake {
  let listener: ((snapshot: BrowserSnapshot) => void) | null = null;
  const calls = {
    create: vi.fn(async () => 'tab_new'),
    navigate: vi.fn(async () => null as string | null),
    select: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    back: vi.fn(async () => undefined),
    capture: vi.fn(async () => 'data:image/png;base64,c2hvdA=='),
  };
  const bridge: BrowserBridge = {
    state: async () => snapshot,
    create: calls.create,
    close: calls.close,
    select: calls.select,
    navigate: calls.navigate,
    back: calls.back,
    forward: async () => undefined,
    reload: async () => undefined,
    stop: async () => undefined,
    setBounds: async () => undefined,
    setVisible: async () => undefined,
    capture: calls.capture,
    clearData: async () => undefined,
    onEvent: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return {
    bridge,
    calls,
    emit: (next) => listener?.(next),
  };
}

afterEach(() => {
  delete window.mintdit;
});

const oneTab: BrowserSnapshot = {
  tabs: [
    {
      id: 'tab_one',
      url: 'https://example.com/reference',
      title: 'Reference board',
      loading: false,
      canGoBack: true,
      canGoForward: false,
      favicon: null,
      error: null,
    },
    {
      id: 'tab_two',
      url: 'https://example.net/',
      title: 'Second reference',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      favicon: null,
      error: null,
    },
  ],
  activeTabId: 'tab_one',
  visible: true,
};

it('restores tabs, navigates and switches between them', async () => {
  const fakeBridge = fake(oneTab);
  window.mintdit = { browser: fakeBridge.bridge, openExternal: vi.fn() };
  const client = { post: vi.fn(async () => undefined) } as unknown as StudioApi;
  render(<BrowserPanel dir="trip" client={client} />);

  const address = await screen.findByLabelText('Address');
  await waitFor(() => expect(address).toHaveValue('https://example.com/reference'));
  expect(fakeBridge.calls.create).not.toHaveBeenCalled();

  const user = userEvent.setup();
  await user.clear(address);
  await user.type(address, 'example.org/notes');
  await user.keyboard('{Enter}');
  expect(fakeBridge.calls.navigate).toHaveBeenCalledWith('tab_one', 'example.org/notes');

  await user.click(screen.getByRole('tab', { name: 'Second reference' }));
  expect(fakeBridge.calls.select).toHaveBeenCalledWith('tab_two');

  fakeBridge.emit({ ...oneTab, activeTabId: 'tab_two' });
  await waitFor(() => expect(screen.getByLabelText('Address')).toHaveValue('https://example.net/'));
  await user.click(screen.getByRole('tab', { name: 'Reference board' }));
  fakeBridge.emit(oneTab);
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(fakeBridge.calls.back).toHaveBeenCalledWith('tab_one');

  fakeBridge.emit({ ...oneTab, tabs: [oneTab.tabs[0]!] });
  await user.click(screen.getByRole('button', { name: 'Close Reference board' }));
  expect(fakeBridge.calls.close).toHaveBeenCalledWith('tab_one');
});

it('opens a blank tab when the desktop has none', async () => {
  const fakeBridge = fake({ tabs: [], activeTabId: null, visible: false });
  window.mintdit = { browser: fakeBridge.bridge, openExternal: vi.fn() };
  render(<BrowserPanel dir="trip" client={{ post: vi.fn() } as unknown as StudioApi} />);
  await waitFor(() => expect(fakeBridge.calls.create).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Start a reference tab')).toBeInTheDocument();
});

it('saves a page and its screenshot to Canvas', async () => {
  const fakeBridge = fake(oneTab);
  window.mintdit = { browser: fakeBridge.bridge, openExternal: vi.fn() };
  const post = vi.fn(async () => undefined);
  render(<BrowserPanel dir="trip" client={{ post } as unknown as StudioApi} />);

  const user = userEvent.setup();
  await screen.findByLabelText('Address');
  await user.click(screen.getByRole('button', { name: 'Save reference to Canvas' }));
  await user.click(screen.getByRole('button', { name: 'Save reference' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(fakeBridge.calls.capture).toHaveBeenCalledWith('tab_one');
  expect(post).toHaveBeenCalledWith('api/projects/trip/browser/reference', {
    url: 'https://example.com/reference',
    title: 'Reference board',
    screenshot: 'data:image/png;base64,c2hvdA==',
  });
  expect(await screen.findByText('Saved to Canvas.')).toBeInTheDocument();
});

it('still saves the link when a screenshot cannot be captured', async () => {
  const fakeBridge = fake(oneTab);
  fakeBridge.calls.capture.mockRejectedValueOnce(new Error('Page is not ready'));
  window.mintdit = { browser: fakeBridge.bridge, openExternal: vi.fn() };
  const post = vi.fn(async () => undefined);
  render(<BrowserPanel dir="trip" client={{ post } as unknown as StudioApi} />);

  const user = userEvent.setup();
  await screen.findByLabelText('Address');
  await user.click(screen.getByRole('button', { name: 'Save reference to Canvas' }));
  await user.click(screen.getByRole('button', { name: 'Save reference' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith('api/projects/trip/browser/reference', {
    url: 'https://example.com/reference',
    title: 'Reference board',
    screenshot: null,
  });
  expect(await screen.findByText('Saved the link; no screenshot was available.')).toBeInTheDocument();
});

it('explains the browser in the web build', () => {
  render(<BrowserPanel dir="trip" />);
  expect(screen.getByText('Research beside the cut')).toBeInTheDocument();
  expect(screen.queryByLabelText('Address')).toBeNull();
});
