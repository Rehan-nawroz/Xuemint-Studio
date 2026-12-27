// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { Stage } from '../src/preview/Stage.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack, projectWithCaption } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function storeWith(project = projectWithCaption(), ops: Op[] = []) {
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
  store.setState({ status: 'ready', project, playhead: 0.5 });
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

describe('Stage', () => {
  it('renders one video element per visible clip and the caption text', () => {
    render(<Stage store={storeWith(projectWithCaption())} />);
    expect(screen.getAllByTestId('stage-video')).toHaveLength(1);
    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-keyed')).not.toBeInTheDocument();
  });

  it('hides the media element behind a colour-key canvas while the key is set', () => {
    const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ selective: key })] })],
    });
    render(<Stage store={storeWith(project)} />);
    const video = screen.getByTestId('stage-video');
    expect(video).toHaveStyle({ visibility: 'hidden' });
    expect(screen.getByTestId('stage-keyed')).toBeInTheDocument();
    cleanup();
    /* A clip without a key still renders its media directly. */
    render(<Stage store={storeWith()} />);
    expect(screen.getAllByTestId('stage-video').at(-1)).not.toHaveStyle({ visibility: 'hidden' });
    expect(screen.queryByTestId('stage-keyed')).not.toBeInTheDocument();
  });

  it('keeps every clip mounted across a cut so playback never waits on a cold video', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [makeClip({ id: 'clp_a', start: 0, duration: 2 }), makeClip({ id: 'clp_b', start: 2, duration: 2, in: 2 })],
        }),
      ],
    });
    const store = storeWith(project);
    render(<Stage store={store} />);
    const [first, second] = screen.getAllByTestId('stage-video');
    expect(first).toBeVisible();
    expect(second).not.toBeVisible();

    act(() => store.setState({ playhead: 3 }));
    const [stillFirst, stillSecond] = screen.getAllByTestId('stage-video');
    /* The very same elements: crossing the cut mounts nothing. */
    expect(stillFirst).toBe(first);
    expect(stillSecond).toBe(second);
    expect(stillFirst).not.toBeVisible();
    expect(stillSecond).toBeVisible();
  });

  it('shows the film\u2019s last frame when stopped at the very end', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 0, duration: 4 })] })] });
    const store = storeWith(project);
    render(<Stage store={store} />);
    act(() => store.setState({ playhead: 4 }));
    expect(screen.getByTestId('stage-video')).toBeVisible();
  });


  it('plays every active sound-only clip together', async () => {
    const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
    const project = makeProject({
      assets: [sound, { ...sound, id: 'ast_b' }],
      tracks: [
        makeTrack({ id: 'trk_a1', kind: 'audio', clips: [makeClip({ id: 'clp_l', assetId: 'ast_a', volume: 0.4 })] }),
        makeTrack({ id: 'trk_a2', kind: 'audio', clips: [makeClip({ id: 'clp_r', assetId: 'ast_b' })] }),
      ],
    });
    const store = storeWith(project);
    render(<Stage store={store} />);
    const elements = screen.getAllByTestId('stage-audio');
    expect(elements).toHaveLength(2);
    expect(elements[0]).toHaveProperty('volume', 0.4);

    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    act(() => store.setState({ playing: true }));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    play.mockRestore();
  });

  it('clips the fitted picture to the kept crop and flips the picture itself', () => {
    const project = projectWithCaption();
    const clip = project.tracks[0]!.clips[0]!;
    clip.crop = { left: 0.1, top: 0.2, right: 0.3, bottom: 0.4 };
    clip.flipH = true;
    clip.brightness = 0.2;
    render(<Stage store={storeWith(project)} />);
    const video = screen.getByTestId('stage-video');
    expect(video.closest('.stage__visual')).toHaveStyle({ clipPath: 'inset(20% 30% 40% 10%)' });
    expect(video).toHaveStyle({ filter: 'brightness(1.2)', transform: 'scale(-1, 1)' });
  });

  it('previews VFX stacks with their filter, tint, letterbox and mirror transform', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              id: 'clp_vfx',
              effects: [
                { id: 'mirror-h', strength: 1 },
                { id: 'cinema-scope', strength: 1 },
              ],
            }),
          ],
        }),
      ],
    });
    render(<Stage store={storeWith(project)} />);
    const video = screen.getByTestId('stage-video');
    expect(video.closest('.stage__visual')).toHaveStyle({ transform: 'scaleX(-1)' });
    expect(screen.getByText((_, element) => element?.classList.contains('stage__vfx-bar--top') ?? false)).toHaveStyle({
      height: '12%',
    });
    cleanup();
    const plain = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ id: 'clp_vfx', effects: [{ id: 'duotone-cyber', strength: 1 }] })] })],
    });
    render(<Stage store={storeWith(plain)} />);
    const tint = document.querySelector('.stage__vfx-tint') as HTMLElement;
    expect(tint.style.background).toContain('linear-gradient');
    expect(tint.style.opacity).toBe('0.58');
    expect(tint.style.mixBlendMode).toBe('color');
  });
  it('draws frame bars over the picture inside its layer and leaves neutral clips clean', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ bars: { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' } })] })],
    });
    render(<Stage store={storeWith(project)} />);
    const bars = screen.getByTestId('stage-bars');
    expect(bars).toHaveAttribute('data-color', '#ffffff');
    expect(bars.style.getPropertyValue('--bar-color')).toBe('#ffffff');
    expect(bars.querySelector('[data-edge="top"]')).toHaveStyle({ height: '12%', top: '0px' });
    expect(bars.querySelector('[data-edge="bottom"]')).toHaveStyle({ height: '12%', bottom: '0px' });
    expect(bars.querySelector('[data-edge="left"]')).toBeNull();
    expect(bars.querySelector('[data-edge="right"]')).toBeNull();
    const layer = screen.getByTestId('stage-video').closest('.stage__layer');
    expect(layer?.contains(bars)).toBe(true);
    /* The bars sit after the picture inside the layer, so they cover its edges. */
    expect(layer?.lastElementChild).toBe(bars);

    cleanup();
    render(<Stage store={storeWith()} />);
    expect(screen.queryByTestId('stage-bars')).not.toBeInTheDocument();
  });

  it('draws rectangular masks over the picture and shares one pixelate filter per block size', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              masks: [
                { x: 0.1, y: 0.6, width: 0.4, height: 0.2, mode: 'paint', color: '#ff0000', strength: 12 },
                { x: 0.5, y: 0.1, width: 0.3, height: 0.3, mode: 'blur', color: '#000000', strength: 24 },
                { x: 0.05, y: 0.05, width: 0.2, height: 0.2, mode: 'pixelate', color: '#000000', strength: 20 },
                { x: 0.7, y: 0.6, width: 0.2, height: 0.2, mode: 'pixelate', color: '#000000', strength: 20 },
              ],
            }),
          ],
        }),
      ],
    });
    render(<Stage store={storeWith(project)} />);
    const overlay = screen.getByTestId('stage-masks');
    const masks = overlay.querySelectorAll<HTMLElement>('[data-mask-mode]');
    expect(masks).toHaveLength(4);
    /* 320-wide canvas: paint 12px strength scales to 3.56px; blur sigma 24 -> 7.11px; pixelate block 6. */
    expect(masks[0]).toHaveStyle({ left: '10%', top: '60%', width: '40%', height: '20%', background: '#ff0000' });
    expect(masks[1]!.style.backdropFilter).toBe('blur(3.55556px)');
    expect(masks[2]!.style.backdropFilter).toBe('url("#xuemint-pixelate-6")');
    expect(masks[3]!.style.backdropFilter).toBe('url("#xuemint-pixelate-6")');
    expect(document.querySelectorAll('#xuemint-pixelate-6')).toHaveLength(1);
    const layer = screen.getByTestId('stage-video').closest('.stage__layer');
    expect(layer?.contains(overlay)).toBe(true);

    cleanup();
    render(<Stage store={storeWith()} />);
    expect(screen.queryByTestId('stage-masks')).not.toBeInTheDocument();
    expect(document.querySelector('#xuemint-pixelate-6')).toBeNull();
  });

  it('draws a free text layer with its own look, scale and rotation', () => {
    const project = projectWithCaption();
    const clip = project.tracks[1]!.clips[0]!;
    clip.text = { ...clip.text!, x: 0.25, y: 0.75, fontFamily: 'Georgia', fontSize: 72, bold: true, uppercase: true };
    clip.scale = 2;
    clip.rotation = 15;
    clip.opacity = 0.8;
    render(<Stage store={storeWith(project)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });
    expect(text).toHaveStyle({
      fontFamily: 'Georgia',
      fontSize: '144px',
      fontWeight: '800',
      textTransform: 'uppercase',
      opacity: '0.8',
    });
    expect(text.parentElement).toHaveClass('stage-captions__cue--free');
    expect(text.parentElement?.style.left).toBe('25%');
    expect(text.parentElement?.style.top).toBe('75%');
    expect(text.style.transform).toContain('rotate(15deg)');
  });

  it('pads a text box with its own padding and keeps the box colour', () => {
    const project = projectWithCaption();
    project.tracks[1]!.clips[0]!.text = {
      ...project.tracks[1]!.clips[0]!.text!,
      box: true,
      boxPadding: 24,
      boxColor: '#101010',
      boxOpacity: 0.5,
    };
    render(<Stage store={storeWith(project)} />);
    expect(screen.getByRole('button', { name: 'Text: Hello' })).toHaveStyle({
      padding: '24px',
      backgroundColor: 'rgba(16, 16, 16, 0.5)',
    });
  });

  it('draws no caption for a hidden track', () => {
    render(<Stage store={storeWith(projectWithCaption({ hidden: true }))} />);
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
  });

  it('selects a text layer by clicking it in the preview', () => {
    const store = storeWith();
    render(<Stage store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Text: Hello' }));
    expect(store.getState().selection).toEqual({ trackId: 'trk_cap', clipId: 'clp_c' });
    expect(screen.getByRole('button', { name: 'Text: Hello' })).toHaveAttribute('aria-current', 'true');
  });

  it('drags from the pointer-down position and locks an axis with Shift', () => {
    render(<Stage store={storeWith()} />);
    const layer = screen.getByTestId('stage-video').closest('.stage__layer');
    if (layer === null) throw new Error('The stage layer is missing');
    expect(layer).toHaveStyle({ left: '0px', top: '0px' });

    fireEvent.pointerDown(layer, { pointerId: 1, clientX: 50, clientY: 50, button: 0 });
    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 90, clientY: 70 });
    expect(layer).toHaveStyle({ left: '40px', top: '20px' });

    fireEvent.pointerMove(layer, { pointerId: 1, clientX: 130, clientY: 90, shiftKey: true });
    expect(layer).toHaveStyle({ left: '80px', top: '0px' });
  });

  it('turns a running-position caption into a free layer when dragged', async () => {
    const project = projectWithCaption();
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });
    const stage = text.closest('.stage-captions');
    if (!(stage instanceof HTMLElement)) throw new Error('The caption stage is missing');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 320, 180));
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(rect(100, 70, 120, 40));

    fireEvent.pointerDown(text, { pointerId: 7, clientX: 160, clientY: 90, button: 0 });
    expect(text.parentElement).toHaveClass('stage-captions__cue--free');

    fireEvent.pointerMove(text, { pointerId: 7, clientX: 192, clientY: 108 });
    expect(text.parentElement?.style.left).toBe('60%');
    expect(text.parentElement?.style.top).toBe('60%');

    fireEvent.pointerUp(text, { pointerId: 7, clientX: 192, clientY: 108 });
    await waitFor(() => expect(ops.at(-1)?.op).toBe('clip.setText'));
    const args = ops.at(-1)!.args as { clipId: string; value: string; x: number; y: number };
    expect(args.clipId).toBe('clp_c');
    expect(args.value).toBe('Hello');
    expect(args.x).toBeCloseTo(0.6, 5);
    expect(args.y).toBeCloseTo(0.6, 5);
  });

  it('snaps a dragged caption to the frame centre and shows the guides', () => {
    const project = projectWithCaption();
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });
    const stage = text.closest('.stage-captions');
    if (!(stage instanceof HTMLElement)) throw new Error('The caption stage is missing');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 320, 180));
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(rect(100, 70, 120, 40));

    fireEvent.pointerDown(text, { pointerId: 10, clientX: 160, clientY: 90, button: 0 });
    fireEvent.pointerMove(text, { pointerId: 10, clientX: 155, clientY: 88 });
    expect(text.parentElement?.style.left).toBe('50%');
    expect(text.parentElement?.style.top).toBe('50%');
    expect(document.querySelectorAll('.stage-captions__guide')).toHaveLength(2);

    fireEvent.pointerMove(text, { pointerId: 10, clientX: 200, clientY: 120 });
    expect(text.parentElement?.style.left).toBe('62.5%');
    expect(document.querySelectorAll('.stage-captions__guide')).toHaveLength(0);
  });

  it('drags a freely placed caption by its saved anchor', async () => {
    const project = projectWithCaption();
    const clip = project.tracks[1]!.clips[0]!;
    clip.text = { ...clip.text!, x: 0.25, y: 0.75 };
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });

    fireEvent.pointerDown(text, { pointerId: 8, clientX: 80, clientY: 135, button: 0 });
    fireEvent.pointerMove(text, { pointerId: 8, clientX: 112, clientY: 153 });
    expect(text.parentElement?.style.left).toBe('35%');
    expect(text.parentElement?.style.top).toBe('85%');

    fireEvent.pointerUp(text, { pointerId: 8, clientX: 112, clientY: 153 });
    await waitFor(() => expect(ops.at(-1)?.op).toBe('clip.setText'));
    const args = ops.at(-1)!.args as { x: number; y: number };
    expect(args.x).toBeCloseTo(0.35, 5);
    expect(args.y).toBeCloseTo(0.85, 5);
  });

  it('leaves text on a locked track in place', () => {
    const project = projectWithCaption();
    project.tracks[1]!.locked = true;
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    const text = screen.getByRole('button', { name: 'Text: Hello' });

    fireEvent.pointerDown(text, { pointerId: 9, clientX: 160, clientY: 90, button: 0 });
    fireEvent.pointerMove(text, { pointerId: 9, clientX: 192, clientY: 108 });
    fireEvent.pointerUp(text, { pointerId: 9, clientX: 192, clientY: 108 });
    expect(text).not.toHaveAttribute('data-draggable');
    expect(ops).toEqual([]);
  });

  it('shows corner grips and a rotate grip on the selected text', () => {
    render(<Stage store={storeWith()} />);
    expect(document.querySelectorAll('.stage-captions__handle')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Text: Hello' }));

    expect(document.querySelectorAll('.stage-captions__handle')).toHaveLength(5);
    expect(document.querySelector('.stage-captions__handle--rotate')).not.toBeNull();
    expect(document.querySelectorAll('.stage-captions__handle--nw, .stage-captions__handle--ne, .stage-captions__handle--sw, .stage-captions__handle--se')).toHaveLength(4);
  });

  it('resizes the selected text from a corner grip', async () => {
    const project = projectWithCaption();
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Text: Hello' }));

    const text = screen.getByRole('button', { name: 'Text: Hello' });
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(rect(100, 60, 120, 40));
    Object.defineProperty(text, 'offsetWidth', { configurable: true, value: 120 });
    Object.defineProperty(text, 'offsetHeight', { configurable: true, value: 40 });

    const grip = document.querySelector<HTMLElement>('.stage-captions__handle--se');
    if (grip === null) throw new Error('The resize grip is missing');
    fireEvent.pointerDown(grip, { pointerId: 21, clientX: 220, clientY: 100, button: 0 });
    fireEvent.pointerMove(grip, { pointerId: 21, clientX: 260, clientY: 100 });
    fireEvent.pointerUp(grip, { pointerId: 21, clientX: 260, clientY: 100 });

    await waitFor(() => expect(ops.at(-1)?.op).toBe('clip.update'));
    const args = ops.at(-1)!.args as { clipId: string; scale: number; rotation: number };
    expect(args.clipId).toBe('clp_c');
    expect(args.rotation).toBe(0);
    expect(args.scale).toBeGreaterThan(1.5);
  });

  it('rotates the selected text from the top grip', async () => {
    const project = projectWithCaption();
    const ops: Op[] = [];
    render(<Stage store={storeWith(project, ops)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Text: Hello' }));

    const text = screen.getByRole('button', { name: 'Text: Hello' });
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(rect(100, 60, 120, 40));
    Object.defineProperty(text, 'offsetWidth', { configurable: true, value: 120 });
    Object.defineProperty(text, 'offsetHeight', { configurable: true, value: 40 });

    const grip = document.querySelector<HTMLElement>('.stage-captions__handle--rotate');
    if (grip === null) throw new Error('The rotate grip is missing');
    fireEvent.pointerDown(grip, { pointerId: 22, clientX: 160, clientY: 74, button: 0 });
    fireEvent.pointerMove(grip, { pointerId: 22, clientX: 186, clientY: 100 });
    fireEvent.pointerUp(grip, { pointerId: 22, clientX: 186, clientY: 100 });

    await waitFor(() => expect(ops.at(-1)?.op).toBe('clip.update'));
    const args = ops.at(-1)!.args as { clipId: string; rotation: number };
    expect(args.clipId).toBe('clp_c');
    expect(args.rotation).toBeCloseTo(90, 0);
  });

  it('draws above-text layers after the captions and ordinary layers before them', () => {
    const base = projectWithCaption();
    const project = makeProject({
      tracks: [
        ...base.tracks.filter((track) => track.kind === 'video'),
        { id: 'trk_v2', kind: 'video', clips: [makeClip({ id: 'clp_over', aboveText: true })] },
        ...base.tracks.filter((track) => track.kind === 'caption'),
      ] as typeof base.tracks,
    });
    const { container } = render(<Stage store={storeWith(project)} />);
    const stage = container.querySelector('.stage__canvas')!;
    const children = Array.from(stage.children);
    const under = stage.querySelector('.stage__layer[data-clip-id="clp_a"]')!;
    const captions = stage.querySelector('.stage-captions')!;
    const over = stage.querySelector('.stage__layer[data-clip-id="clp_over"]')!;
    expect(under).toBeTruthy();
    expect(captions).toBeTruthy();
    expect(over).toBeTruthy();
    expect(children.indexOf(under)).toBeLessThan(children.indexOf(captions));
    expect(children.indexOf(captions)).toBeLessThan(children.indexOf(over));
    expect(children.indexOf(over)).toBe(children.length - 1);
  });

  it('injects an @font-face rule for each bundled project font', () => {
    const project = projectWithCaption();
    project.fonts = [
      { id: 'fnt_a', family: 'Zmpct', path: 'fonts/fnt_a.ttf', sha256: 'abc', axes: [] },
      { id: 'fnt_b', family: 'Qiwo', path: 'fonts/fnt_b.otf', sha256: 'def', axes: [] },
    ];
    const { unmount } = render(<Stage store={storeWith(project)} dir="trip" />);
    const style = document.head.querySelector('style[data-xuemint-fonts]');
    expect(style?.textContent).toContain('font-family:"Zmpct"');
    expect(style?.textContent).toContain('api/projects/trip/fonts/fnt_a');
    expect(style?.textContent).toContain('format("truetype")');
    expect(style?.textContent).toContain('font-family:"Qiwo"');
    expect(style?.textContent).toContain('format("opentype")');
    unmount();
    expect(document.head.querySelector('style[data-xuemint-fonts]')).toBeNull();
  });

  it('renders inline runs, a gradient fill and word reveal on the captions', () => {
    const project = projectWithCaption({
      text: 'One two',
      style: { fill: 'gradient', fillColor2: '#00FF00', reveal: 'words', revealInterval: 0.2 },
    });
    project.tracks[1]!.clips[0]!.text!.runs = [{ start: 0, end: 3, bold: true, color: '#FF0000' }];
    render(<Stage store={storeWith(project)} />);
    const text = document.querySelector<HTMLElement>('.stage-captions__text')!;
    expect(text.style.backgroundImage).toContain('linear-gradient(180deg');
    expect(text.style.backgroundImage).toContain('rgb(0, 255, 0)');
    expect(text.style.color).toBe('transparent');
    const chunks = Array.from(document.querySelectorAll<HTMLElement>('[data-chunk]'));
    expect(chunks.length).toBeGreaterThan(1);
    const first = chunks[0]!;
    expect(first.textContent).toBe('One');
    expect(first.style.fontWeight).toBe('800');
    expect(first.style.color).toBe('rgb(255, 0, 0)');
  });

  it('lays curved text out glyph by glyph along the arc', () => {
    const project = projectWithCaption({
      text: 'ARC',
      style: { curve: 60, fontSize: 40, fill: 'gradient', fillColor2: '#000000', fillAngle: 90 },
    });
    render(<Stage store={storeWith(project)} />);
    const cue = document.querySelector<HTMLElement>('.stage-captions__cue--curve')!;
    expect(cue).toBeTruthy();
    expect(cue.style.width).toBe('0px');
    const glyphs = Array.from(document.querySelectorAll<HTMLElement>('[data-curve-char]'));
    expect(glyphs.map((glyph) => glyph.textContent)).toEqual(['A', 'R', 'C']);
    expect(glyphs[0]!.style.transform).toContain('translate(-50%, -50%)');
    expect(glyphs[0]!.style.transform).toContain('rotate(-20deg)');
    expect(glyphs[1]!.style.transform).not.toContain('rotate(');
    expect(glyphs[2]!.style.transform).toContain('rotate(20deg)');
    // Gradient curved text blends per glyph along the fill angle, so the ends differ.
    expect(glyphs[0]!.style.color).not.toBe(glyphs[2]!.style.color);
    expect(document.querySelector('[data-chunk]')).toBeNull();

    cleanup();
    render(<Stage store={storeWith(projectWithCaption({ text: 'ARC', style: { curve: 0 } }))} />);
    expect(document.querySelector('.stage-captions__cue--curve')).toBeNull();
  });

  it('reflects flip and wipe in the line transform and clip path', () => {
    const flipProject = projectWithCaption({ text: 'FLIP' });
    const flipClip = flipProject.tracks[1]!.clips[0]!;
    flipClip.duration = 3;
    flipClip.text = { ...flipClip.text!, animation: 'flip' };
    const flipStore = storeWith(flipProject);
    flipStore.setState({ playhead: 0.1 });
    render(<Stage store={flipStore} />);
    const flipText = document.querySelector<HTMLElement>('.stage-captions__text')!;
    expect(flipText.style.transform).toContain('perspective(900px)');
    expect(flipText.style.transform).toContain('rotateY(70deg)');

    cleanup();
    const wipeProject = projectWithCaption({ text: 'WIPE' });
    const wipeClip = wipeProject.tracks[1]!.clips[0]!;
    wipeClip.duration = 3;
    wipeClip.text = { ...wipeClip.text!, animation: 'wipe' };
    const wipeStore = storeWith(wipeProject);
    wipeStore.setState({ playhead: 0.225 });
    render(<Stage store={wipeStore} />);
    expect(document.querySelector<HTMLElement>('.stage-captions__text')!.style.clipPath).toBe(
      'inset(0px 50% 0px 0px)',
    );
  });

  it('steps a glitch entrance through its shared jitter offsets', () => {
    const project = projectWithCaption({ text: 'GLITCH' });
    const clip = project.tracks[1]!.clips[0]!;
    clip.duration = 3;
    clip.text = { ...clip.text!, animation: 'glitch' };
    const store = storeWith(project);
    store.setState({ playhead: 0.01 });
    render(<Stage store={store} />);
    const text = document.querySelector<HTMLElement>('.stage-captions__text')!;
    expect(Number(text.style.opacity)).toBeCloseTo(0.3);
    act(() => store.setState({ playhead: 0.4 }));
    const settled = document.querySelector<HTMLElement>('.stage-captions__text')!;
    expect(Number(settled.style.opacity)).toBe(1);
  });

  it('types words out one delay at a time', () => {
    const project = projectWithCaption({
      text: 'ONE TWO THREE',
      style: { reveal: 'words', revealInterval: 0.1 },
    });
    project.tracks[1]!.clips[0]!.text = { ...project.tracks[1]!.clips[0]!.text!, animation: 'typewriter' };
    project.tracks[1]!.clips[0]!.duration = 3;
    const store = storeWith(project);
    store.setState({ playhead: 0.05 });
    render(<Stage store={store} />);
    const opacities = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-chunk]')).map((chunk) =>
        chunk.style.opacity === '' ? 1 : Number(chunk.style.opacity),
      );
    expect(opacities()).toEqual([1, 0, 0]);
    act(() => store.setState({ playhead: 0.15 }));
    expect(opacities()).toEqual([1, 1, 0]);
    act(() => store.setState({ playhead: 0.35 }));
    expect(opacities()).toEqual([1, 1, 1]);
  });

  it('highlights karaoke words in the highlight colour at their delay', () => {
    const project = projectWithCaption({
      text: 'ONE TWO',
      style: {
        reveal: 'words',
        revealInterval: 0.1,
        color: '#FFFFFF',
        highlightColor: '#FFD166',
      },
    });
    project.tracks[1]!.clips[0]!.text = { ...project.tracks[1]!.clips[0]!.text!, animation: 'karaoke' };
    project.tracks[1]!.clips[0]!.duration = 3;
    const store = storeWith(project);
    store.setState({ playhead: 0.05 });
    render(<Stage store={store} />);
    const colours = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-chunk]')).map((chunk) => chunk.style.color);
    expect(colours()).toEqual(['rgb(255, 209, 102)', '']);
    act(() => store.setState({ playhead: 0.25 }));
    expect(colours()).toEqual(['rgb(255, 209, 102)', 'rgb(255, 209, 102)']);
  });

  it('draws an edge-fill plate behind a moving clip only when its motion uncovers the frame', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ motion: 'pan-right', motionStrength: 2, motionEdge: 'mirror' })] })],
    });
    const { unmount } = render(<Stage store={storeWith(project)} />);
    const fill = screen.getByTestId('stage-edge-fill');
    expect(fill).toHaveAttribute('data-edge-mode', 'mirror');
    expect(fill.parentElement).toHaveClass('stage__layer');
    expect(fill.parentElement).toHaveStyle({ overflow: 'visible' });
    unmount();
    cleanup();

    const plain = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ motion: 'pan-right', motionStrength: 2, motionEdge: 'none' })] })],
    });
    render(<Stage store={storeWith(plain)} />);
    expect(screen.queryByTestId('stage-edge-fill')).not.toBeInTheDocument();
    cleanup();

    const zoomIn = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ motion: 'zoom-in', motionStrength: 2, motionEdge: 'tile' })] })],
    });
    render(<Stage store={storeWith(zoomIn)} />);
    expect(screen.queryByTestId('stage-edge-fill')).not.toBeInTheDocument();
  });
});
