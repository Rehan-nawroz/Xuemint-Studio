// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MotionTrack, Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Call = { path: string; body: unknown };

const sampleTrack: MotionTrack = {
  id: 'mtr_1',
  name: 'Point 1',
  kind: 'point',
  assetId: 'ast_v',
  start: 0,
  duration: 2,
  region: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
  samples: [
    { at: 0, x: 0.5, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
    { at: 1, x: 0.6, y: 0.5, scale: 1, rotation: 0, confidence: 1 },
  ],
};

function trackingProject(overrides: Partial<Project> = {}): Project {
  return makeProject({ motionTracks: [sampleTrack], ...overrides });
}

function fakeClient(project: Project, calls: Call[] = []) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path.endsWith('/track')) {
        return { project, history: [], track: sampleTrack };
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

describe('tracking inspector (A36)', () => {
  it('shows the Tracking section for a picture clip with kind, region and stored tracks', () => {
    renderInspector(trackingProject());
    const section = screen.getByTestId('inspector-tracking');
    expect(within(section).getByLabelText('Track kind')).toHaveValue('point');
    expect(within(section).getByLabelText('Track region X')).toBeInTheDocument();
    expect(within(section).getByLabelText('Track region Y')).toBeInTheDocument();
    expect(within(section).getByLabelText('Track region W')).toBeInTheDocument();
    expect(within(section).getByLabelText('Track region H')).toBeInTheDocument();
    expect(within(section).getByTestId('track-clip')).toBeInTheDocument();
    expect(within(section).getByTestId('track-row-mtr_1')).toBeInTheDocument();
    cleanup();
  });

  it('hides the Tracking section for a clip without picture media', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, particles: { preset: 'dust', seed: 1 } })] })],
    });
    renderInspector(project);
    expect(screen.queryByTestId('inspector-tracking')).not.toBeInTheDocument();
    cleanup();
  });

  it('posts to the track route with the region and reloads', async () => {
    const { store, calls } = renderInspector(trackingProject());
    fireEvent.click(screen.getByTestId('track-clip'));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/track'))).toBe(true));
    const call = calls.find((entry) => entry.path.endsWith('/track'))!;
    expect(call.path).toBe('api/projects/demo/track');
    expect(call.body).toEqual({ clipId: 'clp_a', kind: 'point', region: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } });
    await waitFor(() => expect(store.getState().notice?.message).toBe('Tracked 2 samples.'));
    cleanup();
  });

  it('omits the region for a face track unless the region was edited, and bakes when asked', async () => {
    const { calls } = renderInspector(trackingProject());
    const section = screen.getByTestId('inspector-tracking');
    fireEvent.change(within(section).getByLabelText('Track kind'), { target: { value: 'face' } });
    fireEvent.click(within(section).getByLabelText('Bake into keyframes'));
    fireEvent.click(within(section).getByTestId('track-clip'));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/track'))).toBe(true));
    const call = calls.find((entry) => entry.path.endsWith('/track'))!;
    expect(call.body).toEqual({ clipId: 'clp_a', kind: 'face', apply: 'position' });
    cleanup();
  });

  it('attaches x and y links, bakes position and removes a stored track', () => {
    const { calls } = renderInspector(trackingProject());
    const row = screen.getByTestId('track-row-mtr_1');
    fireEvent.click(within(row).getByLabelText('Attach X Point 1'));
    fireEvent.click(within(row).getByLabelText('Attach Y Point 1'));
    fireEvent.click(within(row).getByLabelText('Bake position Point 1'));
    fireEvent.click(within(row).getByLabelText('Remove Point 1'));
    const ops = calls.map((call) => (call.body as { ops: { op: string; args: Record<string, unknown> }[] }).ops[0]!);
    expect(ops[0]).toEqual({
      op: 'link.add',
      args: { target: { kind: 'clip', clipId: 'clp_a', property: 'x' }, source: { kind: 'track', trackId: 'mtr_1', property: 'x' } },
    });
    expect(ops[1]).toEqual({
      op: 'link.add',
      args: { target: { kind: 'clip', clipId: 'clp_a', property: 'y' }, source: { kind: 'track', trackId: 'mtr_1', property: 'y' } },
    });
    expect(ops[2]).toEqual({ op: 'motionTrack.apply', args: { trackId: 'mtr_1', clipId: 'clp_a', property: 'position' } });
    expect(ops[3]).toEqual({ op: 'motionTrack.remove', args: { trackId: 'mtr_1' } });
    cleanup();
  });

  it('offers a motion track source in the link form', () => {
    const { calls } = renderInspector(trackingProject());
    const links = screen.getByTestId('inspector-links');
    fireEvent.change(within(links).getByLabelText('Source'), { target: { value: 'track' } });
    expect(within(links).getByLabelText('Track')).toHaveValue('mtr_1');
    expect(within(links).getByLabelText('Track property')).toHaveValue('x');
    fireEvent.change(within(links).getByLabelText('Track property'), { target: { value: 'rotation' } });
    fireEvent.click(within(links).getByTestId('link-add'));
    const body = calls.find((call) => call.path.endsWith('/ops'))!.body as { ops: { op: string; args: Record<string, unknown> }[] };
    expect(body.ops[0]!.op).toBe('link.add');
    expect(body.ops[0]!.args.source).toEqual({ kind: 'track', trackId: 'mtr_1', property: 'rotation', delay: 0 });
    cleanup();
  });

  it('shows a hint when no motion tracks exist yet', () => {
    renderInspector(makeProject());
    const section = screen.getByTestId('inspector-tracking');
    expect(within(section).getByText('No motion tracks yet.')).toBeInTheDocument();
    cleanup();
  });
});
