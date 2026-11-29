// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { readRecentProjects, rememberRecentProject } from '../src/app/recent.js';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('recent projects', () => {
  it('keeps the latest six and moves a repeat to the top', () => {
    const storage = memoryStorage();
    for (let index = 0; index < 7; index += 1) {
      rememberRecentProject({ dir: `film-${index}`, name: `Film ${index}` }, storage);
    }
    expect(readRecentProjects(storage).map((entry) => entry.dir)).toEqual(['film-6', 'film-5', 'film-4', 'film-3', 'film-2', 'film-1']);
    rememberRecentProject({ dir: 'film-3', name: 'Film 3' }, storage);
    expect(readRecentProjects(storage)[0]!.dir).toBe('film-3');
    expect(readRecentProjects(storage)).toHaveLength(6);
  });

  it('ignores malformed storage instead of breaking the editor', () => {
    const storage = { getItem: () => '{nope', setItem: () => {} };
    expect(readRecentProjects(storage)).toEqual([]);
  });
});
