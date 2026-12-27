// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Link, Project } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function generatorProject(options: { links?: Link[]; data?: Project['data'] } = {}): Project {
  return makeProject({
    data: options.data ?? [],
    links: options.links ?? [],
    tracks: [
      makeTrack({
        id: 'trk_v',
        clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, x: 0.5, y: 0.5, scale: 0.25 })],
      }),
    ],
  });
}

function storeWith(project: Project, ops: Op[] = [], selection: { trackId: string; clipId: string } | null = null) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: Op[] }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 1, selection });
  return store;
}

describe('procedural generator stage model', () => {
  it('drives clip scale from a counter and opacity from a data series', () => {
    const project = generatorProject({
      data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }],
      links: [
        {
          id: 'lnk_c',
          target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
          source: { kind: 'counter', from: 0, to: 100, start: 0, end: 4, step: 10, ease: 'linear' },
          map: { scale: 0.01, offset: 0.5, clamp: true },
          enabled: true,
        },
        {
          id: 'lnk_d',
          target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
          source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    /* At t=1.25: counter ramp 31.25 -> 30 -> scale 0.8 -> 320 * 0.8 = 256 px; data index 2 -> 0.5. */
    const model = stageModel(project, 1.25, { width: 320, height: 180 });
    const layer = model.layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(layer.width).toBeCloseTo(256, 6);
    expect(layer.height).toBeCloseTo(144, 6);
    expect(layer.opacity).toBeCloseTo(0.5, 6);
  });

  it('wraps a looping data series and holds the last value when loop is off', () => {
    const looping = generatorProject({
      data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }],
      links: [
        {
          id: 'lnk_d',
          target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
          source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    expect(stageModel(looping, 2.25, { width: 320, height: 180 }).layers[0]!.opacity).toBeCloseTo(0.2, 6);
    const holding = generatorProject({
      data: [{ key: 'levels', values: [0.2, 0.8] }],
      links: [
        {
          id: 'lnk_d',
          target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
          source: { kind: 'data', key: 'levels', hold: 0.5, loop: false },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    expect(stageModel(holding, 3.5, { width: 320, height: 180 }).layers[0]!.opacity).toBeCloseTo(0.8, 6);
  });
});

describe('procedural generator inspector', () => {
  it('adds a counter link from the inspector form and describes it in the list', () => {
    const ops: Op[] = [];
    const project = generatorProject({
      links: [
        {
          id: 'lnk_c',
          target: { kind: 'clip', clipId: 'clp_a', property: 'x' },
          source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'linear' },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_a' });
    render(<Inspector store={store} />);
    expect(screen.getByText('clp_a.x ← counter 0→100 0→2s step 10')).toBeTruthy();
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'counter' } });
    fireEvent.change(form.getByLabelText('From'), { target: { value: '0' } });
    fireEvent.change(form.getByLabelText('To'), { target: { value: '100' } });
    fireEvent.change(form.getByLabelText('Start'), { target: { value: '0' } });
    fireEvent.change(form.getByLabelText('End'), { target: { value: '2' } });
    fireEvent.change(form.getByLabelText('Step'), { target: { value: '10' } });
    fireEvent.change(form.getByLabelText('Ease'), { target: { value: 'ease-out' } });
    fireEvent.click(screen.getByTestId('link-add'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('link.add');
    expect(added.args.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'y' });
    expect(added.args.source).toEqual({ kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'ease-out' });
    expect(added.args.map).toEqual({ scale: 1, offset: 0, clamp: true });
    cleanup();
  });

  it('adds a data link from the inspector form with a chosen series, hold and loop', () => {
    const ops: Op[] = [];
    const project = generatorProject({
      data: [
        { key: 'alpha', values: [1, 2] },
        { key: 'levels', values: [0.2, 0.8, 0.5, 1] },
      ],
      links: [
        {
          id: 'lnk_d',
          target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
          source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_a' });
    render(<Inspector store={store} />);
    expect(screen.getByText('clp_a.opacity ← data levels hold 0.5s loop')).toBeTruthy();
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'data' } });
    const series = form.getByLabelText('Data series') as HTMLSelectElement;
    expect(Array.from(series.options).map((option) => option.value)).toEqual(['alpha', 'levels']);
    fireEvent.change(series, { target: { value: 'alpha' } });
    fireEvent.change(form.getByLabelText('Hold (s)'), { target: { value: '0.25' } });
    fireEvent.click(form.getByLabelText('Loop'));
    fireEvent.click(screen.getByTestId('link-add'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('link.add');
    expect(added.args.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'x' });
    expect(added.args.source).toEqual({ kind: 'data', key: 'alpha', hold: 0.25, loop: false });
    cleanup();
  });

  it('shows a hint and disables Add when the project has no data series', () => {
    const ops: Op[] = [];
    const project = generatorProject();
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_a' });
    render(<Inspector store={store} />);
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'data' } });
    expect(screen.getByText('No data series yet.')).toBeTruthy();
    expect((screen.getByTestId('link-add') as HTMLButtonElement).disabled).toBe(true);
    cleanup();
  });
});
