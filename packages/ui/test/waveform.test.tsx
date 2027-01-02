// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WaveformLayerSchema, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel, stageVisuals } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

const layer = WaveformLayerSchema.parse({ sourceClipId: 'clp_audio', style: 'bars', bars: 16, height: 0.3, color: '#ff0000' });

function waveformProject(clipPatch: Record<string, unknown> = {}): Project {
  const audioAsset = { id: 'ast_a', kind: 'audio' as const, path: 'assets/a.wav', duration: 4, width: null, height: null, hasAudio: true };
  const base = makeProject({
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      audioAsset,
    ],
    audio: [{ assetId: 'ast_a', bpm: null, beatInterval: null, beats: [], onsets: [], energy: { start: 0, hop: 1, values: [0, 1] } }],
    tracks: [
      makeTrack({
        id: 'trk_v',
        clips: [makeClip({ id: 'clp_w', assetId: null, duration: 2, waveform: { ...layer, ...clipPatch } })],
      }),
      makeTrack({
        id: 'trk_a',
        kind: 'audio',
        clips: [
          makeClip({ id: 'clp_audio', assetId: 'ast_a', duration: 2 }),
          makeClip({ id: 'clp_audio2', assetId: 'ast_a', start: 2, duration: 2 }),
        ],
      }),
    ],
  });
  return base;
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

function renderInspector(project: Project, ops: Op[] = [], clipId = 'clp_w', trackId = 'trk_v') {
  const store = createEditorStore(fakeClient(project, ops));
  store.setState({ status: 'ready', project, selection: { trackId, clipId }, playhead: 0.5 });
  render(<Inspector store={store} />);
  return ops;
}

function commit(label: string, value: string, scope?: HTMLElement): void {
  const input = scope === undefined ? screen.getByLabelText(label) : within(scope).getByLabelText(label);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('waveform stage model (BP8)', () => {
  it('lists a waveform clip as a waveform visual with no asset and keeps its film start', () => {
    const project = waveformProject();
    expect(stageVisuals(project)).toEqual([{ clipId: 'clp_w', assetId: '', kind: 'waveform', aboveText: false }]);
    const model = stageModel(project, 0.5, { width: 320, height: 180 });
    const visual = model.layers.find((entry) => entry.clipId === 'clp_w')!;
    expect(visual.kind).toBe('waveform');
    expect(visual.waveform).toEqual(layer);
    expect(visual.src).toBe('');
    expect(visual.assetId).toBe('');
    expect(visual.local).toBe(0.5);
    expect(visual.start).toBe(0);
  });

  it('keeps media clips free of a waveform layer', () => {
    const project = makeProject();
    const model = stageModel(project, 0.5, { width: 320, height: 180 });
    const visual = model.layers.find((entry) => entry.clipId === 'clp_a')!;
    expect(visual.kind).toBe('video');
    expect(visual.waveform).toBeNull();
    expect(visual.start).toBe(0);
  });
});

describe('waveform stage rendering (BP8)', () => {
  it('mounts a waveform canvas for a waveform clip', () => {
    render(<Stage store={storeWith(waveformProject())} />);
    expect(screen.getByTestId('stage-waveform')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-particles')).not.toBeInTheDocument();
    cleanup();
  });
});

describe('waveform inspector (BP8)', () => {
  it('shows the waveform values and edits them through clip.setWaveform', () => {
    const ops: Op[] = [];
    renderInspector(waveformProject(), ops);
    const section = screen.getByRole('region', { name: 'Waveform' });
    expect((within(section).getByLabelText('Audio source') as HTMLSelectElement).value).toBe('clp_audio');
    expect((within(section).getByLabelText('Style') as HTMLSelectElement).value).toBe('bars');
    expect((within(section).getByLabelText('Blend') as HTMLSelectElement).value).toBe('normal');
    expect((within(section).getByLabelText('Bars') as HTMLInputElement).value).toBe('16');
    expect((within(section).getByLabelText('Height') as HTMLInputElement).value).toBe('0.3');
    expect((within(section).getByLabelText('Colour') as HTMLInputElement).value).toBe('#ff0000');
    commit('Bars', '32', section);
    commit('Gap', '0.25', section);
    commit('Height', '0.4', section);
    commit('Min height', '0.08', section);
    commit('Slant °', '25', section);
    commit('Variation', '0.5', section);
    commit('Pulse Hz', '2', section);
    commit('Seed', '5', section);
    commit('Center gap', '0.2', section);
    commit('Opacity', '0.8', section);
    commit('Glow', '0.2', section);
    commit('Colour', '#00ff00', section);
    commit('Colour 2', '#0000ff', section);
    expect(ops).toEqual([
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, bars: 32 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, gap: 0.25 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, height: 0.4 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, minHeight: 0.08 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, slant: 25 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, variation: 0.5 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, pulse: 2 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, seed: 5 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, centerGap: 0.2 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, opacity: 0.8 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, glow: 0.2 } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, color: '#00ff00' } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, color2: '#0000ff' } } },
    ]);
    cleanup();
  });

  it('changes the source, style and blend', () => {
    const ops: Op[] = [];
    renderInspector(waveformProject(), ops);
    const section = screen.getByRole('region', { name: 'Waveform' });
    fireEvent.change(within(section).getByLabelText('Audio source'), { target: { value: 'clp_audio2' } });
    fireEvent.change(within(section).getByLabelText('Style'), { target: { value: 'dots' } });
    fireEvent.change(within(section).getByLabelText('Blend'), { target: { value: 'screen' } });
    expect(ops).toEqual([
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, sourceClipId: 'clp_audio2' } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, style: 'dots' } } },
      { op: 'clip.setWaveform', args: { clipId: 'clp_w', waveform: { ...layer, blend: 'screen' } } },
    ]);
    cleanup();
  });

  it('hides the waveform section for media clips', () => {
    renderInspector(makeProject(), [], 'clp_a', 'trk_v');
    expect(screen.queryByRole('region', { name: 'Waveform' })).not.toBeInTheDocument();
    cleanup();
  });
});
