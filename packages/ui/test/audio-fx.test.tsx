// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AUDIO_EQ_NONE, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function fakeClient(initial: Project) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project: initial, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project: initial, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops };
}

function renderInspector(project: Project, selection = { trackId: 'trk_v', clipId: 'clp_a' }) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, selection, playhead: 0 });
  render(<Inspector store={store} />);
  return fake;
}

const MUSIC = { id: 'ast_m', kind: 'audio' as const, path: 'assets/ast_m.wav', duration: 10, width: null, height: null };

function soundProject(duck: Project['tracks'][number]['clips'][number]['duck'] = null): Project {
  return makeProject({
    assets: [
      MUSIC,
      { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
    ],
    tracks: [
      makeTrack({
        id: 'trk_voice',
        kind: 'audio',
        name: 'Voice',
        clips: [makeClip({ id: 'clp_v', assetId: 'ast_v', duck: null })],
      }),
      makeTrack({
        id: 'trk_music',
        kind: 'audio',
        name: 'Music',
        clips: [makeClip({ id: 'clp_m', assetId: 'ast_m', duck })],
      }),
    ],
  });
}

describe('audio inspector section', () => {
  it('shows the audio panel for a picture clip with sound', () => {
    renderInspector(makeProject());
    expect(screen.getByRole('region', { name: 'Audio' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Audio' })).getByLabelText('Pitch (semitones)')).toBeInTheDocument();
  });

  it('hides the audio panel for a silent picture clip', () => {
    const silent = makeProject({
      assets: [{ id: 'ast_v', kind: 'image' as const, path: 'assets/ast_v.png', duration: 10, width: 320, height: 180 }],
      tracks: [makeTrack({ clips: [makeClip({ assetId: 'ast_v' })] })],
    });
    renderInspector(silent);
    expect(screen.queryByRole('region', { name: 'Audio' })).not.toBeInTheDocument();
  });

  it('edits pitch, EQ bands and frequencies and allows gain above unity', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(soundProject(), { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));

    const pitch = panel.getByLabelText('Pitch (semitones)');
    await user.clear(pitch);
    await user.type(pitch, '5{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_m', pitch: 5 } });

    const low = panel.getByLabelText('EQ low (dB)');
    await user.clear(low);
    await user.type(low, '6{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', eq: { low: 6, mid: 0, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 } },
    });

    const midHz = panel.getByLabelText('Mid Hz');
    await user.clear(midHz);
    await user.type(midHz, '2500{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', eq: { low: 0, mid: 0, high: 0, lowHz: 120, midHz: 2500, highHz: 6000 } },
    });

    const volume = screen.getByLabelText('Volume');
    await user.clear(volume);
    await user.type(volume, '2.5{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_m', volume: 2.5 } });
  });

  it('offers other sound tracks as ducking triggers and edits the duck controls', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(soundProject(), { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));

    const select = panel.getByLabelText('Duck under');
    expect(within(select).queryByRole('option', { name: 'Music' })).not.toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Voice' })).toBeInTheDocument();
    await user.selectOptions(select, 'trk_voice');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', duck: { by: 'trk_voice', amount: 12, attack: 15, release: 250, threshold: -30 } },
    });
  });

  it('names unnamed trigger tracks like the timeline does instead of showing empty rows', () => {
    const project = soundProject();
    const unnamed = {
      ...project,
      tracks: project.tracks.map((track) => ({ ...track, name: '' })),
    };
    renderInspector(unnamed, { trackId: 'trk_music', clipId: 'clp_m' });
    const select = screen.getByLabelText('Duck under');
    expect(within(select).getByRole('option', { name: 'Audio 1' })).toHaveAttribute('value', 'trk_voice');
    expect(within(select).queryByRole('option', { name: '' })).not.toBeInTheDocument();
  });

  it('shows the duck fields once set, edits them, and turns ducking off', async () => {
    const user = userEvent.setup();
    const project = soundProject({ by: 'trk_voice', amount: 12, attack: 15, release: 250, threshold: -30 });
    const fake = renderInspector(project, { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));

    const amount = panel.getByLabelText('Duck amount (dB)');
    await user.clear(amount);
    await user.type(amount, '6{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', duck: { by: 'trk_voice', amount: 6, attack: 15, release: 250, threshold: -30 } },
    });

    await user.selectOptions(panel.getByLabelText('Duck under'), '');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_m', duck: null } });
  });

  it('resets pitch, EQ, ducking and the sound effects from the audio panel', async () => {
    const user = userEvent.setup();
    const project = soundProject({ by: 'trk_voice', amount: 12, attack: 15, release: 250, threshold: -30 });
    const fake = renderInspector(project, { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));
    await user.click(panel.getByRole('button', { name: 'Reset' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', pitch: 0, eq: AUDIO_EQ_NONE, duck: null, reverb: null, compressor: null, multiband: null },
    });
  });

  it('turns reverb, compressor and multiband EQ on with defaults and off again', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(soundProject(), { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));

    await user.click(panel.getByLabelText('Reverb'));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', reverb: { send: 0.35, decay: 1.8, predelay: 20 } },
    });
    await user.click(panel.getByLabelText('Compressor'));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 } },
    });
    await user.click(panel.getByLabelText('Multiband EQ'));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_m',
        multiband: {
          lowHz: 200,
          highHz: 4000,
          low: { threshold: -18, ratio: 3, makeup: 0 },
          mid: { threshold: -18, ratio: 3, makeup: 0 },
          high: { threshold: -18, ratio: 3, makeup: 0 },
        },
      },
    });
  });

  it('edits reverb, compressor and multiband fields once they are set', async () => {
    const user = userEvent.setup();
    const base = soundProject();
    const withFx = {
      ...base,
      tracks: base.tracks.map((track) =>
        track.id === 'trk_music'
          ? {
              ...track,
              clips: track.clips.map((clip) => ({
                ...clip,
                reverb: { send: 0.35, decay: 1.8, predelay: 20 },
                compressor: { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 },
                multiband: {
                  lowHz: 200,
                  highHz: 4000,
                  low: { threshold: -18, ratio: 3, makeup: 0 },
                  mid: { threshold: -18, ratio: 3, makeup: 0 },
                  high: { threshold: -18, ratio: 3, makeup: 0 },
                },
              })),
            }
          : track,
      ),
    };
    const fake = renderInspector(withFx, { trackId: 'trk_music', clipId: 'clp_m' });
    const panel = within(screen.getByRole('region', { name: 'Audio' }));

    const send = panel.getByLabelText('Reverb send');
    await user.clear(send);
    await user.type(send, '0.6{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', reverb: { send: 0.6, decay: 1.8, predelay: 20 } },
    });

    const ratio = panel.getByLabelText('Compressor ratio');
    await user.clear(ratio);
    await user.type(ratio, '8{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_m', compressor: { threshold: -18, ratio: 8, attack: 20, release: 250, makeup: 0 } },
    });

    const lowRatio = panel.getByLabelText('Low band ratio');
    await user.clear(lowRatio);
    await user.type(lowRatio, '6{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_m',
        multiband: {
          lowHz: 200,
          highHz: 4000,
          low: { threshold: -18, ratio: 6, makeup: 0 },
          mid: { threshold: -18, ratio: 3, makeup: 0 },
          high: { threshold: -18, ratio: 3, makeup: 0 },
        },
      },
    });

    await user.click(panel.getByLabelText('Reverb'));
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_m', reverb: null } });
  });

  it('blocks audio edits while the track is locked', () => {
    const project = makeProject({
      tracks: [makeTrack({ locked: true, clips: [makeClip({ id: 'clp_a' })] })],
    });
    renderInspector(project);
    const panel = within(screen.getByRole('region', { name: 'Audio' }));
    expect(panel.getByLabelText('Pitch (semitones)')).toBeDisabled();
    expect(panel.getByLabelText('Duck under')).toBeDisabled();
    expect(panel.getByRole('button', { name: 'Reset' })).toBeDisabled();
  });
});
