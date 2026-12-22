import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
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
    expect(prompt).toContain('Xuemint Studio');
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

  it('leaves the skill playbook out until a skill is chosen', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0 });
    expect(prompt).not.toContain('Integration promo video');
    expect(prompt).not.toContain('motion_stage');
    expect(prompt).not.toContain('Skill:');
  });

  it('briefs the integration promo method when the skill is active, with the tools it needs', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0, skill: 'integration-promo' });
    expect(prompt).toContain('Skill: integration-promo — Integration promo video');
    expect(prompt).toContain('Active skill — Integration promo video');
    expect(prompt).toContain('directory_inspect');
    expect(prompt).toContain('web_read');
    expect(prompt).toContain('motion_stage');
    expect(prompt).toContain('motion_init');
    expect(prompt).toContain('motion_write');
    expect(prompt).toContain('motion_render');
    expect(prompt).toContain('motion_score');
    expect(prompt).toContain('film_inspect');
    expect(prompt).toContain('Instrument Serif');
    expect(prompt).toContain('project_render');
    expect(prompt).toContain('Shot list for the person');
    expect(prompt).toContain('pixel-wave');
    expect(prompt).toContain('accent');
  });

  it('keeps the editor rules and the skill playbook when a skill turn has a crowded cut list', () => {
    const clips = Array.from({ length: 300 }, (_unused, index) => ({
      id: `clp_${String(index).padStart(3, '0')}`,
      assetId: 'ast_a',
      start: index * 4,
      duration: 4,
      in: 0,
    }));
    const crowded = parseProject({ ...project, tracks: [{ id: 'trk_v1', kind: 'video', clips }] });
    const prompt = systemPrompt({ project: crowded, dir: 'trip', revision: 0, skill: 'integration-promo' });
    expect(prompt).toContain('timeline truncated');
    expect(prompt).toContain('Finish in film terms');
    expect(prompt).toContain('Active skill — Integration promo video');
    expect(prompt).toContain('project_render');
  });

  it('briefs keyframes and speed ramps and marks animated clips in the cut list', () => {
    const keyed = parseProject({
      ...project,
      tracks: [
        {
          id: 'trk_v1',
          kind: 'video',
          clips: [
            {
              id: 'clp_k',
              assetId: 'ast_a',
              start: 0,
              duration: 4,
              in: 0,
              keyframes: {
                scale: [{ at: 0, value: 1 }, { at: 2, value: 1.4 }],
                speed: [{ at: 0, value: 1 }, { at: 4, value: 2 }],
              },
            },
          ],
        },
      ],
    });
    const prompt = systemPrompt({ project: keyed, dir: 'trip', revision: 0 });
    expect(prompt).toContain('clip.update keyframes');
    expect(prompt).toContain('speed ramp');
    expect(prompt).toContain('clp_k 0.00→4.00 in 0.00 keys scale(2),speed(2)');
  });

  it('ignores an unknown skill id instead of guessing a playbook', () => {
    const prompt = systemPrompt({ project, dir: 'trip', revision: 0, skill: 'made-up' as never });
    expect(prompt).not.toContain('Active skill');
    expect(prompt).not.toContain('Skill:');
  });
});