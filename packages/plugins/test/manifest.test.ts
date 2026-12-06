import { describe, expect, it } from 'vitest';
import { XuemintError } from '@xuemint/schema';
import { isReadOnly, needsConfirmation, parsePluginManifest, safePluginPath } from '../src/index.js';

const minimal = {
  schemaVersion: 1,
  id: 'demo.tools',
  name: 'Demo Tools',
  version: '1.0.0',
  main: 'index.mjs',
  actions: [{ id: 'run', title: 'Run', handler: 'run' }],
};

function failure(value: unknown): XuemintError {
  try {
    parsePluginManifest(value);
  } catch (error) {
    if (error instanceof XuemintError) return error;
    throw error;
  }
  throw new Error('The manifest was accepted.');
}

describe('plugin manifests', () => {
  it('fills in safe defaults', () => {
    const manifest = parsePluginManifest(minimal);
    expect(manifest.category).toBe('utility');
    expect(manifest.permissions).toEqual([]);
    expect(manifest.actions[0]).toMatchObject({
      description: '',
      effects: ['read'],
      permissions: [],
      scope: 'project',
      timeoutMs: 15000,
      input: { type: 'object', properties: {}, additionalProperties: false },
    });
    expect(isReadOnly(manifest.actions[0]!)).toBe(true);
    expect(needsConfirmation(manifest.actions[0]!)).toBe(false);
  });

  it('rejects duplicate plugins, actions and permissions', () => {
    expect(failure({ ...minimal, actions: [...minimal.actions, ...minimal.actions] }).code).toBe('PLUGIN_INVALID');
    expect(failure({ ...minimal, permissions: ['project.read', 'project.read'] }).code).toBe('PLUGIN_INVALID');
  });

  it('keeps every action permission inside the plugin grant', () => {
    const error = failure({
      ...minimal,
      actions: [{ ...minimal.actions[0], permissions: ['project.write'] }],
    });
    expect(error.message).toContain('must also be declared at the plugin level');
  });

  it('marks spending and sending actions for confirmation', () => {
    const manifest = parsePluginManifest({
      ...minimal,
      actions: [{ ...minimal.actions[0], effects: ['write', 'spend'] }],
    });
    expect(needsConfirmation(manifest.actions[0]!)).toBe(true);
    expect(isReadOnly(manifest.actions[0]!)).toBe(false);
  });

  it('rejects an id that is not a stable slug', () => {
    expect(failure({ ...minimal, id: 'Demo Tools' }).code).toBe('PLUGIN_INVALID');
  });
});

describe('safe plugin paths', () => {
  it('keeps a nested entry inside the plugin folder', () => {
    expect(safePluginPath('plugins/demo', 'lib/index.mjs')).toBe('plugins/demo/lib/index.mjs');
  });

  it('refuses traversal and absolute entries', () => {
    for (const entry of ['../escape.mjs', 'lib/../../escape.mjs', '/etc/passwd', 'lib//index.mjs']) {
      expect(safePluginPath('plugins/demo', entry), entry).toBeUndefined();
    }
  });
});
