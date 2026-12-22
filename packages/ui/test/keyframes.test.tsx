// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Inspector } from '../src/inspector/Inspector.js';
import { Timeline } from '../src/timeline/Timeline.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import {
  audioRateAt,
  audioTimeAt,
  audioVolumeAt,
  playbackRateAt,
  sourceSpan,
  sourceTimeAt,
  speedAt,
  stageAudio,
  stageModel,
} from '../src/preview/model.js';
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

function renderInspector(project: Project, selection = { trackId: 'trk_v', clipId: 'clp_a' }, playhead = 0) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, selection, playhead });
  render(<Inspector store={store} />);
  return fake;
}

describe('keyframed preview model', () => {
  const keys = {
    scale: [
      { at: 0, value: 0.5, ease: 'linear' as const },
      { at: 2, value: 1.5, ease: 'linear' as const },
    ],
    x: [
      { at: 0, value: 0.25, ease: 'linear' as const },
      { at: 2, value: 0.75, ease: 'linear' as const },
    ],
    rotation: [
      { at: 0, value: 0, ease: 'linear' as const },
      { at: 2, value: 90, ease: 'linear' as const },
    ],
    opacity: [
      { at: 0, value: 1, ease: 'linear' as const },
      { at: 2, value: 0.2, ease: 'linear' as const },
    ],
  };

  it('evaluates scale, position, rotation and opacity on the clip clock', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 2, keyframes: keys })] })],
    });
    const canvas = { width: 640, height: 360 };
    const start = stageModel(project, 1, canvas).layers[0]!;
    expect(start.width).toBeCloseTo(320);
    expect(start.height).toBeCloseTo(180);
    expect(start.left).toBeCloseTo(640 * 0.25 - 160);
    expect(start.rotation).toBeCloseTo(0);
    expect(start.opacity).toBeCloseTo(1);

    const mid = stageModel(project, 2, canvas).layers[0]!;
    expect(mid.width).toBeCloseTo(640);
    expect(mid.left).toBeCloseTo(640 * 0.5 - 320);
    expect(mid.rotation).toBeCloseTo(45);
    expect(mid.opacity).toBeCloseTo(0.6);
  });

  it('clamps to the first and last key outside the keyed range', () => {
    const keysAfter = [{ at: 1, value: 2, ease: 'linear' as const }];
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 0, duration: 3, keyframes: { scale: keysAfter } })] })],
    });
    const canvas = { width: 640, height: 360 };
    /* Before the first key the first value already applies; after the last it holds. */
    expect(stageModel(project, 0.2, canvas).layers[0]!.width).toBeCloseTo(1280);
    expect(stageModel(project, 2.5, canvas).layers[0]!.width).toBeCloseTo(1280);
  });

  it('maps timeline time through a speed ramp and reports the instantaneous rate', () => {
    /* Speed ramps linearly from 1 to 3 over the first 2 s, then holds 3. */
    const clip = makeClip({
      start: 1,
      duration: 4,
      in: 0.5,
      speed: 1,
      keyframes: {
        speed: [
          { at: 0, value: 1, ease: 'linear' as const },
          { at: 2, value: 3, ease: 'linear' as const },
        ],
      },
    });
    expect(sourceSpan(clip)).toBeCloseTo(10);
    /* Halfway up the ramp: ∫0..1 (1 + t) dt = 1.5 source seconds. */
    expect(sourceTimeAt(clip, 2)).toBeCloseTo(2);
    /* Film 5 s is 4 s into the clip: the 2 s ramp (4 source seconds) plus 2 s held at 3x. */
    expect(sourceTimeAt(clip, 5)).toBeCloseTo(0.5 + 4 + 6);
    expect(speedAt(clip, 2)).toBeCloseTo(2);
    expect(speedAt(clip, 5)).toBeCloseTo(3);
    expect(playbackRateAt(0.001)).toBe(0.0625);
    expect(playbackRateAt(64)).toBe(16);
  });

  it('carries a speed ramp onto the sound clip and uses the same curve for its rate', () => {
    const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
    const project = makeProject({
      assets: [sound],
      tracks: [
        makeTrack({
          id: 'trk_a',
          kind: 'audio',
          clips: [
            makeClip({
              id: 'clp_s',
              assetId: 'ast_a',
              start: 0,
              duration: 2,
              in: 1,
              keyframes: {
                speed: [
                  { at: 0, value: 2, ease: 'linear' as const },
                  { at: 2, value: 0.5, ease: 'linear' as const },
                ],
              },
            }),
          ],
        }),
      ],
    });
    const [entry] = stageAudio(project);
    expect(entry?.speedKeys).toHaveLength(2);
    expect(audioTimeAt(entry!, 0)).toBeCloseTo(1);
    /* ∫0..1 (2 - 0.75t) dt = 1.625 source seconds. */
    expect(audioTimeAt(entry!, 1)).toBeCloseTo(1 + 1.625);
    expect(audioTimeAt(entry!, 2)).toBeCloseTo(1 + 2.5);
    expect(audioRateAt(entry!, 1)).toBeCloseTo(1.25);
  });

  it('rides the volume along volume keyframes on a sound and on a picture clip', () => {
    const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
    const project = makeProject({
      assets: [sound],
      tracks: [
        makeTrack({
          id: 'trk_a',
          kind: 'audio',
          clips: [
            makeClip({
              id: 'clp_s',
              assetId: 'ast_a',
              start: 1,
              duration: 2,
              volume: 0.5,
              keyframes: {
                volume: [
                  { at: 0, value: 0.25, ease: 'linear' as const },
                  { at: 2, value: 1, ease: 'linear' as const },
                ],
              },
            }),
          ],
        }),
      ],
    });
    const [entry] = stageAudio(project);
    expect(entry?.volumeKeys).toHaveLength(2);
    expect(entry?.volume).toBe(0.5);
    expect(audioVolumeAt(entry!, 0.5)).toBeCloseTo(0.25);
    expect(audioVolumeAt(entry!, 1.5)).toBeCloseTo(0.4375);
    expect(audioVolumeAt(entry!, 2)).toBeCloseTo(0.625);
    expect(audioVolumeAt(entry!, 3)).toBeCloseTo(1);

    const picture = makeClip({
      id: 'clp_v',
      start: 0,
      duration: 2,
      volume: 0.5,
      keyframes: {
        volume: [
          { at: 0, value: 0.5, ease: 'linear' as const },
          { at: 2, value: 2, ease: 'linear' as const },
        ],
      },
    });
    const visualProject = makeProject({ tracks: [makeTrack({ clips: [picture] })] });
    const [layer] = stageModel(visualProject, 1, { width: 320, height: 180 }).layers;
    expect(layer?.volume).toBeCloseTo(1.25);
  });

  it('leaves a clip without a speed track untouched', () => {
    const clip = makeClip({ start: 1, duration: 2, in: 0.5 });
    expect(sourceTimeAt(clip, 2)).toBeCloseTo(1.5);
    expect(sourceTimeAt(clip, 8)).toBeCloseTo(2.5);
    expect(speedAt(clip, 2)).toBe(1);
    const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
    const project = makeProject({
      assets: [sound],
      tracks: [makeTrack({ id: 'trk_a', kind: 'audio', clips: [makeClip({ id: 'clp_s', assetId: 'ast_a', start: 0, duration: 2 })] })],
    });
    expect(stageAudio(project)).toEqual([
      { clipId: 'clp_s', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1 },
    ]);
  });
});

describe('keyframe inspector', () => {
  it('adds a key at the playhead with the current value', async () => {
    const user = userEvent.setup();
    /* Clip starts at 1 s; playhead at 2.5 s is 1.5 s into the clip. */
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 4 })] })],
    });
    const fake = renderInspector(project, undefined, 2.5);
    await user.click(screen.getByRole('button', { name: 'Add key: Scale' }));
    expect(fake.ops).toEqual([
      {
        op: 'clip.update',
        args: { clipId: 'clp_a', keyframes: { scale: [{ at: 1.5, value: 1, ease: 'linear' }] } },
      },
    ]);
  });

  it('does not stack a second key on an existing time', async () => {
    const user = userEvent.setup();
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 0, duration: 2, keyframes: { scale: [{ at: 0, value: 1, ease: 'linear' }] } })] })],
    });
    const fake = renderInspector(project);
    await user.click(screen.getByRole('button', { name: 'Add key: Scale' }));
    expect(fake.ops).toEqual([]);
  });

  it('edits a key value, ease and time, and removes keys', async () => {
    const user = userEvent.setup();
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              start: 0,
              duration: 2,
              keyframes: {
                scale: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 2, ease: 'linear' },
                ],
              },
            }),
          ],
        }),
      ],
    });
    const fake = renderInspector(project);
    const value = screen.getAllByLabelText('Scale: Value', { selector: 'input' })[1]!;
    await user.clear(value);
    await user.type(value, '1.5{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        keyframes: {
          scale: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 2, value: 1.5, ease: 'linear' },
          ],
        },
      },
    });

    const eases = screen.getAllByLabelText('Scale: Ease');
    expect(eases[0]).toBeDisabled();
    await user.selectOptions(eases[1]!, 'ease-in-out');
    expect(fake.ops.at(-1)).toMatchObject({
      op: 'clip.update',
      args: { keyframes: { scale: [{ at: 0 }, { at: 2, ease: 'ease-in-out' }] } },
    });

    await user.click(screen.getByRole('button', { name: 'Remove key: Scale 1' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', keyframes: { scale: [{ at: 2, value: 2, ease: 'linear' }] } },
    });
  });

  it('offers only linear and hold ease on speed keys', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              duration: 2,
              keyframes: {
                speed: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 2, ease: 'hold' },
                ],
              },
            }),
          ],
        }),
      ],
    });
    renderInspector(project);
    const select = screen.getAllByLabelText('Speed: Ease')[1]!;
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['Linear', 'Hold']);
  });

  it('clears every keyframe of the clip', async () => {
    const user = userEvent.setup();
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ keyframes: { x: [{ at: 0, value: 0.4, ease: 'linear' }] } })] })],
    });
    const fake = renderInspector(project);
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', keyframes: {} } }]);
  });

  it('limits blend layers to rotation, speed and volume and audio clips to speed and volume', () => {
    const blend = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ blend: 'screen' })] })],
    });
    renderInspector(blend);
    expect(screen.queryByRole('button', { name: 'Add key: Scale' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Rotation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Speed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Volume' })).toBeInTheDocument();
    expect(screen.getByText(/only rotation, speed and volume/i)).toBeInTheDocument();
  });

  it('shows speed and volume for an audio clip', () => {
    const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
    const project = makeProject({
      assets: [sound],
      tracks: [makeTrack({ id: 'trk_a', kind: 'audio', clips: [makeClip({ id: 'clp_s', assetId: 'ast_a' })] })],
    });
    renderInspector(project, { trackId: 'trk_a', clipId: 'clp_s' });
    expect(screen.getByRole('button', { name: 'Add key: Speed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Volume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add key: Scale' })).not.toBeInTheDocument();
  });

  it('blocks edits while the track is locked', () => {
    const project = makeProject({ tracks: [makeTrack({ locked: true })] });
    renderInspector(project);
    expect(screen.getByRole('button', { name: 'Add key: Scale' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeDisabled();
  });
});

describe('keyframe timeline markers', () => {
  it('marks each distinct key time on the clip', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              start: 1,
              duration: 4,
              keyframes: {
                scale: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 2, ease: 'linear' },
                ],
                x: [{ at: 2, value: 0.6, ease: 'linear' }],
                speed: [{ at: 4, value: 2, ease: 'linear' }],
              },
            }),
          ],
        }),
      ],
    });
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    const { container } = render(<Timeline store={store} />);
    const marks = [...container.querySelectorAll('.clip__key')];
    expect(marks.map((mark) => mark.getAttribute('data-at'))).toEqual(['0', '2', '4']);
    expect((marks[1] as HTMLElement).style.left).toBe('50%');
  });
});
