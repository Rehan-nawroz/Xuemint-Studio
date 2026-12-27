// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import { Stage } from '../src/preview/Stage.js';
import { timelineLayout } from '../src/timeline/model.js';
import { ClipView } from '../src/timeline/ClipView.js';
import type { StudioApi } from '../src/api/client.js';
import type { Clip, Project, RotoMask } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

const ellipse: RotoMask = {
  shape: 'ellipse',
  points: [
    { x: 0.25, y: 0.25 },
    { x: 0.75, y: 0.75 },
  ],
  feather: 0.01,
  invert: false,
  opacity: 1,
  mode: 'show',
  color: '#000000',
  blurRadius: 12,
  keyframes: [],
};

function assets() {
  return [
    { id: 'ast_v', kind: 'video' as const, path: 'assets/car.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
    { id: 'ast_i', kind: 'image' as const, path: 'assets/bg.png', duration: null, width: 320, height: 180, hasAudio: false },
  ];
}

function matteProject(matte: Clip['matte'] = { clipId: 'clp_src', mode: 'luma' }): Project {
  return makeProject({
    assets: assets(),
    tracks: [
      makeTrack({
        id: 'trk_src',
        clips: [makeClip({ id: 'clp_src', assetId: 'ast_i', start: 0, duration: 4, mask: [ellipse] })],
      }),
      makeTrack({
        id: 'trk_tgt',
        clips: [makeClip({ id: 'clp_tgt', assetId: 'ast_v', start: 0, duration: 4, matte })],
      }),
    ],
  });
}

function storeWith(project: Project, ops: Op[] = [], selection = { trackId: 'trk_tgt', clipId: 'clp_tgt' }) {
  const client = {
    get: async () => ({}),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: Op[] }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0.5, selection });
  return store;
}

describe('matte stage model', () => {
  it('attaches the matte layer to the target, hides the matte layer and keeps it mounted', () => {
    const project = matteProject();
    const model = stageModel(project, 1, { width: 320, height: 180 });
    expect(model.layers.map((layer) => layer.clipId)).toEqual(['clp_tgt']);
    const target = model.layers[0]!;
    expect(target.matte?.mode).toBe('luma');
    expect(target.matte?.source?.clipId).toBe('clp_src');
    expect(target.matte?.source?.mask).toEqual([ellipse]);
    expect(target.needsCanvas).toBe(true);
    expect(model.matteLayers.map((layer) => layer.clipId)).toEqual(['clp_src']);
    /* The matte layer is not drawn as a picture of its own. */
    expect(model.layers.some((layer) => layer.clipId === 'clp_src')).toBe(false);
  });

  it('hides the target when the matte layer is inactive or on a hidden track', () => {
    const shortSource = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({ id: 'trk_src', clips: [makeClip({ id: 'clp_src', assetId: 'ast_i', start: 0, duration: 1 })] }),
        makeTrack({
          id: 'trk_tgt',
          clips: [makeClip({ id: 'clp_tgt', assetId: 'ast_v', start: 0, duration: 4, matte: { clipId: 'clp_src', mode: 'alpha' } })],
        }),
      ],
    });
    const later = stageModel(shortSource, 2, { width: 320, height: 180 });
    expect(later.layers).toHaveLength(1);
    expect(later.layers[0]!.matte).toEqual({ mode: 'alpha', source: null });
    expect(later.matteLayers).toHaveLength(0);

    const hidden = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({ id: 'trk_src', hidden: true, clips: [makeClip({ id: 'clp_src', assetId: 'ast_i', start: 0, duration: 4 })] }),
        makeTrack({
          id: 'trk_tgt',
          clips: [makeClip({ id: 'clp_tgt', assetId: 'ast_v', start: 0, duration: 4, matte: { clipId: 'clp_src', mode: 'alpha' } })],
        }),
      ],
    });
    const hiddenModel = stageModel(hidden, 1, { width: 320, height: 180 });
    expect(hiddenModel.layers[0]!.matte?.source).toBeNull();
  });

  it('keeps the outgoing cutout on top of the incoming clip during a subject-reveal transition', () => {
    const project = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 1, mask: [ellipse] }),
            makeClip({
              id: 'clp_b',
              assetId: 'ast_i',
              start: 1,
              duration: 1,
              transition: { kind: 'subject-reveal', duration: 0.6 },
            }),
          ],
        }),
      ],
    });
    const hold = stageModel(project, 1.15, { width: 320, height: 180 });
    expect(hold.layers.map((layer) => layer.clipId)).toEqual(['clp_b', 'clp_a']);
    expect(hold.layers[0]!.opacity).toBe(1);
    expect(hold.layers[1]!.opacity).toBeCloseTo(1);
    expect(hold.layers[1]!.frozen).toBe(true);
    expect(hold.layers[1]!.transition).toBeNull();

    const mid = stageModel(project, 1.45, { width: 320, height: 180 });
    expect(mid.layers.map((layer) => layer.clipId)).toEqual(['clp_b', 'clp_a']);
    expect(mid.layers[1]!.opacity).toBeCloseTo(0.625);

    const after = stageModel(project, 1.8, { width: 320, height: 180 });
    expect(after.layers.map((layer) => layer.clipId)).toEqual(['clp_b']);
  });
});

describe('matte stage DOM', () => {
  it('draws the subject-reveal cutout after the incoming clip in the stage DOM', () => {
    const project = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 1, mask: [ellipse] }),
            makeClip({
              id: 'clp_b',
              assetId: 'ast_i',
              start: 1,
              duration: 1,
              transition: { kind: 'subject-reveal', duration: 0.6 },
            }),
          ],
        }),
      ],
    });
    const store = storeWith(project, [], { trackId: 'trk_v', clipId: 'clp_b' });
    store.setState({ playhead: 1.15 });
    const { container } = render(<Stage store={store} />);
    const order = [...container.querySelectorAll('.stage__layer')].map((el) => el.getAttribute('data-clip-id'));
    expect(order).toEqual(['clp_b', 'clp_a']);
    cleanup();
  });
});

describe('matte inspector', () => {
  it('sets, changes and clears the matte layer and jumps to the matte clip', () => {
    const ops: Op[] = [];
    const project = matteProject(null);
    const store = storeWith(project, ops);
    render(<Inspector store={store} />);
    const layerSelect = screen.getByLabelText('Matte layer') as HTMLSelectElement;
    expect([...layerSelect.options].map((option) => option.value)).toEqual(['', 'clp_src']);
    fireEvent.change(layerSelect, { target: { value: 'clp_src' } });
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'alpha' } } });
    cleanup();

    const withMatte = matteProject({ clipId: 'clp_src', mode: 'luma' });
    const store2 = storeWith(withMatte, ops);
    render(<Inspector store={store2} />);
    const modeSelect = screen.getByLabelText('Matte mode') as HTMLSelectElement;
    expect(modeSelect.value).toBe('luma');
    fireEvent.change(modeSelect, { target: { value: 'alpha-inverted' } });
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_tgt', matte: { clipId: 'clp_src', mode: 'alpha-inverted' } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear matte' }));
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_tgt', matte: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit matte layer' }));
    expect(store2.getState().selection).toEqual({ trackId: 'trk_src', clipId: 'clp_src' });
    cleanup();

    const store3 = storeWith(matteProject(), ops, { trackId: 'trk_src', clipId: 'clp_src' });
    render(<Inspector store={store3} />);
    expect(screen.getByText('Used as a matte layer by 1 clip(s); hidden from the picture.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Matte layer')).toBeNull();
  });

  it('disables the matte controls while the track is locked', () => {
    const project = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({ id: 'trk_src', clips: [makeClip({ id: 'clp_src', assetId: 'ast_i', start: 0, duration: 4 })] }),
        makeTrack({
          id: 'trk_tgt',
          locked: true,
          clips: [makeClip({ id: 'clp_tgt', assetId: 'ast_v', start: 0, duration: 4, matte: { clipId: 'clp_src', mode: 'alpha' } })],
        }),
      ],
    });
    render(<Inspector store={storeWith(project)} />);
    expect((screen.getByLabelText('Matte layer') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Matte mode') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Clear matte' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('matte timeline badges', () => {
  it('marks the target and the matte layer in the layout and on the clip view', () => {
    const project = matteProject();
    const layout = timelineLayout(project, {
      pixelsPerSecond: 100,
      scrollLeft: 0,
      width: 800,
      headerWidth: 176,
      rowHeight: 44,
    });
    const sourceBox = layout.rows[0]!.clips[0]!;
    const targetBox = layout.rows[1]!.clips[0]!;
    expect(sourceBox).toMatchObject({ matte: false, matteSource: true });
    expect(targetBox).toMatchObject({ matte: true, matteSource: false });

    const store = storeWith(project);
    const { container } = render(
      <ClipView
        box={targetBox}
        clip={project.tracks[1]!.clips[0]!}
        track={project.tracks[1]!}
        store={store}
        asset={project.assets[0]}
        drag={null}
        down={() => undefined}
        move={() => undefined}
        up={() => undefined}
      />,
    );
    const target = container.querySelector('[data-testid="clip-clp_tgt"]')!;
    expect(target.getAttribute('data-matte')).toBe('true');
    expect(target.querySelector('.clip__badge--matte')?.textContent).toBe('M');
    cleanup();

    const { container: sourceContainer } = render(
      <ClipView
        box={sourceBox}
        clip={project.tracks[0]!.clips[0]!}
        track={project.tracks[0]!}
        store={store}
        asset={project.assets[1]}
        drag={null}
        down={() => undefined}
        move={() => undefined}
        up={() => undefined}
      />,
    );
    const source = sourceContainer.querySelector('[data-testid="clip-clp_src"]')!;
    expect(source.getAttribute('data-matte-source')).toBe('true');
    expect(source.querySelector('.clip__badge--matte-source')?.textContent).toBe('M');
  });
});
