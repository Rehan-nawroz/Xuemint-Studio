// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LayerGroupSchema, type Clip, type LayerGroup, type Link, type Project } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import { timelineLayout } from '../src/timeline/model.js';
import { ClipView } from '../src/timeline/ClipView.js';
import { GroupBar } from '../src/timeline/GroupBar.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function assets() {
  return [
    { id: 'ast_v', kind: 'video' as const, path: 'assets/car.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
    { id: 'ast_b', kind: 'video' as const, path: 'assets/road.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
  ];
}

function makeGroup(overrides: Partial<LayerGroup> = {}): LayerGroup {
  return LayerGroupSchema.parse({ id: 'grp_rig', name: 'Rig', ...overrides });
}

function linkProject(options: { links?: Link[]; group?: Partial<LayerGroup>; clip?: Partial<Clip>; second?: Partial<Clip> } = {}): Project {
  return makeProject({
    assets: assets(),
    groups: [makeGroup(options.group)],
    links: options.links ?? [],
    tracks: [
      makeTrack({
        id: 'trk_v',
        clips: [
          makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, x: 0.5, y: 0.5, scale: 0.25, groupId: 'grp_rig', ...options.clip }),
          makeClip({ id: 'clp_b', assetId: 'ast_b', start: 0, duration: 4, x: 0.5, y: 0.5, scale: 0.25, ...options.second }),
        ],
      }),
    ],
  });
}

function storeWith(project: Project, ops: Op[] = [], selection: { trackId: string; clipId: string } | null = null) {
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: Op[] }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 1, selection });
  return store;
}

const ramp = (id: string, target: Link['target'], from: number, to: number, start = 0, end = 4): Link => ({
  id,
  target,
  source: { kind: 'ramp', from, to, start, end, ease: 'linear' },
  map: { scale: 1, offset: 0, clamp: true },
  enabled: true,
});

describe('property link stage model', () => {
  it('drives clip x, scale, rotation and opacity from links', () => {
    const project = linkProject({
      links: [
        ramp('lnk_x', { kind: 'clip', clipId: 'clp_b', property: 'x' }, 0.2, 0.8),
        ramp('lnk_s', { kind: 'clip', clipId: 'clp_b', property: 'scale' }, 0.25, 0.5),
        ramp('lnk_r', { kind: 'clip', clipId: 'clp_b', property: 'rotation' }, 0, 90),
        ramp('lnk_o', { kind: 'clip', clipId: 'clp_b', property: 'opacity' }, 0, 1),
      ],
    });
    const model = stageModel(project, 2, { width: 320, height: 180 });
    const layer = model.layers.find((candidate) => candidate.clipId === 'clp_b')!;
    /* At t=2 (half of 0..4): x 0.5 -> 160 px, scale 0.375 -> 120x67.5, rotation 45, opacity 0.5. */
    expect(layer.left + layer.width / 2).toBeCloseTo(160, 6);
    expect(layer.width).toBeCloseTo(120, 6);
    expect(layer.height).toBeCloseTo(67.5, 6);
    expect(layer.rotation).toBeCloseTo(45, 6);
    expect(layer.opacity).toBeCloseTo(0.5, 6);
    expect(layer.volume).toBeCloseTo(1, 6);
  });

  it('drives clip volume, group transform and group opacity, and follows a source clip with delay', () => {
    const project = linkProject({
      clip: { x: 0.6 },
      links: [
        ramp('lnk_v', { kind: 'clip', clipId: 'clp_b', property: 'volume' }, 0, 1),
        ramp('lnk_gx', { kind: 'group', groupId: 'grp_rig', property: 'x' }, 0.2, 0.8),
        ramp('lnk_go', { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, 0, 1),
        ramp('lnk_src', { kind: 'clip', clipId: 'clp_a', property: 'y' }, 0.2, 0.8),
        {
          id: 'lnk_delay',
          target: { kind: 'clip', clipId: 'clp_b', property: 'y' },
          source: { kind: 'clip', clipId: 'clp_a', property: 'y', delay: 1 },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    const model = stageModel(project, 2, { width: 320, height: 180 });
    const a = model.layers.find((candidate) => candidate.clipId === 'clp_a')!;
    const b = model.layers.find((candidate) => candidate.clipId === 'clp_b')!;
    /* Group x 0.5 at t=2; clp_a sits at x 0.6 relative to the group -> 0.6 * 320 = 192. */
    expect(a.left + a.width / 2).toBeCloseTo(192, 6);
    expect(a.opacity).toBeCloseTo(0.5, 6);
    /* clp_b y follows clp_a.y at t=1 -> 0.35 -> 63 px; clp_b volume 0.5. */
    expect(b.top + b.height / 2).toBeCloseTo(63, 6);
    expect(b.volume).toBeCloseTo(0.5, 6);
  });

  it('ignores disabled links and lets a link replace keyframes and motion', () => {
    const project = linkProject({
      clip: { x: 0.9, keyframes: { x: [{ at: 0, value: 0.1 }, { at: 4, value: 0.1 }] }, motion: 'pan-right', motionStrength: 1 },
      links: [
        { ...ramp('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'x' }, 0.2, 0.8), enabled: false },
      ],
    });
    const disabled = stageModel(project, 2, { width: 320, height: 180 });
    const a = disabled.layers.find((candidate) => candidate.clipId === 'clp_a')!;
    /* Disabled: keyframed x 0.1 plus pan-right motion 0.03 -> 0.13 * 320 = 41.6. */
    expect(a.left + a.width / 2).toBeCloseTo(41.6, 4);

    const enabled = linkProject({
      clip: { x: 0.9, keyframes: { x: [{ at: 0, value: 0.1 }, { at: 4, value: 0.1 }] }, motion: 'pan-right', motionStrength: 1 },
      links: [ramp('lnk_x', { kind: 'clip', clipId: 'clp_a', property: 'x' }, 0.2, 0.8)],
    });
    const on = stageModel(enabled, 2, { width: 320, height: 180 });
    const b = on.layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(b.left + b.width / 2).toBeCloseTo(160, 6);
  });
});

describe('property link inspector', () => {
  it('lists links on the selected clip, toggles and removes them, and adds a ramp link', () => {
    const ops: Op[] = [];
    const project = linkProject({
      links: [
        {
          id: 'lnk_w',
          target: { kind: 'clip', clipId: 'clp_a', property: 'x' },
          source: { kind: 'wiggle', frequency: 2, amplitude: 0.05, seed: 1, octaves: 1 },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_a' });
    render(<Inspector store={store} />);
    expect(screen.getByTestId('inspector-links')).toBeTruthy();
    expect(screen.getByText('clp_a.x ← wiggle 2Hz ±0.05 seed 1')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('On lnk_w'));
    expect(ops.at(-1)).toEqual({ op: 'link.update', args: { linkId: 'lnk_w', enabled: false } });
    fireEvent.click(screen.getByLabelText('Remove lnk_w'));
    expect(ops.at(-1)).toEqual({ op: 'link.remove', args: { linkId: 'lnk_w' } });

    /* The add form defaults to the first free property (y) and a wiggle; switch to a ramp. */
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'ramp' } });
    fireEvent.change(form.getByLabelText('From'), { target: { value: '0.2' } });
    fireEvent.change(form.getByLabelText('To'), { target: { value: '0.8' } });
    fireEvent.change(form.getByLabelText('Start'), { target: { value: '0' } });
    fireEvent.change(form.getByLabelText('End'), { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('link-add'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('link.add');
    expect(added.args.target).toEqual({ kind: 'clip', clipId: 'clp_a', property: 'y' });
    expect(added.args.source).toEqual({ kind: 'ramp', from: 0.2, to: 0.8, start: 0, end: 2, ease: 'linear' });
    expect(added.args.map).toEqual({ scale: 1, offset: 0, clamp: true });
    cleanup();
  });

  it('shows the link section for a selected layer group and disables a duplicate target', () => {
    const ops: Op[] = [];
    const project = linkProject({
      links: [ramp('lnk_g', { kind: 'group', groupId: 'grp_rig', property: 'opacity' }, 0, 1)],
    });
    const store = storeWith(project, ops);
    store.setState({ selectedGroupId: 'grp_rig' });
    render(<Inspector store={store} />);
    expect(screen.getByTestId('inspector-links')).toBeTruthy();
    expect(screen.getByText('grp_rig.opacity ← ramp 0→1 0→4s')).toBeTruthy();
    const form = within(screen.getByTestId('link-form'));
    fireEvent.change(form.getByLabelText('Property'), { target: { value: 'opacity' } });
    expect((screen.getByTestId('link-add') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('This property already has a link.')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Property'), { target: { value: 'x' } });
    expect((screen.getByTestId('link-add') as HTMLButtonElement).disabled).toBe(false);
    cleanup();
  });

  it('offers only volume on an audio clip', () => {
    const ops: Op[] = [];
    const project = makeProject({
      assets: [{ id: 'ast_a', kind: 'audio', path: 'assets/ast_a.wav', duration: 4, width: null, height: null, hasAudio: true }],
      tracks: [
        makeTrack({ id: 'trk_v', clips: [] }),
        makeTrack({ id: 'trk_a', kind: 'audio', clips: [makeClip({ id: 'clp_tone', assetId: 'ast_a' })] }),
      ],
    });
    const store = storeWith(project, ops, { trackId: 'trk_a', clipId: 'clp_tone' });
    render(<Inspector store={store} />);
    const form = within(screen.getByTestId('link-form'));
    const options = Array.from((form.getByLabelText('Property') as HTMLSelectElement).options).map((option) => option.value);
    expect(options).toEqual(['volume']);
    fireEvent.change(form.getByLabelText('Source'), { target: { value: 'ramp' } });
    fireEvent.change(form.getByLabelText('To'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByTestId('link-add'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('link.add');
    expect(added.args.target).toEqual({ kind: 'clip', clipId: 'clp_tone', property: 'volume' });
    cleanup();
  });
});

describe('property link timeline', () => {
  it('marks linked clips and groups with an L badge and data attributes', () => {
    const project = linkProject({
      links: [
        {
          id: 'lnk_src',
          target: { kind: 'clip', clipId: 'clp_b', property: 'x' },
          source: { kind: 'clip', clipId: 'clp_a', property: 'opacity', delay: 0 },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
        ramp('lnk_g', { kind: 'group', groupId: 'grp_rig', property: 'x' }, 0.2, 0.8),
      ],
    });
    const layout = timelineLayout(project, {
      width: 800,
      headerWidth: 100,
      pixelsPerSecond: 100,
      scrollLeft: 0,
      rowHeight: 56,
      selection: null,
      compId: null,
      thumb: null,
      peaks: null,
    });
    const boxes = layout.rows.flatMap((row) => row.clips);
    expect(boxes.find((box) => box.clipId === 'clp_b')!.link).toBe(true);
    expect(boxes.find((box) => box.clipId === 'clp_a')!.linkSource).toBe(true);
    expect(boxes.find((box) => box.clipId === 'clp_a')!.link).toBe(false);

    const store = storeWith(project);
    const clip = project.tracks[0]!.clips.find((candidate) => candidate.id === 'clp_b')!;
    const box = boxes.find((candidate) => candidate.clipId === 'clp_b')!;
    render(
      <ClipView
        box={box}
        clip={clip}
        track={project.tracks[0]!}
        view={{ width: 800, headerWidth: 100, pixelsPerSecond: 100, scrollLeft: 0, rowHeight: 56, selection: null, compId: null, thumb: null, peaks: null }}
        store={store}
        onSelect={() => undefined}
      />,
    );
    expect(screen.getByTestId('clip-clp_b').getAttribute('data-link')).toBe('true');
    expect(screen.getByTestId('clip-clp_b').textContent).toContain('L');
    cleanup();

    render(<GroupBar store={store} />);
    expect(screen.getByTestId('group-chip-grp_rig').getAttribute('data-link')).toBe('true');
    cleanup();
  });
});
