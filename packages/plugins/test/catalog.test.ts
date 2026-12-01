import { describe, expect, it } from 'vitest';
import { MintditError } from '@mintdit/schema';
import { isOfficialRepository, parsePluginCatalog } from '../src/index.js';

const entry = {
  id: 'title-pack',
  name: 'Title Pack',
  version: '1.0.0',
  description: 'A small set of title cards.',
  publisher: { name: 'Rehan Nawroz', github: 'Rehan-nawroz' },
  license: 'MIT',
  licensePath: 'plugins/title-pack/LICENSE',
  category: 'text',
  path: 'plugins/title-pack',
  readme: 'plugins/title-pack/README.md',
  icon: 'plugins/title-pack/icon.svg',
  screenshots: ['plugins/title-pack/screenshots/overview.png'],
  permissions: ['project.write'],
  minAppVersion: '0.1.0',
};

function catalog(plugins: unknown[] = [entry]): unknown {
  return { schemaVersion: 1, plugins };
}

function failure(value: unknown): unknown {
  try {
    parsePluginCatalog(value);
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('the plugin catalog', () => {
  it('parses a complete official entry', () => {
    expect(parsePluginCatalog(catalog()).plugins[0]).toMatchObject({
      id: 'title-pack',
      category: 'text',
      permissions: ['project.write'],
    });
  });

  it('requires each plugin path to match its id', () => {
    expect(failure(catalog([{ ...entry, path: 'plugins/other' }]))).toMatchObject({ code: 'PLUGIN_INVALID' });
    expect(failure(catalog([{ ...entry, id: 'other' }]))).toMatchObject({ code: 'PLUGIN_INVALID' });
  });

  it('keeps every linked file inside the plugin folder', () => {
    for (const override of [
      { readme: 'plugins/title-pack/../other/README.md' },
      { licensePath: '/LICENSE' },
      { icon: 'plugins\\title-pack\\icon.svg' },
      { screenshots: ['README.png'] },
    ]) {
      expect(failure(catalog([{ ...entry, ...override }]))).toMatchObject({ code: 'PLUGIN_INVALID' });
    }
  });

  it('rejects duplicate ids, unknown categories and excessive catalogs', () => {
    expect(failure(catalog([entry, entry]))).toMatchObject({ code: 'PLUGIN_INVALID' });
    expect(failure(catalog([{ ...entry, category: 'games' }]))).toMatchObject({ code: 'PLUGIN_INVALID' });
    const many = Array.from({ length: 101 }, (_, index) => ({
      ...entry,
      id: `plugin-${String(index)}`,
      path: `plugins/plugin-${String(index)}`,
      readme: `plugins/plugin-${String(index)}/README.md`,
      licensePath: `plugins/plugin-${String(index)}/LICENSE`,
      icon: undefined,
      screenshots: [],
    }));
    expect(failure(catalog(many))).toMatchObject({ code: 'PLUGIN_INVALID' });
  });

  it('recognizes only the official repository', () => {
    expect(isOfficialRepository('Rehan-nawroz/mintdit-plugins')).toBe(true);
    expect(isOfficialRepository('rehan-nawroz/MINTDIT-PLUGINS')).toBe(true);
    expect(isOfficialRepository('someone/mintdit-plugins')).toBe(false);
  });
});
