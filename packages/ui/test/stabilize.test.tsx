// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project, Stabilize } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Call = { path: string; body: unknown };

const sampleStabilize: Stabilize = {
  smoothness: 0.5,
  crop: 0.1,
  method: 'position',
  rollingShutter: 0,
  path: [
    { at: 0, x: 0.02, y: 0, scale: 1.25, rotation: 0, shear: 0 },
    { at: 2, x: -0.02, y: 0, scale: 1.25, rotation: 0, shear: 0 },
  ],
};

function stabilizedProject(overrides: Partial<Project> = {}): Project {
  return makeProject({
    tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', stabilize: sampleStabilize })] })],
    ...overrides,
  });
}

function fakeClient(project: Project, calls: Call[] = []) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path.endsWith('/stabilize')) {
        return { project, history: [], stabilize: sampleStabilize };
      }
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return client;
}

function renderInspector(project: Project, calls: Call[] = [], dir = 'demo') {
  const store = createEditorStore(fakeClient(project, calls));
  store.setState({ status: 'ready', project, selection: { trackId: 'trk_v', clipId: 'clp_a' }, playhead: 0.5 });
  render(<Inspector store={store} dir={dir} />);
  return { store, calls };
}

describe('stabilize inspector (A37)', () => {
  it('shows the Stabilize section with settings, button and status', () => {
    renderInspector(stabilizedProject());
    const section = screen.getByTestId('inspector-stabilize');
    expect(within(section).getByLabelText('Smoothness')).toHaveValue(0.5);
    expect(within(section).getByLabelText('Crop zoom')).toHaveValue(0.1);
    expect(within(section).getByLabelText('Method')).toHaveValue('position');
    expect(within(section).getByLabelText('Rolling shutter')).toHaveValue(0);
    expect(within(section).getByTestId('stabilize-clip')).toBeInTheDocument();
    expect(within(section).getByTestId('stabilize-remove')).toBeInTheDocument();
    expect(within(section).getByTestId('stabilize-status').textContent).toContain('Position');
    expect(within(section).getByTestId('stabilize-status').textContent).toContain('2 samples');
    cleanup();
  });

  it('shows "Not stabilised" for an unstabilised clip and hides for non-media clips', () => {
    const plain = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })] })] });
    renderInspector(plain);
    expect(screen.getByTestId('stabilize-status').textContent).toBe('Not stabilised');
    expect(screen.queryByTestId('stabilize-remove')).not.toBeInTheDocument();
    cleanup();
    const text = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, text: { value: 'Hi', runs: [], align: 'center', fontSize: 48, color: '#FFFFFF' } })] })] });
    renderInspector(text);
    expect(screen.queryByTestId('inspector-stabilize')).not.toBeInTheDocument();
    cleanup();
    const particles = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, particles: { preset: 'dust', seed: 1 } })] })] });
    renderInspector(particles);
    expect(screen.queryByTestId('inspector-stabilize')).not.toBeInTheDocument();
    cleanup();
  });

  it('posts the settings to the stabilize route and reloads', async () => {
    const plain = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })] })] });
    const { store, calls } = renderInspector(plain);
    const section = screen.getByTestId('inspector-stabilize');
    const smoothness = within(section).getByLabelText('Smoothness');
    fireEvent.focus(smoothness);
    fireEvent.change(smoothness, { target: { value: '0.8' } });
    fireEvent.blur(smoothness);
    const crop = within(section).getByLabelText('Crop zoom');
    fireEvent.focus(crop);
    fireEvent.change(crop, { target: { value: '0.2' } });
    fireEvent.blur(crop);
    fireEvent.change(within(section).getByLabelText('Method'), { target: { value: 'similarity' } });
    const rolling = within(section).getByLabelText('Rolling shutter');
    fireEvent.focus(rolling);
    fireEvent.change(rolling, { target: { value: '0.5' } });
    fireEvent.blur(rolling);
    fireEvent.click(within(section).getByTestId('stabilize-clip'));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/stabilize'))).toBe(true));
    const call = calls.find((entry) => entry.path.endsWith('/stabilize'))!;
    expect(call.path).toBe('api/projects/demo/stabilize');
    expect(call.body).toEqual({ clipId: 'clp_a', smoothness: 0.8, crop: 0.2, method: 'similarity', rollingShutter: 0.5 });
    await waitFor(() => expect(store.getState().notice?.message).toBe('Stabilised 2 samples.'));
    cleanup();
  });

  it('removes the stabilisation through stabilize.remove', () => {
    const { calls } = renderInspector(stabilizedProject());
    fireEvent.click(screen.getByTestId('stabilize-remove'));
    const ops = calls.map((call) => (call.body as { ops: { op: string; args: Record<string, unknown> }[] }).ops[0]!);
    expect(ops[0]).toEqual({ op: 'stabilize.remove', args: { clipId: 'clp_a' } });
    cleanup();
  });

  it('composes the correction into the stage layer transform', () => {
    const project = makeProject({
      width: 320,
      height: 180,
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              id: 'clp_a',
              assetId: 'ast_v',
              x: 0.5,
              y: 0.5,
              scale: 1,
              rotation: 0,
              stabilize: {
                smoothness: 0.5,
                crop: 0.1,
                method: 'position',
                rollingShutter: 0,
                path: [{ at: 0, x: 0.05, y: 0, scale: 1.2, rotation: 0, shear: 0.1 }],
              },
            }),
          ],
        }),
      ],
    });
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(layer.width).toBeCloseTo(320 * 1.2, 4);
    expect(layer.height).toBeCloseTo(180 * 1.2, 4);
    expect(layer.left).toBeCloseTo(320 * (0.5 + 1.2 * 0.05) - (320 * 1.2) / 2, 3);
    expect(layer.top).toBeCloseTo(180 * 0.5 - (180 * 1.2) / 2, 3);
    expect(layer.skew).toBeCloseTo((Math.atan(0.1) * 180) / Math.PI, 4);
    cleanup();
  });
});
