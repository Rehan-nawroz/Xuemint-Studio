// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { MOTIONS, type Project } from '@xuemint/schema';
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
  store.setState({ status: 'ready', project, selection });
  render(<Inspector store={store} />);
  return fake;
}

function pair(transition: { kind: 'dissolve' | 'fade' | 'slide'; duration: number } | null = null): Project {
  return makeProject({
    tracks: [
      makeTrack({
        clips: [
          makeClip({ id: 'clp_a', start: 0, duration: 2 }),
          makeClip({ id: 'clp_b', start: 2, duration: 2, transition }),
        ],
      }),
    ],
  });
}

describe('finishing inspector', () => {
  it('sends the chosen look and manual grade', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    await user.selectOptions(screen.getByLabelText('Look'), 'warm');
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', look: 'warm' } }]);

    const brightness = screen.getByLabelText(/brightness/i);
    await user.clear(brightness);
    await user.type(brightness, '0.2{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } });
  });

  it('disables look strength until a look is chosen', () => {
    renderInspector(makeProject());
    expect(screen.getByLabelText(/look strength/i)).toBeDisabled();
  });

  it('sends one crop edge while keeping the other three', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const left = screen.getByLabelText(/crop left/i);
    await user.clear(left);
    await user.type(left, '0.2{Enter}');
    expect(fake.ops).toEqual([
      { op: 'clip.update', args: { clipId: 'clp_a', crop: { left: 0.2, top: 0, right: 0, bottom: 0 } } },
    ]);
  });

  it('offers auto-fill and previews the kept crop region', async () => {
    const user = userEvent.setup();
    const project = makeProject({
      assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 90, height: 160, hasAudio: true }],
      tracks: [makeTrack({ clips: [makeClip({ crop: { left: 0.1, top: 0.2, right: 0.3, bottom: 0.1 } })] })],
    });
    const fake = renderInspector(project);
    const kept = screen.getByTestId('crop-preview').firstElementChild as HTMLElement;
    expect(kept.style.left).toBe('10%');
    expect(kept.style.top).toBe('20%');
    expect(kept.style.right).toBe('30%');
    expect(kept.style.bottom).toBe('10%');
    await user.click(screen.getByRole('button', { name: 'Fill frame' }));
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', autoFill: true } }]);
  });

  it('sends a horizontal flip from its checkbox', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    await user.click(screen.getByLabelText(/flip horizontal/i));
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', flipH: true } }]);
  });

  it('resets colour and crop separately', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject({ tracks: [makeTrack({ clips: [makeClip({ look: 'mono', brightness: 0.3, crop: { left: 0.2, top: 0, right: 0, bottom: 0 }, flipH: true })] })] }));
    const colour = screen.getByRole('region', { name: 'Colour' });
    await user.click(within(colour).getByRole('button', { name: 'Reset' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', look: 'none', lookStrength: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0, invert: 0 },
    });
    const crop = screen.getByRole('region', { name: 'Crop and flip' });
    await user.click(within(crop).getByRole('button', { name: 'Reset' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false },
    });
  });

  it('offers a transition only after a touching picture clip', () => {
    renderInspector(pair());
    expect(screen.queryByLabelText('Transition')).not.toBeInTheDocument();

    renderInspector(pair(), { trackId: 'trk_v', clipId: 'clp_b' });
    expect(screen.getByLabelText('Transition')).toHaveValue('none');
    expect(screen.getByText(/pick a transition/i)).toBeInTheDocument();
  });

  it('adds a transition and clamps its length to the cut', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(pair(), { trackId: 'trk_v', clipId: 'clp_b' });
    await user.selectOptions(screen.getByLabelText('Transition'), 'slide');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_b', transition: { kind: 'slide', duration: 0.5 } },
    });
  });

  it('shortens an existing transition without changing its kind', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(pair({ kind: 'fade', duration: 0.5 }), { trackId: 'trk_v', clipId: 'clp_b' });
    const length = screen.getByLabelText(/transition length/i);
    await user.clear(length);
    await user.type(length, '1.5{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_b', transition: { kind: 'fade', duration: 1.5 } },
    });
  });

  it('sends invert from the colour section', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const invert = screen.getByLabelText('Invert');
    await user.clear(invert);
    await user.type(invert, '0.5{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', invert: 0.5 } });
  });

  it('adds a colour key, edits its hue and region, and removes it', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const keySection = screen.getByRole('region', { name: 'Colour key' });
    await user.click(within(keySection).getByRole('button', { name: 'Add colour key' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        selective: { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null },
      },
    });

    const withKey = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              selective: { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null },
            }),
          ],
        }),
      ],
    });
    const editing = renderInspector(withKey);
    const hue = screen.getByLabelText('Hue shift');
    await user.clear(hue);
    await user.type(hue, '90{Enter}');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        selective: { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: 90, saturation: 0.2, amount: 1, region: null },
      },
    });

    await user.click(screen.getByLabelText('Limit to region'));
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        selective: {
          target: '#0000ff',
          tolerance: 0.3,
          softness: 0.25,
          hue: -120,
          saturation: 0.2,
          amount: 1,
          region: { x: 0.5, y: 0.5, width: 0.25, height: 0.25, shape: 'ellipse', feather: 0.25 },
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Remove colour key' }));
    expect(editing.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', selective: null } });

    /* Region fields render for a clip that already carries a region. */
    const withRegion = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({
              selective: {
                target: '#0000ff',
                tolerance: 0.3,
                softness: 0.25,
                hue: -120,
                saturation: 0.2,
                amount: 1,
                region: { x: 0.5, y: 0.5, width: 0.25, height: 0.25, shape: 'rect', feather: 0.25 },
              },
            }),
          ],
        }),
      ],
    });
    const regionFake = renderInspector(withRegion);
    expect(screen.getByLabelText('Shape')).toHaveValue('rect');
    const regionX = screen.getByLabelText('Region X');
    await user.clear(regionX);
    await user.type(regionX, '0.25{Enter}');
    expect(regionFake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: {
        clipId: 'clp_a',
        selective: expect.objectContaining({
          region: { x: 0.25, y: 0.5, width: 0.25, height: 0.25, shape: 'rect', feather: 0.25 },
        }),
      },
    });
  });

  it('sends one frame-bar edge while keeping the other edges and colour', async () => {
    const user = userEvent.setup();
    const withBars = () =>
      makeProject({
        tracks: [makeTrack({ clips: [makeClip({ bars: { top: 0.1, right: 0.05, bottom: 0.1, left: 0, color: '#ffffff' } })] })],
      });
    const fake = renderInspector(withBars());
    const section = screen.getByRole('region', { name: 'Frame bars' });
    const bottom = within(section).getByLabelText('Bar bottom');
    await user.clear(bottom);
    await user.type(bottom, '0.2{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', bars: { top: 0.1, right: 0.05, bottom: 0.2, left: 0, color: '#ffffff' } },
    });

    cleanup();
    const topFake = renderInspector(withBars());
    const top = screen.getByLabelText('Bar top');
    await user.clear(top);
    await user.type(top, '0.12{Enter}');
    expect(topFake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', bars: { top: 0.12, right: 0.05, bottom: 0.1, left: 0, color: '#ffffff' } },
    });
  });

  it('sends a bar colour lowercase and resets every edge to zero', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const section = screen.getByRole('region', { name: 'Frame bars' });
    const colour = within(section).getByLabelText('Bar colour');
    fireEvent.change(colour, { target: { value: '#AABBCC' } });
    fireEvent.blur(colour);
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#aabbcc' } },
    });

    cleanup();
    const withBars = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ bars: { top: 0.12, right: 0, bottom: 0.12, left: 0, color: '#ffffff' } })] })],
    });
    const editing = renderInspector(withBars);
    const barsSection = screen.getByRole('region', { name: 'Frame bars' });
    await user.click(within(barsSection).getByRole('button', { name: 'Reset' }));
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' } },
    });
  });

  it('adds, edits and removes rectangular frame masks', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const empty = screen.getByRole('region', { name: 'Frame masks' });
    await user.click(within(empty).getByRole('button', { name: 'Add mask' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ x: 0.6, y: 0.8, width: 0.4, height: 0.2, mode: 'paint', color: '#000000', strength: 12 }] },
    });

    cleanup();
    const mask = { x: 0.1, y: 0.1, width: 0.4, height: 0.2, mode: 'blur' as const, color: '#ffa500', strength: 12 };
    const withMask = makeProject({ tracks: [makeTrack({ clips: [makeClip({ masks: [mask] })] })] });
    const editing = renderInspector(withMask);
    const section = screen.getByRole('region', { name: 'Frame masks' });
    const item = section.querySelector('[data-mask-index="0"]') as HTMLElement;
    /* Blur hides the paint colour and uses the strength; paint does the reverse. */
    expect(within(item).getByLabelText('Mask colour')).toBeDisabled();
    expect(within(item).getByLabelText('Mask strength')).not.toBeDisabled();
    await user.selectOptions(within(item).getByLabelText('Mask mode 1'), 'pixelate');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...mask, mode: 'pixelate' }] },
    });

    const x = within(item).getByLabelText('Mask x');
    await user.clear(x);
    await user.type(x, '0.9{Enter}');
    /* x is clamped so the region stays inside the clip box. */
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...mask, x: 0.6 }] },
    });

    const width = within(item).getByLabelText('Mask width');
    await user.clear(width);
    await user.type(width, '0.3{Enter}');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...mask, width: 0.3 }] },
    });

    const strength = within(item).getByLabelText('Mask strength');
    await user.clear(strength);
    await user.type(strength, '30{Enter}');
    expect(editing.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...mask, strength: 30 }] },
    });

    await user.click(within(item).getByRole('button', { name: 'Remove 1' }));
    expect(editing.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', masks: [] } });

    cleanup();
    const paint = { x: 0.6, y: 0.8, width: 0.4, height: 0.2, mode: 'paint' as const, color: '#ffa500', strength: 12 };
    const painting = renderInspector(makeProject({ tracks: [makeTrack({ clips: [makeClip({ masks: [paint] })] })] }));
    const paintItem = screen.getByRole('region', { name: 'Frame masks' }).querySelector('[data-mask-index="0"]') as HTMLElement;
    const colour = within(paintItem).getByLabelText('Mask colour');
    expect(colour).not.toBeDisabled();
    expect(within(paintItem).getByLabelText('Mask strength')).toBeDisabled();
    fireEvent.change(colour, { target: { value: '#00FF00' } });
    fireEvent.blur(colour);
    expect(painting.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...paint, color: '#00ff00' }] },
    });

    const xField = within(paintItem).getByLabelText('Mask x');
    await user.clear(xField);
    await user.type(xField, '0.1{Enter}');
    expect(painting.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', masks: [{ ...paint, x: 0.1 }] },
    });
  });

  it('toggles drawing the picture layer above the text from the Layering section', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const section = screen.getByRole('region', { name: 'Layering' });
    const toggle = within(section).getByLabelText('Draw above text');
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', aboveText: true } });

    cleanup();
    const above = makeProject({ tracks: [makeTrack({ clips: [makeClip({ aboveText: true })] })] });
    const editing = renderInspector(above);
    const aboveToggle = screen.getByLabelText('Draw above text');
    expect(aboveToggle).toBeChecked();
    await user.click(aboveToggle);
    expect(editing.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', aboveText: false } });
  });

  it('hides finishing controls for an audio clip', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          id: 'trk_a',
          kind: 'audio',
          clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })],
        }),
      ],
    });
    renderInspector(project, { trackId: 'trk_a', clipId: 'clp_a' });
    expect(screen.queryByRole('region', { name: 'Colour' })).not.toBeInTheDocument();
  });

  it('lists all 52 camera motions in the Motion picker and sends the chosen motion', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const select = screen.getByRole('combobox', { name: 'Motion' }) as HTMLSelectElement;
    expect(select.options).toHaveLength(MOTIONS.length);
    expect(MOTIONS.length).toBe(52);
    await user.selectOptions(select, 'dutch-right');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', motion: 'dutch-right' } });
  });

  it('offers motion edge fill for moving clips and sends the chosen mode', async () => {
    const user = userEvent.setup();
    renderInspector(makeProject());
    expect(screen.getByRole('combobox', { name: 'Edge fill' })).toBeDisabled();
    expect(screen.queryByText(/uncover the canvas edge/i)).not.toBeInTheDocument();
    cleanup();

    const moving = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ motion: 'pan-right', motionStrength: 1 })] })],
    });
    const fake = renderInspector(moving);
    const edge = screen.getByRole('combobox', { name: 'Edge fill' }) as HTMLSelectElement;
    expect(edge).toBeEnabled();
    expect(edge.value).toBe('none');
    expect(Array.from(edge.options).map((option) => option.value)).toEqual(['none', 'mirror', 'tile', 'stretch']);
    expect(screen.getByText(/uncover the canvas edge/i)).toBeInTheDocument();
    await user.selectOptions(edge, 'tile');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', motionEdge: 'tile' } });
  });

  it('sets shutter-angle motion blur from the motion section', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const angle = screen.getByLabelText('Shutter angle') as HTMLInputElement;
    const samples = screen.getByLabelText('Shutter samples') as HTMLInputElement;
    const phase = screen.getByLabelText('Shutter phase') as HTMLInputElement;
    expect(angle.value).toBe('0');
    expect(samples).toBeDisabled();
    expect(phase).toBeDisabled();
    expect(screen.queryByText(/samples the picture across the shutter/i)).not.toBeInTheDocument();
    await user.clear(angle);
    await user.type(angle, '180{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', shutterAngle: 180 } });
    cleanup();

    const blurry = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 })] })],
    });
    const fake2 = renderInspector(blurry);
    const samples2 = screen.getByLabelText('Shutter samples') as HTMLInputElement;
    const phase2 = screen.getByLabelText('Shutter phase') as HTMLInputElement;
    expect(samples2.value).toBe('12');
    expect(phase2.value).toBe('0');
    expect(samples2).toBeEnabled();
    expect(phase2).toBeEnabled();
    expect(screen.getByText(/samples the picture across the shutter/i)).toBeInTheDocument();
    await user.clear(samples2);
    await user.type(samples2, '6{Enter}');
    expect(fake2.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', shutterSamples: 6 } });
    await user.clear(phase2);
    await user.type(phase2, '-45{Enter}');
    expect(fake2.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', shutterPhase: -45 } });
  });

  it('adds, edits and removes a plugin effect from the inspector', async () => {
    const user = userEvent.setup();
    const contribution = {
      id: 'red-gain',
      title: 'Red gain',
      description: 'Scales the red channel.',
      category: 'stylize',
      kind: 'ffmpeg',
      params: {
        gain: { type: 'number', default: 1.5, minimum: 0, maximum: 4 },
        tint: { type: 'boolean', default: false },
        mode: { type: 'string', default: 'screen', enum: ['screen', 'addition'] },
      },
      pluginId: 'acme.fx',
      pluginName: 'Acme FX',
      pluginVersion: '1.0.0',
      available: true,
    };
    const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
    const project = makeProject();
    let current = project;
    const client = {
      get: async (path: string) => (path === 'api/vfx' ? { vfx: [contribution] } : { project: current, history: [] }),
      post: async (_path: string, body?: unknown) => {
        ops.push(...(body as { ops: typeof ops }).ops);
        return { project: current, history: [] };
      },
      del: async () => undefined,
      sse: () => () => {},
    } as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    render(<Inspector store={store} client={client} />);
    const add = await screen.findByLabelText('Add plugin effect');
    await user.selectOptions(add, 'acme.fx/red-gain');
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 1.5, tint: false, mode: 'screen' } }] },
    });
    cleanup();

    const withEffect = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 1.5, tint: false, mode: 'screen' } }] })] })],
    });
    current = withEffect;
    const store2 = createEditorStore(client);
    store2.setState({ status: 'ready', project: withEffect, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    render(<Inspector store={store2} client={client} />);
    const gain = await screen.findByLabelText('Red gain gain');
    await user.clear(gain);
    await user.type(gain, '2{Enter}');
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 2, tint: false, mode: 'screen' } }] },
    });
    await user.selectOptions(screen.getByLabelText('Red gain mode'), 'addition');
    expect(ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', pluginEffects: [{ plugin: 'acme.fx', effect: 'red-gain', strength: 1, params: { gain: 1.5, tint: false, mode: 'addition' } }] },
    });
    await user.click(screen.getByLabelText('Remove plugin effect Red gain'));
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', pluginEffects: [] } });
  });
});
