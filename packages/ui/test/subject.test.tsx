// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project, Subject } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { needsCanvas, stageModel } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Call = { path: string; body: unknown };

const sampleSubject: Subject = {
  seed: { x: 0.5, y: 0.5 },
  tolerance: 0.15,
  feather: 0.02,
  edgeSnap: 0.5,
  mode: 'show',
  points: 4,
  sampleCount: 2,
  coverage: 0.16,
  maskId: 'subject',
  path: [
    { at: 0, points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 }] },
    { at: 1, points: [{ x: 0.35, y: 0.3 }, { x: 0.75, y: 0.3 }, { x: 0.75, y: 0.7 }, { x: 0.35, y: 0.7 }] },
  ],
};

function isolatedProject(overrides: Partial<Project> = {}): Project {
  return makeProject({
    tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', subject: sampleSubject })] })],
    ...overrides,
  });
}

function fakeClient(project: Project, calls: Call[] = []) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path.endsWith('/subject')) {
        return { project, history: [], subject: sampleSubject };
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

describe('subject inspector (A38)', () => {
  it('shows the Subject section with settings, button and status', () => {
    renderInspector(isolatedProject());
    const section = screen.getByTestId('inspector-subject');
    expect(within(section).getByLabelText('Seed X')).toHaveValue(0.5);
    expect(within(section).getByLabelText('Seed Y')).toHaveValue(0.5);
    expect(within(section).getByLabelText('Tolerance')).toHaveValue(0.15);
    expect(within(section).getByLabelText('Feather')).toHaveValue(0.02);
    expect(within(section).getByLabelText('Edge snap')).toHaveValue(0.5);
    expect(within(section).getByLabelText('Outline points')).toHaveValue(4);
    expect(within(section).getByLabelText('Mode')).toHaveValue('show');
    expect(within(section).getByTestId('subject-isolate')).toBeInTheDocument();
    expect(within(section).getByTestId('subject-remove')).toBeInTheDocument();
    expect(within(section).getByTestId('subject-status').textContent).toBe('Keep subject · 2 samples · 16% area · 4 points');
    cleanup();
  });

  it('shows "Not isolated" for a plain clip and hides for non-media clips', () => {
    const plain = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })] })] });
    renderInspector(plain);
    expect(screen.getByTestId('subject-status').textContent).toBe('Not isolated');
    expect(screen.queryByTestId('subject-remove')).not.toBeInTheDocument();
    cleanup();
    const text = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, text: { value: 'Hi', runs: [], align: 'center', fontSize: 48, color: '#FFFFFF' } })] })] });
    renderInspector(text);
    expect(screen.queryByTestId('inspector-subject')).not.toBeInTheDocument();
    cleanup();
    const particles = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, particles: { preset: 'dust', seed: 1 } })] })] });
    renderInspector(particles);
    expect(screen.queryByTestId('inspector-subject')).not.toBeInTheDocument();
    cleanup();
    const adjustment = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, adjustment: true })] })] });
    renderInspector(adjustment);
    expect(screen.queryByTestId('inspector-subject')).not.toBeInTheDocument();
    cleanup();
  });

  it('posts the settings to the subject route and reloads', async () => {
    const plain = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })] })] });
    const { store, calls } = renderInspector(plain);
    const section = screen.getByTestId('inspector-subject');
    const seedX = within(section).getByLabelText('Seed X');
    fireEvent.focus(seedX);
    fireEvent.change(seedX, { target: { value: '0.5' } });
    fireEvent.blur(seedX);
    const seedY = within(section).getByLabelText('Seed Y');
    fireEvent.focus(seedY);
    fireEvent.change(seedY, { target: { value: '0.4' } });
    fireEvent.blur(seedY);
    const tolerance = within(section).getByLabelText('Tolerance');
    fireEvent.focus(tolerance);
    fireEvent.change(tolerance, { target: { value: '0.25' } });
    fireEvent.blur(tolerance);
    const feather = within(section).getByLabelText('Feather');
    fireEvent.focus(feather);
    fireEvent.change(feather, { target: { value: '0.05' } });
    fireEvent.blur(feather);
    const edgeSnap = within(section).getByLabelText('Edge snap');
    fireEvent.focus(edgeSnap);
    fireEvent.change(edgeSnap, { target: { value: '0.7' } });
    fireEvent.blur(edgeSnap);
    const points = within(section).getByLabelText('Outline points');
    fireEvent.focus(points);
    fireEvent.change(points, { target: { value: '16' } });
    fireEvent.blur(points);
    fireEvent.change(within(section).getByLabelText('Mode'), { target: { value: 'hide' } });
    fireEvent.click(within(section).getByTestId('subject-isolate'));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/subject'))).toBe(true));
    const call = calls.find((entry) => entry.path.endsWith('/subject'))!;
    expect(call.path).toBe('api/projects/demo/subject');
    expect(call.body).toEqual({
      clipId: 'clp_a',
      seed: { x: 0.5, y: 0.4 },
      tolerance: 0.25,
      feather: 0.05,
      edgeSnap: 0.7,
      mode: 'hide',
      points: 16,
    });
    await waitFor(() => expect(store.getState().notice?.message).toBe('Isolated 2 samples.'));
    cleanup();
  });

  it('removes the isolation through subject.remove', () => {
    const { calls } = renderInspector(isolatedProject());
    fireEvent.click(screen.getByTestId('subject-remove'));
    const ops = calls.map((call) => (call.body as { ops: { op: string; args: Record<string, unknown> }[] }).ops[0]!);
    expect(ops[0]).toEqual({ op: 'subject.remove', args: { clipId: 'clp_a' } });
    cleanup();
  });

  it('draws the solved outline as a polygon roto mask on the stage layer', () => {
    const project = isolatedProject();
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(layer.subjectMask).not.toBeNull();
    expect(layer.subjectMask?.id).toBe('subject');
    expect(layer.subjectMask?.shape).toBe('polygon');
    expect(layer.subjectMask?.keyframes).toHaveLength(2);
    expect(layer.mask).toEqual([]);
    expect(needsCanvas(makeClip({ subject: sampleSubject }))).toBe(true);
    expect(needsCanvas(makeClip({ subject: null }))).toBe(false);
    cleanup();
  });
});
