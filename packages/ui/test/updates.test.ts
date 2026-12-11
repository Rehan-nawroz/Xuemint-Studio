import { describe, expect, it } from 'vitest';
import { updateActionLabel, updateStatusLine, updateView, versionLabel } from '../src/app/updates.js';
import type { UpdateState } from '../src/bridge.js';

const base: UpdateState = {
  status: 'idle',
  currentVersion: '0.2.0',
  version: null,
  notes: '',
  percent: null,
  error: null,
  checkedAt: null,
};

describe('versionLabel', () => {
  it('prints a v-prefixed version once', () => {
    expect(versionLabel('0.2.1')).toBe('v0.2.1');
    expect(versionLabel('v0.2.1')).toBe('v0.2.1');
  });

  it('names a build without package metadata', () => {
    expect(versionLabel(null)).toBe('Development build');
  });
});

describe('updateView', () => {
  it('offers the new version as a one-click download', () => {
    expect(updateView({ ...base, status: 'available', version: '0.2.1' })).toMatchObject({
      label: 'Update to v0.2.1',
      tone: 'accent',
      action: 'download',
    });
  });

  it('tracks the download and then asks for a restart', () => {
    expect(updateView({ ...base, status: 'downloading', version: '0.2.1', percent: 42.4 })).toMatchObject({
      label: 'Updating 42%',
      action: null,
      percent: 42,
    });
    expect(updateView({ ...base, status: 'ready', version: '0.2.1' })).toMatchObject({
      label: 'Restart to update',
      tone: 'ready',
      action: 'install',
    });
  });

  it('turns a failure into a retry', () => {
    expect(updateView({ ...base, status: 'error', error: 'offline' })).toMatchObject({
      label: 'Update failed',
      tone: 'danger',
      action: 'retry',
    });
  });

  it('stays hidden when there is nothing to do', () => {
    expect(updateView(base)).toBeNull();
    expect(updateView({ ...base, status: 'checking' })).toBeNull();
    expect(updateView({ ...base, status: 'unsupported' })).toBeNull();
    expect(updateView(null)).toBeNull();
  });
});

describe('updateStatusLine', () => {
  it('says when a build is available and when it is ready', () => {
    expect(updateStatusLine({ ...base, status: 'available', version: '0.2.1' })).toBe('v0.2.1 is available to download.');
    expect(updateStatusLine({ ...base, status: 'downloading', version: '0.2.1', percent: 12 })).toBe('Downloading v0.2.1 — 12%.');
    expect(updateStatusLine({ ...base, status: 'ready', version: '0.2.1' })).toBe('v0.2.1 is downloaded and ready to install.');
  });

  it('distinguishes an unchecked build from an up-to-date one', () => {
    expect(updateStatusLine(base)).toBe('Not checked yet.');
    expect(updateStatusLine({ ...base, checkedAt: Date.now() })).toBe('You are on the latest version.');
    expect(updateStatusLine(null)).toMatch(/installed desktop app/);
  });
});

describe('updateActionLabel', () => {
  it('names the next step for each state', () => {
    expect(updateActionLabel(base)).toBe('Check for updates');
    expect(updateActionLabel({ ...base, status: 'available', version: '0.2.1' })).toBe('Download v0.2.1');
    expect(updateActionLabel({ ...base, status: 'downloading', version: '0.2.1' })).toBe('Downloading…');
    expect(updateActionLabel({ ...base, status: 'ready', version: '0.2.1' })).toBe('Restart and install');
    expect(updateActionLabel({ ...base, status: 'checking' })).toBe('Checking…');
  });
});
