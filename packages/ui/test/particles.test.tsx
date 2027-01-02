// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel, stageVisuals } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import { addParticleOps } from '../src/timeline/add-particle.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function particlesProject(patch: Record<string, unknown> = {}, clipPatch: Record<string, unknown> = {}): Project {
  return makeProject({
    tracks: [
      makeTrack({
        clips: [makeClip({ id: 'clp_a', assetId: null, particles: { preset: 'snow', seed: 1, ...patch }, ...clipPatch })],
      }),
    ],
  });
}

function fakeClient(project: Project, ops: Op[] = []) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: Op[] }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return client;
}

function storeWith(project: Project, ops: Op[] = []) {
  const store = createEditorStore(fakeClient(project, ops));
  store.setState({ status: 'ready', project, playhead: 0.5 });
  return store;
}

function renderInspector(project: Project, ops: Op[] = []) {
  const store = createEditorStore(fakeClient(project, ops));
  store.setState({ status: 'ready', project, selection: { trackId: 'trk_v', clipId: 'clp_a' }, playhead: 0.5 });
  render(<Inspector store={store} />);
  return ops;
}

function commit(label: string, value: string, scope?: HTMLElement): void {
  const input = scope === undefined ? screen.getByLabelText(label) : within(scope).getByLabelText(label);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('particle stage model (A35)', () => {
  it('lists a particle clip as a particles visual with no asset', () => {
    const project = particlesProject();
    expect(stageVisuals(project)).toEqual([{ clipId: 'clp_a', assetId: '', kind: 'particles', aboveText: false }]);
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.kind).toBe('particles');
    expect(layer.particles).toEqual({ preset: 'snow', seed: 1 });
    expect(layer.src).toBe('');
    expect(layer.assetId).toBe('');
    expect(layer.local).toBe(0.5);
  });

  it('keeps media clips free of a particle layer', () => {
    const project = makeProject();
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.kind).toBe('video');
    expect(layer.particles).toBeNull();
  });
});

describe('particle stage rendering (A35)', () => {
  it('mounts a particle canvas for a particle clip', () => {
    render(<Stage store={storeWith(particlesProject())} />);
    expect(screen.getByTestId('stage-particles')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-video')).not.toBeInTheDocument();
    cleanup();
  });
});

describe('particle inspector (A35)', () => {
  it('shows the resolved preset values and edits them as overrides', () => {
    const ops: Op[] = [];
    renderInspector(particlesProject(), ops);
    const section = screen.getByRole('region', { name: 'Particles' });
    expect((within(section).getByLabelText('Preset') as HTMLSelectElement).value).toBe('snow');
    expect((within(section).getByLabelText('Count') as HTMLInputElement).value).toBe('140');
    expect((within(section).getByLabelText('Direction °') as HTMLInputElement).value).toBe('90');
    expect((within(section).getByLabelText('Shape') as HTMLSelectElement).value).toBe('snowflake');
    commit('Count', '80', section);
    commit('Seed', '12', section);
    commit('Speed', '0.5', section);
    commit('Gravity', '0.1', section);
    commit('Wind', '-0.2', section);
    commit('Turbulence', '0.4', section);
    commit('Lifetime (s)', '3', section);
    commit('Size', '0.02', section);
    commit('Size variance', '0.25', section);
    commit('Opacity', '0.5', section);
    commit('Trail', '0.3', section);
    commit('Colour', '#ff0000', section);
    commit('Colour 2', '#00ff00', section);
    expect(ops).toEqual([
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, count: 80 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 12 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, speed: 0.5 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, gravity: 0.1 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, wind: -0.2 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, turbulence: 0.4 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, lifetime: 3 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, size: 0.02 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, sizeVariance: 0.25 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, opacity: 0.5 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, trail: 0.3 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, color: '#ff0000' } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, color2: '#00ff00' } } },
    ]);
  });

  it('edits the emitter, direction, spread, shape, blend, fade, preset and loop', () => {
    const ops: Op[] = [];
    renderInspector(particlesProject(), ops);
    const section = screen.getByRole('region', { name: 'Particles' });
    commit('Emitter X', '0.25', section);
    commit('Emitter Y', '0.1', section);
    commit('Emitter width', '0.5', section);
    commit('Emitter height', '0.2', section);
    commit('Direction °', '-90', section);
    commit('Spread °', '45', section);
    fireEvent.change(within(section).getByLabelText('Shape'), { target: { value: 'square' } });
    fireEvent.change(within(section).getByLabelText('Blend'), { target: { value: 'add' } });
    fireEvent.change(within(section).getByLabelText('Fade'), { target: { value: 'out' } });
    fireEvent.click(within(section).getByLabelText('Loop forever'));
    fireEvent.change(within(section).getByLabelText('Preset'), { target: { value: 'sparks' } });
    expect(ops).toEqual([
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, emitter: { x: 0.25, y: 0.02, width: 1, height: 0.02 } } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, emitter: { x: 0.5, y: 0.1, width: 1, height: 0.02 } } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, emitter: { x: 0.5, y: 0.02, width: 0.5, height: 0.02 } } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, emitter: { x: 0.5, y: 0.02, width: 1, height: 0.2 } } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, direction: -90 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, spread: 45 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, shape: 'square' } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, blend: 'add' } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, fade: 'out' } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, loop: false } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'sparks', seed: 1 } } },
    ]);
  });

  it('chooses a custom sprite image asset and clears it back to the built-in shape', () => {
    const ops: Op[] = [];
    const base = particlesProject();
    const withBill: Project = {
      ...base,
      assets: [...base.assets, { id: 'ast_bill', kind: 'image', path: 'assets/bill.png', duration: null, width: 1200, height: 505, hasAudio: false }],
    };
    renderInspector(withBill, ops);
    const section = screen.getByRole('region', { name: 'Particles' });
    const select = within(section).getByLabelText('Sprite image') as HTMLSelectElement;
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'ast_bill' } });
    expect(ops).toEqual([
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, sprite: 'ast_bill' } } },
    ]);
    cleanup();

    const withSprite = particlesProject({ sprite: 'ast_bill' });
    const withSpriteBill: Project = {
      ...withSprite,
      assets: [...withSprite.assets, { id: 'ast_bill', kind: 'image', path: 'assets/bill.png', duration: null, width: 1200, height: 505, hasAudio: false }],
    };
    const cleared: Op[] = [];
    renderInspector(withSpriteBill, cleared);
    const second = screen.getByRole('region', { name: 'Particles' });
    const selected = within(second).getByLabelText('Sprite image') as HTMLSelectElement;
    expect(selected.value).toBe('ast_bill');
    fireEvent.change(selected, { target: { value: '' } });
    expect(cleared).toEqual([
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'snow', seed: 1, sprite: null } } },
    ]);
  });

  it('hides the particle section for media clips', () => {
    renderInspector(makeProject());
    expect(screen.queryByRole('region', { name: 'Particles' })).not.toBeInTheDocument();
  });
});

describe('add particle placement (A35)', () => {
  it('adds a video track and a dust particle clip when the film has no video track', () => {
    const project = makeProject({ tracks: [] });
    const placement = addParticleOps(project, 1.5);
    expect(placement.ops[0]).toEqual({ op: 'track.add', args: { id: placement.trackId, kind: 'video' } });
    const add = placement.ops[1] as { op: string; args: Record<string, unknown> };
    expect(add.op).toBe('clip.add');
    expect(add.args.trackId).toBe(placement.trackId);
    expect(add.args.assetId).toBeNull();
    expect(add.args.start).toBe(1.5);
    expect(add.args.duration).toBe(4);
    expect(add.args.particles).toEqual({ preset: 'dust' });
  });

  it('reuses an unlocked video track and moves past a clip already at the playhead', () => {
    const project = particlesProject();
    const placement = addParticleOps(project, 1, 'sparks');
    expect(placement.ops).toHaveLength(1);
    expect(placement.trackId).toBe('trk_v');
    expect(placement.start).toBe(2);
    const add = placement.ops[0] as { op: string; args: Record<string, unknown> };
    expect(add.args.particles).toEqual({ preset: 'sparks' });
  });
});

describe('light-effect particle presets (BP9)', () => {
  it('lists the bokeh, light leak and streak presets and shapes and edits them', () => {
    const ops: Op[] = [];
    renderInspector(particlesProject({ preset: 'bokeh' }), ops);
    const section = screen.getByRole('region', { name: 'Particles' });
    const preset = within(section).getByLabelText('Preset') as HTMLSelectElement;
    const shape = within(section).getByLabelText('Shape') as HTMLSelectElement;
    expect(preset.value).toBe('bokeh');
    expect(shape.value).toBe('bokeh');
    const presetLabels = [...preset.querySelectorAll('option')].map((option) => option.textContent);
    expect(presetLabels).toEqual(expect.arrayContaining(['Bokeh', 'Light leak', 'Anamorphic streak']));
    const shapeLabels = [...shape.querySelectorAll('option')].map((option) => option.textContent);
    expect(shapeLabels).toEqual(expect.arrayContaining(['Bokeh orb', 'Streak']));
    fireEvent.change(preset, { target: { value: 'light-leak' } });
    fireEvent.change(shape, { target: { value: 'streak' } });
    expect(ops).toEqual([
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'light-leak', seed: 1 } } },
      { op: 'clip.setParticles', args: { clipId: 'clp_a', particles: { preset: 'bokeh', seed: 1, shape: 'streak' } } },
    ]);
  });
});
