// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Link, Project } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import { timelineLayout } from '../src/timeline/model.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

const analysis = {
  assetId: 'ast_m',
  bpm: 120,
  beatInterval: 0.5,
  beats: [0.5, 1.0],
  onsets: [0.25],
  energy: { start: 0, hop: 0.5, values: [0, 0.5, 1, 0.5] },
};

function audioProject(options: { links?: Link[]; audio?: Project['audio'] } = {}): Project {
  return makeProject({
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/car.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
      { id: 'ast_m', kind: 'audio', path: 'assets/music.wav', duration: 8, width: null, height: null, hasAudio: true },
    ],
    tracks: [
      makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, scale: 0.25 })] }),
      makeTrack({ id: 'trk_a', kind: 'audio', clips: [makeClip({ id: 'clp_m', assetId: 'ast_m', start: 0, duration: 8 })] }),
    ],
    audio: options.audio ?? [],
    links: options.links ?? [],
  });
}

const audioLink = (id: string, property: 'scale' | 'opacity', source: Link['source'], offset = 0): Link => ({
  id,
  target: { kind: 'clip', clipId: 'clp_a', property },
  source,
  map: { scale: 1, offset, clamp: true },
  enabled: true,
});

describe('audio-driven links in the stage model', () => {
  it('pulses scale on beats and follows the energy envelope', () => {
    const project = audioProject({
      audio: [analysis],
      links: [
        audioLink('lnk_beat', 'scale', { kind: 'audio', clipId: 'clp_m', feature: 'beat', attack: 0, decay: 0.2, delay: 0 }, 0.25),
        audioLink('lnk_energy', 'opacity', { kind: 'audio', clipId: 'clp_m', feature: 'energy', attack: 0, decay: 0.2, delay: 0 }),
      ],
    });
    const layerAt = (at: number) => stageModel(project, at, { width: 320, height: 180 }).layers.find((layer) => layer.clipId === 'clp_a')!;
    /* Beat at 0.5 s: impulse 1 -> scale 1.25 -> 400 px wide; 0.2 s later the pulse has decayed to 0.25 -> 80 px. */
    expect(layerAt(0.5).width).toBeCloseTo(400, 4);
    expect(layerAt(0.7).width).toBeCloseTo(80, 4);
    /* Energy [0, 0.5, 1, 0.5] at hop 0.5: 0.25 s -> 0.25, 1.0 s -> 1, 1.5 s -> 0.5. */
    expect(layerAt(0.25).opacity).toBeCloseTo(0.25, 4);
    expect(layerAt(1.0).opacity).toBeCloseTo(1, 4);
    expect(layerAt(1.5).opacity).toBeCloseTo(0.5, 4);
  });

  it('marks the audio source clip as a link source in the timeline', () => {
    const project = audioProject({
      audio: [analysis],
      links: [audioLink('lnk_beat', 'scale', { kind: 'audio', clipId: 'clp_m', feature: 'beat', attack: 0, decay: 0.2, delay: 0 })],
    });
    const layout = timelineLayout(project, {
      width: 800,
      headerWidth: 100,
      pixelsPerSecond: 100,
      scrollLeft: 0,
      rowHeight: 56,
      selection: null,
      compId: null,
      thumb: null,
      peaks: null,
    });
    const boxes = layout.rows.flatMap((row) => row.clips);
    expect(boxes.find((box) => box.clipId === 'clp_m')!.linkSource).toBe(true);
    expect(boxes.find((box) => box.clipId === 'clp_a')!.link).toBe(true);
  });
});

describe('audio-driven links in the inspector', () => {
  it('analyzes a missing asset and adds an audio link from the form', async () => {
    const ops: Op[] = [];
    const posts: Array<{ path: string; body: unknown }> = [];
    let project = audioProject();
    const client = {
      get: async () => ({ project, history: [] }),
      post: async (path: string, body?: unknown) => {
        if (path.endsWith('/audio/analyze')) {
          posts.push({ path, body });
          project = { ...project, audio: [{ ...analysis, energy: { start: 0, hop: 0.05, values: [0, 1] } }] };
          return { project, history: [] };
        }
        ops.push(...((body as { ops: Op[] }).ops));
        return { project, history: [] };
      },
      del: async () => undefined,
      sse: () => () => {},
    } as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, playhead: 1, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    render(<Inspector store={store} dir="trip" />);
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'audio' } });
    expect((form.getByLabelText('Audio clip') as HTMLSelectElement).value).toBe('clp_m');
    expect(form.getByText('No audio analysis yet.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('link-analyze'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: 'api/projects/trip/audio/analyze', body: { assetId: 'ast_m' } });
    await waitFor(() => expect(screen.queryByTestId('link-analyze')).toBeNull());

    fireEvent.change(form.getByLabelText('Property'), { target: { value: 'scale' } });
    fireEvent.change(form.getByLabelText('Feature'), { target: { value: 'onset' } });
    fireEvent.change(form.getByLabelText('Attack (s)'), { target: { value: '0.05' } });
    fireEvent.change(form.getByLabelText('Decay (s)'), { target: { value: '0.3' } });
    fireEvent.change(form.getByLabelText('Delay (s)'), { target: { value: '0.25' } });
    fireEvent.change(form.getByLabelText('Map +'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByTestId('link-add'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('link.add');
    expect(added.args.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'scale' });
    expect(added.args.source).toEqual({ kind: 'audio', clipId: 'clp_m', feature: 'onset', attack: 0.05, decay: 0.3, delay: 0.25 });
    expect(added.args.map).toEqual({ scale: 1, offset: 0.5, clamp: true });
    cleanup();
  });

  it('hides the analyze button when the asset already has an analysis and offers energy without decay', () => {
    const project = audioProject({ audio: [analysis] });
    const client = {
      get: async () => ({ project, history: [] }),
      post: async () => ({ project, history: [] }),
      del: async () => undefined,
      sse: () => () => {},
    } as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, playhead: 1, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    render(<Inspector store={store} dir="trip" />);
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'audio' } });
    expect(screen.queryByTestId('link-analyze')).toBeNull();
    expect(form.queryByLabelText('Decay (s)')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Feature'), { target: { value: 'energy' } });
    expect(form.queryByLabelText('Decay (s)')).toBeNull();
    expect(form.queryByLabelText('Attack (s)')).toBeNull();
    expect(form.queryByLabelText('Delay (s)')).toBeTruthy();
    cleanup();
  });
});
