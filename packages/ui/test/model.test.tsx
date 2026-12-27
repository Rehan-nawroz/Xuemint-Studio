// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Asset, Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel, stageVisuals } from '../src/preview/model.js';
import { MediaPool } from '../src/media/MediaPool.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

const modelAsset: Asset = { id: 'ast_m', kind: 'model', path: 'assets/ast_m.obj', duration: null, width: null, height: null, hasAudio: false };

const modelLayer = (patch: Record<string, unknown> = {}) => ({
  yaw: 0,
  pitch: 0,
  roll: 0,
  spin: 0,
  size: 0.8,
  color: '#ffffff',
  ambient: 0.35,
  wireframe: false,
  keys: [],
  ...patch,
});

function modelProject(patch: Record<string, unknown> = {}, clipPatch: Record<string, unknown> = {}): Project {
  return makeProject({
    assets: [...makeProject().assets, modelAsset],
    tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_m', model: modelLayer(patch), ...clipPatch })] })],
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

describe('3D model stage model (A34)', () => {
  it('lists a model clip as a model visual with its format', () => {
    const project = modelProject();
    expect(stageVisuals(project)).toEqual([{ clipId: 'clp_a', assetId: 'ast_m', kind: 'model', aboveText: false }]);
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.kind).toBe('model');
    expect(layer.model).toMatchObject({ yaw: 0, size: 0.8 });
    expect(layer.modelFormat).toBe('obj');
    expect(layer.src).toBe('media/ast_m');
  });

  it('keeps media clips free of a model layer', () => {
    const project = makeProject();
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.kind).toBe('video');
    expect(layer.model).toBeNull();
    expect(layer.modelFormat).toBeNull();
  });
});

describe('3D model stage rendering (A34)', () => {
  it('mounts a model canvas for a model clip', () => {
    render(<Stage store={storeWith(modelProject())} />);
    expect(screen.getByTestId('stage-model')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-video')).not.toBeInTheDocument();
    cleanup();
  });
});

describe('3D model inspector (A34)', () => {
  it('edits rotation, spin, size, colour, ambient and wireframe', () => {
    const ops: Op[] = [];
    renderInspector(modelProject(), ops);
    const section = screen.getByRole('region', { name: 'Model' });
    expect(within(section).getByLabelText('Yaw')).toBeInTheDocument();
    commit('Yaw', '45', section);
    commit('Pitch', '10', section);
    commit('Roll', '-15', section);
    commit('Spin °/s', '90', section);
    commit('Size', '0.6', section);
    commit('Ambient', '0.5', section);
    commit('Colour', '#ff8800', section);
    fireEvent.click(within(section).getByLabelText('Wireframe'));
    expect(ops).toEqual([
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ yaw: 45 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ pitch: 10 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ roll: -15 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ spin: 90 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ size: 0.6 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ ambient: 0.5 }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ color: '#ff8800' }) } },
      { op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ wireframe: true }) } },
    ]);
  });

  it('adds a rotation key at the playhead, edits it and removes it', () => {
    const ops: Op[] = [];
    renderInspector(modelProject({ yaw: 30 }), ops);
    const section = screen.getByRole('region', { name: 'Model' });
    fireEvent.click(within(section).getByRole('button', { name: 'Add key' }));
    expect(ops[0]).toEqual({
      op: 'clip.setModel',
      args: { clipId: 'clp_a', model: modelLayer({ yaw: 30, keys: [{ at: 0.5, yaw: 30, pitch: 0, roll: 0, ease: 'linear' }] }) },
    });
    cleanup();
    const withKey = modelProject({ keys: [{ at: 0, yaw: 0, pitch: 0, roll: 0, ease: 'linear' }] });
    const ops2: Op[] = [];
    renderInspector(withKey, ops2);
    const section2 = screen.getByRole('region', { name: 'Model' });
    commit('Key yaw', '90', section2);
    expect(ops2[0]).toEqual({
      op: 'clip.setModel',
      args: { clipId: 'clp_a', model: modelLayer({ keys: [{ at: 0, yaw: 90, pitch: 0, roll: 0, ease: 'linear' }] }) },
    });
    fireEvent.click(within(section2).getByRole('button', { name: 'Remove key: 1' }));
    expect(ops2[1]).toEqual({ op: 'clip.setModel', args: { clipId: 'clp_a', model: modelLayer({ keys: [] }) } });
  });

  it('hides the model section for media clips', () => {
    renderInspector(makeProject());
    expect(screen.queryByRole('region', { name: 'Model' })).not.toBeInTheDocument();
  });
});

describe('3D model media pool (A34)', () => {
  it('shows a model card with an icon and places a model clip', async () => {
    const project = makeProject({ assets: [...makeProject().assets, modelAsset] });
    const ops: Op[] = [];
    const store = createEditorStore(fakeClient(project, ops));
    store.setState({ status: 'ready', project, playhead: 0 });
    render(<MediaPool store={store} dir="trip" />);
    const card = screen.getByRole('article', { name: 'ast_m.obj' });
    expect(card.querySelector('img')).toBeNull();
    await userEvent.setup().click(within(card).getByRole('button', { name: /add ast_m\.obj/i }));
    expect(ops).toEqual([
      { op: 'clip.add', args: { trackId: 'trk_v', assetId: 'ast_m', start: 0, duration: 5, model: {} } },
    ]);
  });
});
