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
import type { Clip, Project } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function assets() {
  return [
    { id: 'ast_v', kind: 'video' as const, path: 'assets/car.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
    { id: 'ast_i', kind: 'image' as const, path: 'assets/bg.png', duration: null, width: 320, height: 180, hasAudio: false },
  ];
}

function rigProject(overrides: { nullClip?: Partial<Clip>; childClip?: Partial<Clip> } = {}): Project {
  return makeProject({
    assets: assets(),
    tracks: [
      makeTrack({
        id: 'trk_null',
        clips: [
          makeClip({
            id: 'clp_null',
            assetId: null,
            nullObject: true,
            start: 0,
            duration: 4,
            x: 0.3,
            y: 0.5,
            ...overrides.nullClip,
          }),
        ],
      }),
      makeTrack({
        id: 'trk_child',
        clips: [
          makeClip({
            id: 'clp_child',
            assetId: 'ast_v',
            start: 0,
            duration: 4,
            x: 0.5,
            y: 0.5,
            scale: 0.25,
            parentId: 'clp_null',
            ...overrides.childClip,
          }),
        ],
      }),
    ],
  });
}

function storeWith(project: Project, ops: Op[] = [], selection = { trackId: 'trk_child', clipId: 'clp_child' }) {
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

describe('parenting stage model', () => {
  it('moves a child with a null object controller and draws the controller instead of a picture', () => {
    const project = rigProject();
    const model = stageModel(project, 1, { width: 320, height: 180 });
    expect(model.layers.map((layer) => layer.clipId)).toEqual(['clp_child']);
    const child = model.layers[0]!;
    /* The child's centre lands on the null's position: 0.3*320 = 96. */
    expect(child.left + child.width / 2).toBeCloseTo(96, 6);
    expect(child.top + child.height / 2).toBeCloseTo(90, 6);
    expect(child.width).toBeCloseTo(80, 6);
    expect(child.height).toBeCloseTo(45, 6);
    expect(model.controllers).toHaveLength(1);
    const controller = model.controllers[0]!;
    expect(controller.clipId).toBe('clp_null');
    expect(controller.left + controller.width / 2).toBeCloseTo(96, 6);
    expect(controller.top + controller.height / 2).toBeCloseTo(90, 6);
  });

  it('follows keyframed and motion parents and composes a chain with scale and rotation', () => {
    const keyed = rigProject({
      nullClip: { keyframes: { x: [{ at: 0, value: 0.3, ease: 'linear' }, { at: 4, value: 0.7, ease: 'linear' }] } },
    });
    const early = stageModel(keyed, 0, { width: 320, height: 180 });
    expect(early.layers[0]!.left + early.layers[0]!.width / 2).toBeCloseTo(96, 6);
    const late = stageModel(keyed, 3.999, { width: 320, height: 180 });
    expect(late.layers[0]!.left + late.layers[0]!.width / 2).toBeCloseTo(224, 1);

    const turned = rigProject({
      nullClip: { x: 0.5, y: 0.5, scale: 2, rotation: 90 },
      childClip: { x: 0.6, y: 0.5, scale: 0.125 },
    });
    const model = stageModel(turned, 1, { width: 320, height: 180 });
    const child = model.layers[0]!;
    /* Centre (0.5, 0.5 + 2*0.1*320/180) = (160, 154); world scale 0.25 -> 80x45 box turned 90deg. */
    expect(child.left + child.width / 2).toBeCloseTo(160, 6);
    expect(child.top + child.height / 2).toBeCloseTo(154, 6);
    expect(child.width).toBeCloseTo(80, 6);
    expect(child.height).toBeCloseTo(45, 6);
    expect(child.rotation).toBeCloseTo(90, 6);
    expect(model.controllers[0]!.rotation).toBeCloseTo(90, 6);

    const chain = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({ id: 'trk_root', clips: [makeClip({ id: 'clp_root', assetId: null, nullObject: true, start: 0, duration: 4, x: 0.5, y: 0.5, scale: 2 })] }),
        makeTrack({ id: 'trk_mid', clips: [makeClip({ id: 'clp_mid', assetId: null, nullObject: true, start: 0, duration: 4, x: 0.6, y: 0.5, parentId: 'clp_root' })] }),
        makeTrack({
          id: 'trk_child',
          clips: [makeClip({ id: 'clp_child', assetId: 'ast_v', start: 0, duration: 4, x: 0.6, y: 0.5, scale: 0.125, parentId: 'clp_mid' })],
        }),
      ],
    });
    const chained = stageModel(chain, 1, { width: 320, height: 180 });
    /* mid maps the child 0.1 right of the anchor to 0.7; root scale 2 turns that offset into 0.9. */
    expect(chained.layers[0]!.left + chained.layers[0]!.width / 2).toBeCloseTo(288, 6);
    expect(chained.controllers.map((controller) => controller.clipId)).toEqual(['clp_root', 'clp_mid']);
  });

  it('keeps a hidden parent driving its child and ignores opacity inheritance', () => {
    const project = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({
          id: 'trk_null',
          hidden: true,
          clips: [makeClip({ id: 'clp_null', assetId: null, nullObject: true, start: 0, duration: 4, x: 0.3, y: 0.5, opacity: 0.2 })],
        }),
        makeTrack({
          id: 'trk_child',
          clips: [makeClip({ id: 'clp_child', assetId: 'ast_v', start: 0, duration: 4, x: 0.5, y: 0.5, scale: 0.25, parentId: 'clp_null' })],
        }),
      ],
    });
    const model = stageModel(project, 1, { width: 320, height: 180 });
    expect(model.controllers).toHaveLength(0);
    expect(model.layers[0]!.left + model.layers[0]!.width / 2).toBeCloseTo(96, 6);
    expect(model.layers[0]!.opacity).toBe(1);
  });
});

describe('parenting stage DOM', () => {
  it('renders a draggable controller for the null object and moves it with clip.update', () => {
    const ops: Op[] = [];
    const project = rigProject();
    const store = storeWith(project, ops, { trackId: 'trk_null', clipId: 'clp_null' });
    const { container } = render(<Stage store={store} />);
    const controller = container.querySelector('[data-testid="stage-controller"]') as HTMLElement;
    expect(controller).not.toBeNull();
    expect(controller.getAttribute('data-clip-id')).toBe('clp_null');
    expect(controller.className).toContain('stage__controller--selected');
    const child = container.querySelector('.stage__layer[data-clip-id="clp_child"]') as HTMLElement;
    expect(child.style.left).toBe('56px');
    fireEvent.pointerDown(controller, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(controller, { clientX: 130, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(controller, { clientX: 130, clientY: 100, pointerId: 1 });
    const last = ops.at(-1);
    expect(last?.op).toBe('clip.update');
    expect(last?.args.clipId).toBe('clp_null');
    expect(last?.args.x as number).toBeCloseTo(0.3 + 30 / 320, 5);
    expect(last?.args.y as number).toBeCloseTo(0.5, 5);
    cleanup();
  });
});

describe('parenting inspector', () => {
  it('lists eligible parents, sets and clears the parent, and shows the chain', () => {
    const ops: Op[] = [];
    const project = rigProject();
    const store = storeWith(project, ops);
    render(<Inspector store={store} />);
    const select = screen.getByLabelText('Parent layer') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['', 'clp_null']);
    expect(select.value).toBe('clp_null');
    expect(screen.getByTestId('parent-chain').textContent).toContain('Null · clp_null');
    fireEvent.change(select, { target: { value: '' } });
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_child', parentId: null } });
    cleanup();

    const noParent = rigProject({ childClip: { parentId: null } });
    const store2 = storeWith(noParent, ops);
    render(<Inspector store={store2} />);
    const select2 = screen.getByLabelText('Parent layer') as HTMLSelectElement;
    expect(select2.value).toBe('');
    fireEvent.change(select2, { target: { value: 'clp_null' } });
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_child', parentId: 'clp_null' } });
    cleanup();
  });

  it('shows the null object hint, its children and the transform fields without sound or fades', () => {
    const ops: Op[] = [];
    const project = rigProject();
    const store = storeWith(project, ops, { trackId: 'trk_null', clipId: 'clp_null' });
    render(<Inspector store={store} />);
    expect(screen.getAllByText(/Null object: an invisible controller layer/).length).toBeGreaterThan(0);
    expect(screen.getByTestId('parent-children').textContent).toContain('Drives 1 clip(s)');
    expect(screen.getByTestId('parent-children').textContent).toContain('car.mp4');
    expect(screen.getByLabelText('X')).toBeInTheDocument();
    expect(screen.queryByLabelText('Speed')).toBeNull();
    expect(screen.queryByLabelText('Volume')).toBeNull();
    expect(screen.queryByLabelText('Fade in')).toBeNull();
    expect(screen.getByTestId('inspector-null-motion')).toBeInTheDocument();
    cleanup();
  });

  it('turns an empty clip into a null object and back', () => {
    const ops: Op[] = [];
    const project = makeProject({
      assets: assets(),
      tracks: [makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_empty', assetId: null, start: 0, duration: 2 })] })],
    });
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_empty' });
    render(<Inspector store={store} />);
    fireEvent.click(screen.getByTestId('make-null-object'));
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_empty', nullObject: true } });
    cleanup();

    const withNull = makeProject({
      assets: assets(),
      tracks: [makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_null', assetId: null, nullObject: true, start: 0, duration: 2 })] })],
    });
    const store2 = storeWith(withNull, ops, { trackId: 'trk_v', clipId: 'clp_null' });
    render(<Inspector store={store2} />);
    fireEvent.click(screen.getByTestId('unmake-null-object'));
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_null', nullObject: false } });
    cleanup();
  });
});

describe('parenting timeline badges', () => {
  it('marks the null object, the parented child and the parent source', () => {
    const project = rigProject();
    const layout = timelineLayout(project, {
      pixelsPerSecond: 100,
      scrollLeft: 0,
      width: 800,
      headerWidth: 176,
      rowHeight: 44,
    });
    const nullBox = layout.rows[0]!.clips[0]!;
    const childBox = layout.rows[1]!.clips[0]!;
    expect(nullBox).toMatchObject({ nullObject: true, parent: false, parentSource: true });
    expect(childBox).toMatchObject({ nullObject: false, parent: true, parentSource: false });

    const store = storeWith(project);
    const { container } = render(
      <ClipView
        box={nullBox}
        clip={project.tracks[0]!.clips[0]!}
        track={project.tracks[0]!}
        store={store}
        drag={null}
        down={() => undefined}
        move={() => undefined}
        up={() => undefined}
      />,
    );
    const nullEl = container.querySelector('[data-testid="clip-clp_null"]')!;
    expect(nullEl.getAttribute('data-null')).toBe('true');
    expect(nullEl.getAttribute('data-parent-source')).toBe('true');
    expect(nullEl.querySelector('.clip__badge--null')?.textContent).toBe('N');
    expect(nullEl.querySelector('.clip__label')?.textContent).toBe('Null');
    cleanup();

    const { container: childContainer } = render(
      <ClipView
        box={childBox}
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
    const childEl = childContainer.querySelector('[data-testid="clip-clp_child"]')!;
    expect(childEl.getAttribute('data-parent')).toBe('true');
    expect(childEl.querySelector('.clip__badge--parent')?.textContent).toBe('↳');
  });
});
