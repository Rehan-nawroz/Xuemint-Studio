// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mat3Apply, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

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

function commit(label: string, value: string): void {
  const input = screen.getByLabelText(label);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

const camera = (patch: Record<string, unknown> = {}) => ({
  enabled: true,
  x: 0.5,
  y: 0.5,
  z: 1,
  rotateX: 0,
  rotateY: 0,
  rotateZ: 0,
  fov: (Math.atan(0.5) * 360) / Math.PI,
  focus: 1,
  aperture: 0,
  keys: [],
  ...patch,
});

describe('2.5D stage model', () => {
  it('keeps layers flat while the camera is off', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ z: 0.5 })] })] });
    const model = stageModel(project, 0.5, { width: 320, height: 180 });
    expect(model.layers[0]!.scene3d).toBeNull();
  });

  it('projects a layer moved toward the camera to twice its size', () => {
    const project = makeProject({ camera: camera(), tracks: [makeTrack({ clips: [makeClip({ z: 0.5 })] })] });
    const model = stageModel(project, 0.5, { width: 320, height: 180 });
    const layer = model.layers[0]!;
    expect(layer.scene3d).not.toBeNull();
    const m = layer.scene3d!.matrix;
    const centre = mat3Apply(m, 160, 90);
    expect(centre.x).toBeCloseTo(160, 4);
    expect(centre.y).toBeCloseTo(90, 4);
    const corner = mat3Apply(m, 0, 0);
    expect(corner.x).toBeCloseTo(-160, 4);
    expect(corner.y).toBeCloseTo(-90, 4);
    expect(layer.scene3d!.blur).toBe(0);
  });

  it('blurs a layer away from the focus plane', () => {
    const project = makeProject({
      camera: camera({ aperture: 1, focus: 1 }),
      tracks: [makeTrack({ clips: [makeClip({ z: -0.5 })] })],
    });
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.scene3d!.blur).toBeCloseTo((0.09 * 0.5) / 1.5 * 180, 4);
  });

  it('places point lights as glows in box fractions', () => {
    const project = makeProject({
      camera: camera(),
      lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFD0A0', intensity: 1.5, radius: 2 }],
      tracks: [makeTrack({ clips: [makeClip()] })],
    });
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
    expect(layer.scene3d!.lights).toHaveLength(1);
    expect(layer.scene3d!.lights[0]).toMatchObject({ x: 0.5, y: 0.5, color: '#FFD0A0', strength: 1.5 });
  });

  it('pans a nearer layer further than a far one', () => {
    const project = makeProject({
      camera: camera({ x: 0.4 }),
      tracks: [
        makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_a', z: 0 })] }),
        makeTrack({ id: 'trk_v2', clips: [makeClip({ id: 'clp_b', z: 0.5 })] }),
      ],
    });
    const model = stageModel(project, 0.5, { width: 320, height: 180 });
    const far = mat3Apply(model.layers[0]!.scene3d!.matrix, 160, 90);
    const near = mat3Apply(model.layers[1]!.scene3d!.matrix, 160, 90);
    expect(far.x).toBeGreaterThan(160);
    expect(near.x).toBeGreaterThan(far.x + 8);
  });
});

describe('2.5D stage rendering', () => {
  it('applies the homography as a matrix3d transform with blur and light glows', () => {
    const project = makeProject({
      camera: camera({ aperture: 1, focus: 1 }),
      lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }],
      tracks: [makeTrack({ clips: [makeClip({ z: -0.5 })] })],
    });
    render(<Stage store={storeWith(project)} />);
    const layer = document.querySelector('.stage__layer') as HTMLElement;
    expect(layer.style.transform).toContain('matrix3d(');
    expect(layer.style.transformOrigin).toBe('0px 0px');
    expect(layer.style.filter).toContain('blur(');
    expect(screen.getByTestId('stage-lights')).toBeInTheDocument();
    cleanup();
    const flat = makeProject({ tracks: [makeTrack({ clips: [makeClip()] })] });
    render(<Stage store={storeWith(flat)} />);
    const flatLayer = document.querySelector('.stage__layer') as HTMLElement;
    expect(flatLayer.style.transform).not.toContain('matrix3d(');
    expect(screen.queryByTestId('stage-lights')).not.toBeInTheDocument();
  });
});

describe('2.5D inspector', () => {
  it('edits clip depth and tilt', () => {
    const ops: Op[] = [];
    renderInspector(makeProject(), ops);
    const section = screen.getByRole('region', { name: '3D' });
    expect(within(section).getByLabelText('Depth (z)')).toBeInTheDocument();
    commit('Depth (z)', '0.4');
    commit('Tilt X', '15');
    commit('Tilt Y', '-25');
    expect(ops).toEqual([
      { op: 'clip.update', args: { clipId: 'clp_a', z: 0.4 } },
      { op: 'clip.update', args: { clipId: 'clp_a', rotateX: 15 } },
      { op: 'clip.update', args: { clipId: 'clp_a', rotateY: -25 } },
    ]);
  });

  it('turns the camera on and moves it', () => {
    const ops: Op[] = [];
    renderInspector(makeProject(), ops);
    const section = screen.getByRole('region', { name: 'Camera & lights' });
    fireEvent.click(within(section).getByLabelText('2.5D camera'));
    commit('Camera X', '0.4');
    commit('Camera Z', '1.5');
    commit('Aperture', '0.5');
    commit('Field of view', '40');
    expect(ops).toEqual([
      { op: 'camera.set', args: { enabled: true } },
      { op: 'camera.set', args: { x: 0.4 } },
      { op: 'camera.set', args: { z: 1.5 } },
      { op: 'camera.set', args: { aperture: 0.5 } },
      { op: 'camera.set', args: { fov: 40 } },
    ]);
  });

  it('adds, edits and removes lights', () => {
    const ops: Op[] = [];
    const project = makeProject({
      lights: [{ id: 'key', x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 }],
    });
    renderInspector(project, ops);
    const section = screen.getByRole('region', { name: 'Camera & lights' });
    commit('Light X', '0.2');
    commit('Intensity', '0.5');
    fireEvent.click(within(section).getByRole('button', { name: 'Add light' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Remove light: 1' }));
    expect(ops).toEqual([
      { op: 'light.update', args: { lightId: 'key', x: 0.2 } },
      { op: 'light.update', args: { lightId: 'key', intensity: 0.5 } },
      { op: 'light.add', args: { x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 } },
      { op: 'light.remove', args: { lightId: 'key' } },
    ]);
  });

  it('offers depth and tilt keyframes on picture clips', () => {
    renderInspector(makeProject());
    expect(screen.getByRole('button', { name: 'Add key: Depth (z)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Tilt X' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Tilt Y' })).toBeInTheDocument();
  });
});
