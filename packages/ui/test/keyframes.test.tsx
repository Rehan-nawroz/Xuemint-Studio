// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

/** A fake server that really applies keyframe updates so the inspector re-renders after each edit. */
function renderLiveInspector(project: Project, selection = { trackId: 'trk_v', clipId: 'clp_a' }) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  let current = project;
  const client = {
    get: async () => ({ project: current, history: [] }),
    post: async (_path: string, body?: unknown) => {
      const incoming = (body as { ops: typeof ops }).ops;
      ops.push(...incoming);
      for (const op of incoming) {
        if (op.op !== 'clip.update' || op.args.keyframes === undefined) continue;
        const keyframes = op.args.keyframes as Record<string, unknown>;
        current = {
          ...current,
          revision: current.revision + 1,
          tracks: current.tracks.map((track) => ({
            ...track,
            clips: track.clips.map((clip) =>
              clip.id === op.args.clipId
                ? { ...clip, keyframes: keyframes as unknown as Project['tracks'][number]['clips'][number]['keyframes'] }
                : clip,
            ),
          })),
        };
      }
      return { project: current, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: current, selection, playhead: 0 });
  render(<Inspector store={store} />);
  return { ops, project: () => current };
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

  it('evaluates a custom cubic-bezier curve on the clip clock', () => {
    const curve: [number, number, number, number] = [0.8, 0, 0.4, 0.2];
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              start: 0,
              duration: 2,
              opacity: 1,
              keyframes: {
                opacity: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 0.2, ease: 'linear', bezier: curve },
                ],
              },
            }),
          ],
        }),
      ],
    });
    const layer = stageModel(project, 1, { width: 640, height: 360 }).layers[0]!;
    /* [0.8, 0, 0.4, 0.2] is a hard ease-in: at the midpoint its piecewise table is ~0.096. */
    expect(layer.opacity).toBeCloseTo(1 - 0.8 * 0.096, 2);
    expect(layer.opacity).toBeGreaterThan(0.9);
    expect(layer.opacity).not.toBeCloseTo(0.6, 1);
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

  it('limits blend layers to scale, rotation, speed and volume and audio clips to speed and volume', () => {
    const blend = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ blend: 'screen' })] })],
    });
    renderInspector(blend);
    expect(screen.getByRole('button', { name: 'Add key: Scale' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Rotation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Speed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add key: Volume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add key: Opacity' })).not.toBeInTheDocument();
    expect(screen.getByText(/only scale, rotation, speed and volume/i)).toBeInTheDocument();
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

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  };
}

describe('bezier curve editor', () => {
  function keyedScale(second: Partial<{ ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold'; bezier: [number, number, number, number] }> = {}) {
    return makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              start: 0,
              duration: 2,
              keyframes: {
                scale: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 1, value: 1.5, ease: second.ease ?? 'linear', ...(second.bezier ? { bezier: second.bezier } : {}) },
                  { at: 2, value: 2, ease: 'linear' },
                ],
              },
            }),
          ],
        }),
      ],
    });
  }

  it('draws the curve graph, lets a pointer drag a handle and commits the curve on release', async () => {
    const { ops } = renderLiveInspector(keyedScale());
    expect(document.querySelector('.bezier')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    const graph = document.querySelector('.bezier') as HTMLElement;
    expect(graph).not.toBeNull();
    expect(graph.querySelector('.bezier__title')?.textContent).toBe('Curve · Scale 2');
    expect(graph.querySelector('.bezier__values')?.textContent).toBe('[0, 0, 1, 1]');
    const svg = graph.querySelector('svg') as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(domRect(0, 0, 200, 140));
    const handle = graph.querySelector('[data-handle="2"]') as SVGCircleElement;
    expect(handle.getAttribute('aria-label')).toBe('Curve handle 2');
    expect(handle.getAttribute('aria-valuetext')).toBe('1, 1');
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: 184, clientY: 14, button: 0 });
    expect(ops).toHaveLength(0);
    /* Graph x 100 -> (100 - 16) / 168 = 0.5; graph y 28 -> -0.5 + ((14 + 112 - 28) / 112) * 2 = 1.25. */
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 100, clientY: 28 });
    expect(handle.getAttribute('aria-valuetext')).toBe('0.5, 1.25');
    expect(ops).toHaveLength(0);
    await act(async () => {
      fireEvent.pointerUp(handle, { pointerId: 4, clientX: 100, clientY: 28 });
    });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        keyframes: {
          scale: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 1, value: 1.5, ease: 'linear', bezier: [0, 0, 0.5, 1.25] },
            { at: 2, value: 2, ease: 'linear' },
          ],
        },
      },
    });
    expect(document.querySelector('.bezier__values')?.textContent).toBe('[0, 0, 0.5, 1.25]');
  });

  it('cancels a drag on pointercancel and ignores moves for another pointer', () => {
    const { ops } = renderLiveInspector(keyedScale());
    fireEvent.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    const handle = document.querySelector('[data-handle="2"]') as SVGCircleElement;
    fireEvent.pointerDown(handle, { pointerId: 7, clientX: 184, clientY: 14, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 8, clientX: 100, clientY: 28 });
    expect(handle.getAttribute('aria-valuetext')).toBe('1, 1');
    fireEvent.pointerCancel(handle, { pointerId: 7, clientX: 100, clientY: 28 });
    expect(ops).toHaveLength(0);
    expect(document.querySelector('.bezier__values')?.textContent).toBe('[0, 0, 1, 1]');
    expect(handle.getAttribute('aria-valuetext')).toBe('1, 1');
  });

  it('nudges handles with the keyboard and clamps X handles into the plot', async () => {
    const { ops } = renderLiveInspector(keyedScale());
    fireEvent.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    const key = (handle: 1 | 2, init: KeyboardEventInit) =>
      act(async () => {
        fireEvent.keyDown(document.querySelector(`[data-handle="${handle}"]`) as SVGCircleElement, init);
      });
    await key(1, { key: 'ArrowRight', shiftKey: true });
    expect((ops.at(-1) as { args: { keyframes: { scale: Array<{ bezier?: number[] }> } } }).args.keyframes.scale[1]!.bezier).toEqual([0.05, 0, 1, 1]);
    await key(1, { key: 'ArrowUp' });
    await key(1, { key: 'ArrowDown', shiftKey: true });
    await key(2, { key: 'ArrowRight', shiftKey: true });
    for (let i = 0; i < 5; i += 1) await key(2, { key: 'ArrowLeft', shiftKey: true });
    await key(1, { key: 'ArrowLeft' });
    await key(1, { key: 'ArrowUp', shiftKey: true });
    await key(1, { key: 'Enter' });
    await key(1, { key: 'a' });
    const last = ops.at(-1) as { args: { keyframes: { scale: Array<{ bezier?: number[] }> } } };
    /* X handles clamp into 0..1: x1 0.05 -> 0.04, y1 -0.04 + 0.05 shift -> 0.01, x2 1 - 0.25 -> 0.75. */
    expect(last.args.keyframes.scale[1]!.bezier).toEqual([0.04, 0.01, 0.75, 1]);
  });

  it('clears a stored curve back to its ease preset and lets an ease preset clear it too', async () => {
    const user = userEvent.setup();
    const curve: [number, number, number, number] = [0.8, 0.1, 0.4, 0.9];
    const { ops } = renderLiveInspector(keyedScale({ ease: 'ease-in-out', bezier: curve }));
    const ease = screen.getAllByLabelText('Scale: Ease')[1] as HTMLSelectElement;
    expect(ease.value).toBe('custom');
    expect(within(ease).getByRole('option', { name: 'Custom curve' }).selected).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    expect(document.querySelector('.bezier__values')?.textContent).toBe('[0.8, 0.1, 0.4, 0.9]');
    const reset = screen.getByRole('button', { name: 'Clear curve: Scale 2' }) as HTMLButtonElement;
    expect(reset).not.toBeDisabled();
    await user.click(reset);
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        keyframes: {
          scale: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 1, value: 1.5, ease: 'ease-in-out' },
            { at: 2, value: 2, ease: 'linear' },
          ],
        },
      },
    });
    expect(document.querySelector('.bezier__values')?.textContent).toBe('[0.42, 0, 0.58, 1]');
    expect((screen.getByRole('button', { name: 'Clear curve: Scale 2' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    expect(document.querySelector('.bezier')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    const easeAgain = screen.getAllByLabelText('Scale: Ease')[1] as HTMLSelectElement;
    await user.selectOptions(easeAgain, 'ease-out');
    const cleared = ops.at(-1) as { args: { keyframes: { scale: Array<Record<string, unknown>> } } };
    expect(cleared.args.keyframes.scale[1]).toEqual({ at: 1, value: 1.5, ease: 'ease-out' });
    expect('bezier' in cleared.args.keyframes.scale[1]!).toBe(false);
  });

  it('closes the graph and drops the curve when hold is chosen', async () => {
    const user = userEvent.setup();
    const { ops } = renderLiveInspector(keyedScale());
    await user.click(screen.getByRole('button', { name: 'Curve: Scale 2' }));
    expect(document.querySelector('.bezier')).not.toBeNull();
    await user.selectOptions(screen.getAllByLabelText('Scale: Ease')[1]!, 'hold');
    expect(document.querySelector('.bezier')).toBeNull();
    expect((ops.at(-1) as { args: { keyframes: { scale: unknown[] } } }).args.keyframes.scale[1]).toEqual({
      at: 1,
      value: 1.5,
      ease: 'hold',
    });
  });

  it('keeps Curve disabled on the first key, hold keys and locked tracks', () => {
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
                  { at: 1, value: 1.5, ease: 'hold' },
                  { at: 2, value: 2, ease: 'ease-in' },
                ],
                speed: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 2, ease: 'linear' },
                ],
              },
            }),
          ],
        }),
      ],
    });
    renderInspector(project);
    expect((screen.getByRole('button', { name: 'Curve: Scale 1' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Curve: Scale 2' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Curve: Scale 3' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Curve: Speed 1' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Curve: Speed 2' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps Curve disabled while the track is locked', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          locked: true,
          clips: [
            makeClip({
              start: 0,
              duration: 2,
              keyframes: {
                scale: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 2, ease: 'ease-in' },
                ],
              },
            }),
          ],
        }),
      ],
    });
    renderInspector(project);
    expect((screen.getByRole('button', { name: 'Curve: Scale 2' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('speed graph editor', () => {
  function ramped(bezier?: [number, number, number, number]) {
    return makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              start: 0,
              duration: 2,
              keyframes: {
                speed: [
                  { at: 0, value: 1, ease: 'linear' },
                  { at: 2, value: 4, ease: 'linear', ...(bezier ? { bezier } : {}) },
                ],
              },
            }),
          ],
        }),
      ],
    });
  }

  it('shows the speed graph for speed keys and lets a pointer drag a key', async () => {
    const { ops } = renderLiveInspector(ramped());
    const graph = document.querySelector('[data-testid="speed-graph"]') as HTMLElement;
    expect(graph).not.toBeNull();
    expect(graph.querySelector('.speedgraph__readout')?.textContent).toBe('At playhead: 1.00×');
    const keys = graph.querySelectorAll('[data-speed-key]');
    expect(keys).toHaveLength(2);
    expect(keys[0]!.getAttribute('aria-label')).toBe('Speed key 1');
    expect(keys[1]!.getAttribute('aria-valuetext')).toBe('2s 4×');
    const svg = graph.querySelector('svg') as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(domRect(0, 0, 260, 160));
    const key = graph.querySelector('[data-speed-key="1"]') as SVGCircleElement;
    fireEvent.pointerDown(key, { pointerId: 5, clientX: 242, clientY: 60, button: 0 });
    expect(ops).toHaveLength(0);
    /* Graph x 130 -> (130 - 18) / 224 * 2 = 1 s; graph y 80 -> 10^(2 - (80 - 14) / 132 * 4) = 1×. */
    fireEvent.pointerMove(key, { pointerId: 5, clientX: 130, clientY: 80 });
    expect(key.getAttribute('aria-valuetext')).toBe('1s 1×');
    expect(ops).toHaveLength(0);
    await act(async () => {
      fireEvent.pointerUp(key, { pointerId: 5, clientX: 130, clientY: 80 });
    });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        keyframes: {
          speed: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 1, value: 1, ease: 'linear' },
          ],
        },
      },
    });
  });

  it('draws the bezier handles for the selected speed key and drags one', async () => {
    const { ops } = renderLiveInspector(ramped([0.42, 0, 0.58, 1]));
    const graph = document.querySelector('[data-testid="speed-graph"]') as HTMLElement;
    expect(graph.querySelector('[data-speed-handle]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Curve: Speed 2' }));
    const svg = graph.querySelector('svg') as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(domRect(0, 0, 260, 160));
    const handle = graph.querySelector('[data-speed-handle="2"]') as SVGCircleElement;
    expect(handle).not.toBeNull();
    expect(handle.getAttribute('aria-label')).toBe('Speed curve handle 2');
    fireEvent.pointerDown(handle, { pointerId: 6, clientX: 148, clientY: 60, button: 0 });
    /* x 130 -> at 1 s -> x handle (1 - 0) / 2 = 0.5; y 80 -> speed 1 -> y handle (1 - 1) / (4 - 1) = 0. */
    fireEvent.pointerMove(handle, { pointerId: 6, clientX: 130, clientY: 80 });
    expect(ops).toHaveLength(0);
    await act(async () => {
      fireEvent.pointerUp(handle, { pointerId: 6, clientX: 130, clientY: 80 });
    });
    expect(ops).toHaveLength(1);
    const speed = (ops[0] as { args: { keyframes: { speed: Array<{ bezier?: number[] }> } } }).args.keyframes.speed;
    expect(speed[1]!.bezier).toEqual([0.42, 0, 0.5, 0]);
  });

  it('nudges a speed key with the keyboard and keeps the keys in order', async () => {
    const { ops } = renderLiveInspector(ramped());
    const key = document.querySelector('[data-speed-key="1"]') as SVGCircleElement;
    await act(async () => {
      fireEvent.keyDown(key, { key: 'ArrowUp' });
    });
    expect((ops.at(-1) as { args: { keyframes: { speed: Array<{ value: number }> } } }).args.keyframes.speed[1]!.value).toBe(4.4);
    await act(async () => {
      fireEvent.keyDown(key, { key: 'ArrowLeft', shiftKey: true });
    });
    expect((ops.at(-1) as { args: { keyframes: { speed: Array<{ at: number }> } } }).args.keyframes.speed[1]!.at).toBe(1.75);
    await act(async () => {
      fireEvent.keyDown(key, { key: 'ArrowDown', shiftKey: true });
    });
    expect((ops.at(-1) as { args: { keyframes: { speed: Array<{ value: number }> } } }).args.keyframes.speed[1]!.value).toBeCloseTo(4.4 / 1.5, 3);
  });
});

