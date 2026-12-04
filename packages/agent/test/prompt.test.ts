import { describe, expect, it } from 'vitest';
import { parseProject } from '@mintdit/schema';
import { EDITOR_NAME, systemPrompt } from '../src/prompt.js';

const project = parseProject({
  schemaVersion: 3,
  id: 'prj_prompt',
  name: 'Prompt test',
  width: 320,
  height: 180,
  fps: 25,
  background: '#0F1F1B',
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  assets: [],
  revision: 0,
  updatedAt: new Date(0).toISOString(),
});

describe('systemPrompt', () => {
  it('briefs the editor with a name and a voice, not only the tools', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain(EDITOR_NAME);
    expect(prompt).toContain('cannot see or hear');
    expect(prompt).toContain('Keep replies short');
  });

  it('keeps the film facts and the canvas rule in reach', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 4 });
    expect(prompt).toContain('Revision: 4');
    expect(prompt).toContain('canvas_read');
    expect(prompt).toContain('Mintdit Studio');
  });

  it('spells out the ripple rule so a cut never leaves black', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).toContain('must close it');
    expect(prompt).toContain('treat that as the truth');
  });

  it('keeps the rules even when the cut list has to shrink', () => {
    /* Three hundred clips: the timeline yields to the tail, never the other way round. */
    const clips = Array.from({ length: 300 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(3, '0')}`,
      assetId: 'ast_a',
      start: index * 4,
      duration: 4,
      in: 0,
    }));
    const crowded = parseProject({
      ...project,
      tracks: [{ id: 'trk_v1', kind: 'video', clips }],
    });
    const prompt = systemPrompt({ project: crowded, dir: 'trip', revision: 0 });
    expect(prompt).toContain('timeline truncated');
    expect(prompt).toContain('canvas_read');
    expect(prompt).toContain('Finish in film terms');
  });
});