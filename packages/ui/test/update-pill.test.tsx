// @vitest-environment jsdom
import './setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UpdatePill } from '../src/app/UpdatePill.js';
import type { UpdateState } from '../src/bridge.js';

const base: UpdateState = {
  status: 'available',
  currentVersion: '0.2.0',
  version: '0.2.1',
  notes: '',
  percent: null,
  error: null,
  checkedAt: Date.now(),
};

function stubBridge(state: UpdateState) {
  const download = vi.fn(async () => ({ ...state, status: 'downloading' as const }));
  const install = vi.fn(async () => state);
  const check = vi.fn(async () => state);
  window.xuemint = {
    updates: {
      state: async () => state,
      check,
      download,
      install,
      onEvent: () => () => {},
    },
  };
  return { download, install, check };
}

afterEach(() => {
  delete (window as { xuemint?: unknown }).xuemint;
  cleanup();
});

describe('UpdatePill', () => {
  it('offers the available version and downloads it on click', async () => {
    const calls = stubBridge(base);
    render(<UpdatePill />);
    const button = await screen.findByRole('button', { name: /download v0\.2\.1/i });
    expect(button).toHaveTextContent('Update to v0.2.1');
    await userEvent.setup().click(button);
    expect(calls.download).toHaveBeenCalledTimes(1);
  });

  it('asks for a restart once the download is ready', async () => {
    const calls = stubBridge({ ...base, status: 'ready', percent: 100 });
    render(<UpdatePill />);
    const button = await screen.findByRole('button', { name: /restart to install it/i });
    expect(button).toHaveTextContent('Restart to update');
    await userEvent.setup().click(button);
    expect(calls.install).toHaveBeenCalledTimes(1);
  });

  it('draws nothing when the studio is already current', async () => {
    stubBridge({ ...base, status: 'idle', version: null, checkedAt: Date.now() });
    render(<UpdatePill />);
    await Promise.resolve();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stays out of a browser preview with no desktop bridge', () => {
    render(<UpdatePill />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
