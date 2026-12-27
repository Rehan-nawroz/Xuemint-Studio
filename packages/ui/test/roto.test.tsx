// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project, RotoMask } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function mask(overrides: Partial<RotoMask> = {}): RotoMask {
  return {
    shape: 'rect',
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.6, y: 0.6 },
    ],
    feather: 0.04,
    invert: false,
    opacity: 1,
    mode: 'paint',
    color: '#ff0000',
    blurRadius: 12,
    inpaintRadius: 0.1,
    keyframes: [],
    ...overrides,
  };
}

function projectWith(masks: RotoMask[], options: { locked?: boolean } = {}): Project {
  return makeProject({
    tracks: [makeTrack({ locked: options.locked ?? false, clips: [makeClip({ id: 'clp_a', mask: masks })] })],
  });
}

function storeWith(project: Project, ops: Op[] = [], playhead = 0.5) {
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
  store.setState({ status: 'ready', project, playhead, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
  return store;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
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

function mockOverlay(overlay: HTMLElement): void {
  Object.defineProperty(overlay, 'offsetWidth', { configurable: true, value: 320 });
  Object.defineProperty(overlay, 'offsetHeight', { configurable: true, value: 180 });
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 320, 180));
}

describe('roto stage overlay', () => {
  it('draws rect, ellipse and polygon outlines with handles and polygon midpoints', () => {
    const project = projectWith([
      mask(),
      mask({ shape: 'ellipse', points: [{ x: 0.5, y: 0.3 }, { x: 0.9, y: 0.7 }], mode: 'hide', invert: true }),
      mask({
        shape: 'polygon',
        points: [{ x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }, { x: 0.5, y: 0.8 }, { x: 0.2, y: 0.5 }],
        mode: 'blur',
      }),
    ]);
    render(<Stage store={storeWith(project)} />);
    const overlay = screen.getByTestId('stage-roto');
    const outlines = overlay.querySelectorAll('.stage__roto-shape');
    expect(outlines).toHaveLength(3);
    expect(outlines[0]!.tagName).toBe('rect');
    expect(outlines[0]).toHaveAttribute('x', '0.2');
    expect(Number(outlines[0]!.getAttribute('width'))).toBeCloseTo(0.4, 6);
    expect(outlines[1]!.tagName).toBe('ellipse');
    expect(outlines[1]).toHaveAttribute('cx', '0.7');
    expect(Number(outlines[1]!.getAttribute('ry'))).toBeCloseTo(0.2, 6);
    expect(outlines[2]!.tagName).toBe('polygon');
    expect(outlines[2]).toHaveAttribute('points', '0.5,0.2 0.8,0.5 0.5,0.8 0.2,0.5');

    const points = overlay.querySelectorAll<HTMLButtonElement>('.stage__roto-point');
    expect(points).toHaveLength(8);
    expect(points[0]).toHaveAttribute('data-shape-kind', 'rect');
    expect(points[0]).toHaveAttribute('data-shape-mode', 'paint');
    expect(points[0]).toHaveStyle({ left: '20%', top: '20%' });
    expect(points[2]).toHaveAttribute('data-shape-kind', 'ellipse');
    expect(points[2]).toHaveClass('stage__roto-point--corner');
    expect(points[4]).toHaveAttribute('data-shape-kind', 'polygon');
    expect(overlay.querySelectorAll('.stage__roto-mid')).toHaveLength(4);
  });

  it('hides the overlay when nothing is selected or the track is locked', () => {
    const project = projectWith([mask()]);
    const store = storeWith(project);
    store.setState({ selection: null });
    render(<Stage store={store} />);
    expect(screen.queryByTestId('stage-roto')).not.toBeInTheDocument();
    cleanup();

    const locked = storeWith(projectWith([mask()], { locked: true }));
    render(<Stage store={locked} />);
    const points = screen.getByTestId('stage-roto').querySelectorAll<HTMLButtonElement>('.stage__roto-point');
    expect(points[0]).toBeDisabled();
  });

  it('drags a handle and commits one clip.update with the moved point', () => {
    const ops: Op[] = [];
    render(<Stage store={storeWith(projectWith([mask()]), ops)} />);
    const overlay = screen.getByTestId('stage-roto');
    mockOverlay(overlay);
    const handle = overlay.querySelector<HTMLButtonElement>('[data-point-index="0"]')!;
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 84, clientY: 56, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 160, clientY: 90 });
    expect(ops).toHaveLength(0);
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 160, clientY: 90 });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        mask: [mask({ points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }] })],
      },
    });
  });

  it('clamps a dragged point to the clip box and keeps a rect at its minimum size', () => {
    const ops: Op[] = [];
    render(<Stage store={storeWith(projectWith([mask()]), ops)} />);
    const overlay = screen.getByTestId('stage-roto');
    mockOverlay(overlay);
    const handle = overlay.querySelector<HTMLButtonElement>('[data-point-index="0"]')!;
    fireEvent.pointerDown(handle, { pointerId: 2, clientX: 84, clientY: 56, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: -100, clientY: 400 });
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: -100, clientY: 400 });
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', mask: [mask({ points: [{ x: 0, y: 1 }, { x: 0.6, y: 0.6 }] })] },
    });
  });

  it('writes a keyframe at the playhead when dragging a keyed shape', () => {
    const ops: Op[] = [];
    const keyed = mask({
      keyframes: [
        { at: 0, points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.6 }], ease: 'linear' },
        { at: 1.5, points: [{ x: 0.3, y: 0.3 }, { x: 0.6, y: 0.6 }], ease: 'linear' },
      ],
    });
    render(<Stage store={storeWith(projectWith([keyed]), ops, 1.0)} />);
    const overlay = screen.getByTestId('stage-roto');
    mockOverlay(overlay);
    const handle = overlay.querySelector<HTMLButtonElement>('[data-point-index="0"]')!;
    /* At t = 1.0 the keyed shape is two thirds of the way from 0.1 to 0.3 (about 0.2333). */
    expect(handle.style.left).toMatch(/^23\.33/);
    expect(handle.style.top).toMatch(/^23\.33/);
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 64, clientY: 54, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 160, clientY: 90 });
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 160, clientY: 90 });
    const sent = ops.at(-1) as Op;
    const next = (sent.args.mask as RotoMask[])[0]!;
    expect(next.keyframes).toHaveLength(3);
    expect(next.keyframes.map((key) => key.at)).toEqual([0, 1, 1.5]);
    expect(next.keyframes[1]).toEqual({
      at: 1,
      points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }],
      ease: 'linear',
    });
  });

  it('replaces the key at the playhead instead of adding a duplicate', () => {
    const ops: Op[] = [];
    const keyed = mask({
      keyframes: [{ at: 0.5, points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.6 }], ease: 'linear' }],
    });
    render(<Stage store={storeWith(projectWith([keyed]), ops, 0.5)} />);
    const overlay = screen.getByTestId('stage-roto');
    mockOverlay(overlay);
    const handle = overlay.querySelector<HTMLButtonElement>('[data-point-index="0"]')!;
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: 32, clientY: 18, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 160, clientY: 90 });
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: 160, clientY: 90 });
    const next = ((ops.at(-1) as Op).args.mask as RotoMask[])[0]!;
    expect(next.keyframes).toEqual([
      { at: 0.5, points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }], ease: 'linear' },
    ]);
  });

  it('inserts a polygon midpoint into the base shape and every keyframe', () => {
    const ops: Op[] = [];
    const polygon = mask({
      shape: 'polygon',
      points: [{ x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }, { x: 0.5, y: 0.8 }, { x: 0.2, y: 0.5 }],
      keyframes: [
        {
          at: 0,
          points: [{ x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }, { x: 0.5, y: 0.8 }, { x: 0.2, y: 0.5 }],
          ease: 'linear',
        },
      ],
    });
    render(<Stage store={storeWith(projectWith([polygon]), ops)} />);
    const overlay = screen.getByTestId('stage-roto');
    mockOverlay(overlay);
    fireEvent.click(overlay.querySelector<HTMLButtonElement>('[data-mid-index="0"]')!);
    const next = ((ops.at(-1) as Op).args.mask as RotoMask[])[0]!;
    expect(next.points).toEqual([
      { x: 0.5, y: 0.2 },
      { x: 0.65, y: 0.35 },
      { x: 0.8, y: 0.5 },
      { x: 0.5, y: 0.8 },
      { x: 0.2, y: 0.5 },
    ]);
    expect(next.keyframes[0]!.points).toEqual(next.points);
  });
});

function fakeClient(initial: Project) {
  const ops: Op[] = [];
  const client = {
    get: async () => ({ project: initial, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: Op[] }).ops);
      return { project: initial, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops };
}

function renderInspector(project: Project, playhead = 0) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, playhead, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
  render(<Inspector store={store} />);
  return fake;
}

describe('roto inspector section', () => {
  it('adds rect, ellipse and polygon shapes with paint defaults', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', mask: [] })] })] }));
    const section = screen.getByRole('region', { name: 'Mask / rotoscoping' });
    await user.click(within(section).getByRole('button', { name: 'Add Rectangle' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        mask: [
          {
            shape: 'rect',
            points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }],
            feather: 0.04,
            invert: false,
            opacity: 1,
            mode: 'paint',
            color: '#ffcc00',
            blurRadius: 12,
            inpaintRadius: 0.1,
            keyframes: [],
          },
        ],
      },
    });

    const ellipse = within(section).getByRole('button', { name: 'Add Ellipse' });
    await user.click(ellipse);
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([
      expect.objectContaining({ shape: 'ellipse', points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }] }),
    ]);

    await user.click(within(section).getByRole('button', { name: 'Add Polygon' }));
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([
      expect.objectContaining({
        shape: 'polygon',
        points: [{ x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }, { x: 0.5, y: 0.8 }, { x: 0.2, y: 0.5 }],
      }),
    ]);
  });

  it('edits shape kind, mode, feather, opacity, colour, blur radius, invert and removes', async () => {
    const user = userEvent.setup();
    const paint = mask();
    const fake = renderInspector(projectWith([paint]));
    const section = screen.getByRole('region', { name: 'Mask / rotoscoping' });
    const item = section.querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(item).getByLabelText('Paint colour')).not.toBeDisabled();
    expect(within(item).getByLabelText('Blur radius')).toBeDisabled();

    await user.selectOptions(within(item).getByLabelText('Mode 1'), 'blur');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', mask: [{ ...paint, mode: 'blur' }] } });

    const feather = within(item).getByLabelText('Feather');
    await user.clear(feather);
    await user.type(feather, '0.2{Enter}');
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([{ ...paint, feather: 0.2 }]);

    const opacity = within(item).getByLabelText('Opacity');
    await user.clear(opacity);
    await user.type(opacity, '0.5{Enter}');
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([{ ...paint, opacity: 0.5 }]);

    await user.click(within(item).getByLabelText('Invert mask'));
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([{ ...paint, invert: true }]);

    const colour = within(item).getByLabelText('Paint colour');
    fireEvent.change(colour, { target: { value: '#00FF00' } });
    fireEvent.blur(colour);
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([{ ...paint, color: '#00ff00' }]);

    await user.selectOptions(within(item).getByLabelText('Shape 1'), 'polygon');
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([
      {
        ...paint,
        shape: 'polygon',
        points: [{ x: 0.5, y: 0.2 }, { x: 0.8, y: 0.5 }, { x: 0.5, y: 0.8 }, { x: 0.2, y: 0.5 }],
        keyframes: [],
      },
    ]);

    await user.click(within(item).getByRole('button', { name: 'Remove 1' }));
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', mask: [] } });

    cleanup();
    const blur = mask({ mode: 'blur', blurRadius: 20 });
    const blurFake = renderInspector(projectWith([blur]));
    const blurItem = screen.getByRole('region', { name: 'Mask / rotoscoping' }).querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(blurItem).getByLabelText('Paint colour')).toBeDisabled();
    const radius = within(blurItem).getByLabelText('Blur radius');
    expect(radius).not.toBeDisabled();
    await user.clear(radius);
    await user.type(radius, '250{Enter}');
    expect((blurFake.ops.at(-1) as Op).args.mask).toEqual([{ ...blur, blurRadius: 100 }]);
  });

  it('switches a shape to content-aware fill and edits the inpaint radius', async () => {
    const user = userEvent.setup();
    const paint = mask();
    const fake = renderInspector(projectWith([paint]));
    const item = screen.getByRole('region', { name: 'Mask / rotoscoping' }).querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(item).getByLabelText('Inpaint radius')).toBeDisabled();
    await user.selectOptions(within(item).getByLabelText('Mode 1'), 'inpaint');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', mask: [{ ...paint, mode: 'inpaint' }] } });
    cleanup();
    const inpaint = mask({ mode: 'inpaint', inpaintRadius: 0.2 });
    const inpaintFake = renderInspector(projectWith([inpaint]));
    const inpaintItem = screen.getByRole('region', { name: 'Mask / rotoscoping' }).querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(inpaintItem).getByLabelText('Blur radius')).toBeDisabled();
    const radius = within(inpaintItem).getByLabelText('Inpaint radius');
    expect(radius).not.toBeDisabled();
    await user.clear(radius);
    await user.type(radius, '0.9{Enter}');
    expect((inpaintFake.ops.at(-1) as Op).args.mask).toEqual([{ ...inpaint, inpaintRadius: 0.5 }]);
  });

  it('keys the shape at the playhead, tracks one second forward and clears keys', async () => {
    const user = userEvent.setup();
    const shape = mask();
    const fake = renderInspector(projectWith([shape]), 0.75);
    const item = screen.getByRole('region', { name: 'Mask / rotoscoping' }).querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(item).getByText('Keys 0')).toBeInTheDocument();

    await user.click(within(item).getByRole('button', { name: 'Key here' }));
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([
      {
        ...shape,
        keyframes: [{ at: 0.75, points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }], feather: 0.04, ease: 'linear' }],
      },
    ]);

    await user.click(within(item).getByRole('button', { name: 'Track 1s' }));
    expect((fake.ops.at(-1) as Op).args.mask).toEqual([
      {
        ...shape,
        keyframes: [
          { at: 0.75, points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }], feather: 0.04, ease: 'linear' },
          { at: 1.75, points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }], feather: 0.04, ease: 'linear' },
        ],
      },
    ]);

    cleanup();
    const keyed = mask({
      keyframes: [
        { at: 0, points: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.6 }], ease: 'linear' },
        { at: 1, points: [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }], ease: 'linear' },
      ],
    });
    const clearing = renderInspector(projectWith([keyed]));
    const clearItem = screen.getByRole('region', { name: 'Mask / rotoscoping' }).querySelector('[data-roto-index="0"]') as HTMLElement;
    expect(within(clearItem).getByText('Keys 2')).toBeInTheDocument();
    await user.click(within(clearItem).getByRole('button', { name: 'Clear keys' }));
    expect((clearing.ops.at(-1) as Op).args.mask).toEqual([{ ...keyed, keyframes: [] }]);
  });

  it('disables every roto control while the track is locked', () => {
    renderInspector(projectWith([mask()], { locked: true }));
    const section = screen.getByRole('region', { name: 'Mask / rotoscoping' });
    const item = section.querySelector('[data-roto-index="0"]') as HTMLElement;
    for (const label of ['Shape 1', 'Mode 1', 'Feather', 'Opacity', 'Invert mask', 'Paint colour']) {
      expect(within(item).getByLabelText(label)).toBeDisabled();
    }
    expect(within(item).getByRole('button', { name: 'Key here' })).toBeDisabled();
    expect(within(item).getByRole('button', { name: 'Track 1s' })).toBeDisabled();
    expect(within(item).getByRole('button', { name: 'Remove 1' })).toBeDisabled();
    expect(within(section).getByRole('button', { name: 'Add Rectangle' })).toBeDisabled();
  });
});
