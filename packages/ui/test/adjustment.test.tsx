// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GRADE_NONE, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel } from '../src/preview/model.js';
import { TimelineDock } from '../src/timeline/TimelineDock.js';
import { addAdjustmentOps } from '../src/timeline/add-adjustment.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack, projectWithCaption } from './project-fixtures.js';

const CANVAS = { width: 320, height: 180 };

function adjustment(overrides: Record<string, unknown> = {}) {
  return makeClip({
    id: 'clp_adj',
    assetId: null,
    adjustment: true,
    start: 0,
    duration: 2,
    ...overrides,
  });
}

function videoProject(adjOverrides: Record<string, unknown> = {}, extraTrack: Record<string, unknown> = {}) {
  return makeProject({
    tracks: [
      makeTrack({ clips: [makeClip({ id: 'clp_a', start: 0, duration: 10 })] }),
      makeTrack({ id: 'trk_adj', clips: [adjustment(adjOverrides)], ...extraTrack }),
    ],
  });
}

function storeWith(project: Project, playhead = 0.5) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead });
  return { store, ops };
}

describe('adjustment layers (preview model)', () => {
  it('draws an adjustment clip as a filter chain over the layers below it, never as a picture', () => {
    const project = videoProject({ brightness: 0.1 });
    const model = stageModel(project, 0.5, CANVAS);
    expect(model.layers.map((layer) => layer.clipId)).toEqual(['clp_a']);
    expect(model.adjustments).toHaveLength(1);
    expect(model.adjustments[0]).toMatchObject({ clipId: 'clp_adj', filter: 'brightness(1.1)', aboveText: false });
    expect(model.layers[0]!.filter).toBe('brightness(1.1)');
    expect(model.layers[0]!.adjustments.map((entry) => entry.clipId)).toEqual(['clp_adj']);
  });

  it('does not let an adjustment grade layers drawn after it or on tracks beneath it', () => {
    const under = makeProject({
      tracks: [
        makeTrack({ id: 'trk_adj', clips: [adjustment({ brightness: 0.1 })] }),
        makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_a' })] }),
      ],
    });
    const model = stageModel(under, 0.5, CANVAS);
    expect(model.layers[0]!.filter).toBeNull();
    expect(model.layers[0]!.adjustments).toEqual([]);
  });

  it('counts an adjustment only while it is under the playhead', () => {
    const project = videoProject({ start: 3, duration: 2 });
    expect(stageModel(project, 0.5, CANVAS).adjustments).toHaveLength(0);
    expect(stageModel(project, 4, CANVAS).layers[0]!.filter).toBeNull();
  });

  it('folds invert into the CSS filter but keeps pixel ops for the canvas chain', () => {
    const cssProject = videoProject({ invert: 0.5, saturation: 0.2 });
    const cssModel = stageModel(cssProject, 0.5, CANVAS);
    expect(cssModel.adjustments[0]).toMatchObject({ filter: 'saturate(1.2)', cssFilter: 'saturate(1.2) invert(0.5)' });
    expect(cssModel.layers[0]).toMatchObject({ filter: 'saturate(1.2) invert(0.5)', needsCanvas: false });

    const canvasProject = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              id: 'clp_a',
              selective: { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null },
            }),
          ],
        }),
        makeTrack({ id: 'trk_adj', clips: [adjustment({ brightness: 0.1, invert: 0.5 })] }),
      ],
    });
    const canvasModel = stageModel(canvasProject, 0.5, CANVAS);
    expect(canvasModel.layers[0]).toMatchObject({ needsCanvas: true, filter: null, canvasFilter: 'brightness(1.1)' });
    expect(canvasModel.layers[0]!.adjustments[0]).toMatchObject({ invert: 0.5 });
  });

  it('pushes every graded layer onto the canvas when the adjustment carries an advanced grade', () => {
    const project = videoProject({ grade: { ...GRADE_NONE, exposure: 1 } });
    const model = stageModel(project, 0.5, CANVAS);
    expect(model.adjustments[0]).toMatchObject({ needsCanvas: true, grade: { exposure: 1 } });
    expect(model.layers[0]).toMatchObject({ needsCanvas: true, canvasFilter: null });
    expect(model.layers[0]!.adjustments[0]!.clipId).toBe('clp_adj');
  });

  it('grades captions and every under layer from an above-text adjustment', () => {
    const project = projectWithCaption();
    const captionTrack = project.tracks[1]!;
    const overlayTrack = makeTrack({
      id: 'trk_adj',
      clips: [adjustment({ brightness: 0.2, aboveText: true })],
    });
    const model = stageModel(makeProject({ tracks: [...project.tracks, overlayTrack] }), 0.5, CANVAS);
    expect(model.captions[0]!.filter).toBe('brightness(1.2)');
    expect(model.layers[0]!.filter).toBe('brightness(1.2)');
    expect(model.adjustments[0]).toMatchObject({ aboveText: true });
    expect(captionTrack.kind).toBe('caption');
  });

  it('leaves a picture marked above text unfiltered by an under-text adjustment', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_a' }),
            adjustment({ brightness: 0.2 }),
            makeClip({ id: 'clp_over', start: 0, duration: 2, aboveText: true, assetId: 'ast_v' }),
          ],
        }),
      ],
    });
    const model = stageModel(project, 0.5, CANVAS);
    const over = model.layers.find((layer) => layer.clipId === 'clp_over')!;
    expect(over.filter).toBeNull();
    expect(model.layers.find((layer) => layer.clipId === 'clp_a')!.filter).toBe('brightness(1.2)');
  });

  it('skips an adjustment flag cleared on a clip that still has a picture', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', adjustment: false, brightness: 0.1 })] })],
    });
    const model = stageModel(project, 0.5, CANVAS);
    expect(model.adjustments).toHaveLength(0);
    expect(model.layers[0]).toMatchObject({ clipId: 'clp_a', filter: 'brightness(1.1)' });
  });
});

describe('adjustment layers (stage)', () => {
  it('overlays the adjustment shell and applies its filter to the graded layer', () => {
    const { store } = storeWith(videoProject({ brightness: 0.1 }));
    render(<Stage store={store} />);
    const shell = screen.getByTestId('stage-adjustment');
    expect(shell).toHaveAttribute('data-adjustment-id', 'clp_adj');
    expect(screen.getByTestId('stage-video')).toHaveStyle({ filter: 'brightness(1.1)' });
    cleanup();
  });

  it('shows the overlay half of an adjustment above the captions only when it is above text', () => {
    const under = projectWithCaption();
    const withAdjustment = (aboveText: boolean) =>
      makeProject({
        tracks: [
          ...under.tracks,
          makeTrack({
            id: 'trk_adj',
            clips: [adjustment({ aboveText, effects: [{ id: 'scanlines', strength: 1 }] })],
          }),
        ],
      });
    const { store: underStore } = storeWith(withAdjustment(false));
    const underView = render(<Stage store={underStore} />);
    const scroll = underView.container.querySelector('.stage__canvas')!;
    const shell = underView.getByTestId('stage-adjustment');
    const caption = underView.getByText('Hello');
    expect(shell.querySelector('.stage__vfx-scanlines')).not.toBeNull();
    const captionLayer = underView.container.querySelector('.stage-captions')!;
    expect(Array.from(scroll.children).indexOf(shell)).toBeLessThan(Array.from(scroll.children).indexOf(captionLayer));
    underView.unmount();

    const { store: overStore } = storeWith(withAdjustment(true));
    const overView = render(<Stage store={overStore} />);
    const overShell = overView.getByTestId('stage-adjustment');
    const overCaptionLayer = overView.container.querySelector('.stage-captions')!;
    expect(Array.from(overView.container.querySelector('.stage__canvas')!.children).indexOf(overShell)).toBeGreaterThan(
      Array.from(overView.container.querySelector('.stage__canvas')!.children).indexOf(overCaptionLayer),
    );
    overView.unmount();
  });
});

describe('adjustment layers (inspector)', () => {
  it('toggles the adjustment flag from the enabled adjustment clip and hides audio, keys and masks', async () => {
    const user = userEvent.setup();
    const project = videoProject({ brightness: 0.1 });
    const { store, ops } = storeWith(project);
    store.setState({ selection: { trackId: 'trk_adj', clipId: 'clp_adj' } });
    render(<Inspector store={store} />);
    const toggle = screen.getByRole('checkbox', { name: /enable adjustment layer/i });
    expect(toggle).toBeChecked();
    expect(screen.queryByRole('region', { name: 'Audio' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Keyframes' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Mask / rotoscoping' })).toBeNull();
    expect(screen.queryByLabelText('Blend mode')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Motion' })).toBeNull();
    /* The finishing controls still apply because this clip carries the look. */
    expect(screen.getByRole('region', { name: 'Colour' })).toBeInTheDocument();
    expect(screen.getByTestId('grade-editor')).toBeInTheDocument();
    await user.click(toggle);
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_adj', adjustment: false } });
    cleanup();
  });

  it('keeps the toggle reachable on a bypassed adjustment clip, without the other finishing sections', async () => {
    const user = userEvent.setup();
    const { store, ops } = storeWith(videoProject({ adjustment: false }));
    store.setState({ selection: { trackId: 'trk_adj', clipId: 'clp_adj' } });
    render(<Inspector store={store} />);
    const toggle = screen.getByRole('checkbox', { name: /enable adjustment layer/i });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('region', { name: 'Colour' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'VFX' })).toBeNull();
    expect(screen.queryByLabelText('Blend mode')).toBeNull();
    await user.click(toggle);
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_adj', adjustment: true } });
    cleanup();
  });

  it('turns a normal picture clip into an adjustment layer', async () => {
    const user = userEvent.setup();
    const { store, ops } = storeWith(makeProject());
    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    render(<Inspector store={store} />);
    const toggle = screen.getByRole('checkbox', { name: /enable adjustment layer/i });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', adjustment: true } });
    cleanup();
  });

  it('offers a transition onto a normal clip after a cut but not onto an adjustment layer', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({ id: 'clp_prev', start: 0, duration: 2 }),
            makeClip({ id: 'clp_after', start: 2, duration: 1 }),
            makeClip({
              id: 'clp_adj',
              start: 3,
              duration: 1,
              adjustment: true,
              grade: { ...GRADE_NONE, exposure: 0.5 },
              assetId: null,
            }),
          ],
        }),
      ],
    });
    const { store } = storeWith(project);

    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_after' } });
    render(<Inspector store={store} />);
    expect(screen.getByLabelText('Transition')).toBeInTheDocument();
    cleanup();

    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_adj' } });
    render(<Inspector store={store} />);
    /* The adjustment clip directly follows a normal clip, so a transition would be offered if allowed. */
    expect(screen.queryByLabelText('Transition')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /enable adjustment layer/i })).toBeChecked();
    cleanup();
  });
});

describe('adjustment layers (timeline)', () => {
  it('marks an adjustment clip on the timeline with its label and badge', () => {
    const project = videoProject({ brightness: 0.1 });
    const { store } = storeWith(project);
    render(<TimelineDock store={store} />);
    const box = screen.getByTestId('clip-clp_adj');
    expect(box).toHaveAttribute('data-adjustment', 'true');
    expect(box).toHaveClass('clip--adjustment');
    expect(within(box).getByText('Adjustment')).toBeInTheDocument();
    expect(within(box).getByText('Ad')).toBeInTheDocument();
    cleanup();
  });

  it('adds an adjustment layer from the timeline toolbar', async () => {
    const user = userEvent.setup();
    const onAddAdjustment = vi.fn();
    const { store } = storeWith(makeProject());
    render(<TimelineDock store={store} onAddAdjustment={onAddAdjustment} />);
    await user.click(screen.getByRole('button', { name: 'Add adjustment layer' }));
    expect(onAddAdjustment).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('places a new adjustment track above the video stack, or reuses an adjustment-only track', () => {
    const project = makeProject();
    const first = addAdjustmentOps(project, 1.5);
    expect(first.trackId).not.toBe('trk_v');
    expect(first.ops[0]).toMatchObject({ op: 'track.add', args: { id: first.trackId, kind: 'video' } });
    expect(first.ops[1]).toMatchObject({
      op: 'clip.add',
      args: { id: first.clipId, trackId: first.trackId, assetId: null, start: 1.5, duration: 2, adjustment: true },
    });

    const withAdjustment = videoProject();
    /* Top track holds only adjustment layers, so the next one joins it. */
    const reuse = addAdjustmentOps(
      makeProject({
        tracks: [
          makeTrack({ clips: [makeClip({ assetId: 'ast_v' })] }),
          makeTrack({ id: 'trk_adj', clips: [adjustment({ start: 0, duration: 1 })] }),
        ],
      }),
      0,
    );
    expect(reuse.trackId).toBe('trk_adj');
    expect(reuse.ops).toHaveLength(1);
    expect(reuse.ops[0]).toMatchObject({ op: 'clip.add', args: { trackId: 'trk_adj', adjustment: true } });
    expect(reuse.start).toBe(1);
    expect(withAdjustment.tracks).toHaveLength(2);
  });
});
