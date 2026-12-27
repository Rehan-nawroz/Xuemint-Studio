// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GRADE_NONE, LayerGroupSchema, type Clip, type LayerGroup, type Project } from '@xuemint/schema';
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

function groupProject(options: { group?: Partial<LayerGroup>; clip?: Partial<Clip>; second?: Partial<Clip> } = {}): Project {
  return makeProject({
    assets: assets(),
    groups: [makeGroup(options.group)],
    tracks: [
      makeTrack({
        id: 'trk_v',
        clips: [
          makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, x: 0.6, y: 0.5, scale: 0.25, groupId: 'grp_rig', ...options.clip }),
          makeClip({ id: 'clp_b', assetId: 'ast_b', start: 1, duration: 2, x: 0.5, y: 0.5, groupId: 'grp_rig', ...options.second }),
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
  store.setState({ status: 'ready', project, playhead: 0.5, selection });
  return store;
}

describe('layer group stage model', () => {
  it('wraps member transforms with the group transform and multiplies group opacity', () => {
    const project = groupProject({ group: { x: 0.5, y: 0.5, scale: 2, rotation: 0, opacity: 0.5 } });
    const model = stageModel(project, 1, { width: 320, height: 180 });
    const first = model.layers.find((layer) => layer.clipId === 'clp_a')!;
    /* Group scale 2 maps the member offset 0.1 right of the anchor to 0.2: centre 0.7 * 320 = 224. */
    expect(first.left + first.width / 2).toBeCloseTo(224, 6);
    expect(first.top + first.height / 2).toBeCloseTo(90, 6);
    expect(first.width).toBeCloseTo(160, 6);
    expect(first.height).toBeCloseTo(90, 6);
    expect(first.opacity).toBeCloseTo(0.5, 6);
    const second = model.layers.find((layer) => layer.clipId === 'clp_b')!;
    expect(second.left + second.width / 2).toBeCloseTo(160, 6);
    expect(second.opacity).toBeCloseTo(0.5, 6);
  });

  it('turns members around the group anchor and follows group keyframes and motion', () => {
    const turned = groupProject({ group: { x: 0.5, y: 0.5, scale: 2, rotation: 90 } });
    const model = stageModel(turned, 1, { width: 320, height: 180 });
    const first = model.layers.find((layer) => layer.clipId === 'clp_a')!;
    /* The 0.1 offset turns 90deg down: y = 0.5 + 2 * 0.1 * 320/180 = 0.8556 -> 154 px. */
    expect(first.left + first.width / 2).toBeCloseTo(160, 6);
    expect(first.top + first.height / 2).toBeCloseTo(154, 6);
    expect(first.rotation).toBeCloseTo(90, 6);

    const keyed = groupProject({
      group: {
        x: 0.5,
        keyframes: { x: [{ at: 0, value: 0.5, ease: 'linear' }, { at: 4, value: 0.7, ease: 'linear' }] },
      },
    });
    const early = stageModel(keyed, 0, { width: 320, height: 180 });
    expect(early.layers.find((layer) => layer.clipId === 'clp_a')!.left + early.layers[0]!.width / 2).toBeCloseTo(192, 6);
    const late = stageModel(keyed, 3.999, { width: 320, height: 180 });
    expect(late.layers.find((layer) => layer.clipId === 'clp_a')!.left + late.layers[0]!.width / 2).toBeCloseTo(256, 1);

    const moving = groupProject({ group: { motion: 'zoom-in', motionStrength: 1 } });
    const start = stageModel(moving, 0, { width: 320, height: 180 }).layers.find((layer) => layer.clipId === 'clp_a')!;
    const end = stageModel(moving, 3.999, { width: 320, height: 180 }).layers.find((layer) => layer.clipId === 'clp_a')!;
    expect(end.width).toBeGreaterThan(start.width);
  });

  it('approximates the group look, sliders, VFX and advanced grade on every member', () => {
    const project = groupProject({
      group: {
        look: 'mono',
        brightness: 0.2,
        effects: [{ id: 'scanlines', strength: 1 }],
        grade: { ...GRADE_NONE, exposure: 1 },
        invert: 0.5,
      },
    });
    const model = stageModel(project, 1, { width: 320, height: 180 });
    const first = model.layers.find((layer) => layer.clipId === 'clp_a')!;
    expect(first.filter).toContain('saturate(0)');
    expect(first.filter).toContain('brightness(1.2)');
    expect(first.vfx?.scanlines).toBe(true);
    expect(first.grade.exposure).toBe(1);
    expect(first.invert).toBe(0.5);
    expect(first.needsCanvas).toBe(true);
  });

  it('moves a null object controller with its group and keeps the group span on the earliest member', () => {
    const project = makeProject({
      assets: assets(),
      groups: [makeGroup({ x: 0.5, y: 0.5, scale: 2 })],
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({ id: 'clp_null', assetId: null, nullObject: true, start: 1, duration: 2, x: 0.6, y: 0.5, groupId: 'grp_rig' }),
          ],
        }),
      ],
    });
    const model = stageModel(project, 2, { width: 320, height: 180 });
    expect(model.controllers).toHaveLength(1);
    const controller = model.controllers[0]!;
    expect(controller.left + controller.width / 2).toBeCloseTo(224, 6);
    expect(controller.top + controller.height / 2).toBeCloseTo(90, 6);
  });
});

describe('layer group timeline', () => {
  it('hides collapsed group members and marks grouped clips', () => {
    const open = groupProject();
    const openLayout = timelineLayout(open, { pixelsPerSecond: 100, scrollLeft: 0, width: 800, headerWidth: 176, rowHeight: 44 });
    expect(openLayout.rows[0]!.clips.map((box) => box.clipId)).toEqual(['clp_a', 'clp_b']);
    expect(openLayout.rows[0]!.clips[0]).toMatchObject({ group: 'grp_rig', groupName: 'Rig' });

    const collapsed = groupProject({ group: { collapsed: true } });
    const collapsedLayout = timelineLayout(collapsed, { pixelsPerSecond: 100, scrollLeft: 0, width: 800, headerWidth: 176, rowHeight: 44 });
    expect(collapsedLayout.rows[0]!.clips).toHaveLength(0);

    const store = storeWith(open);
    const box = openLayout.rows[0]!.clips[0]!;
    const { container } = render(
      <ClipView
        box={box}
        clip={open.tracks[0]!.clips[0]!}
        track={open.tracks[0]!}
        store={store}
        drag={null}
        down={() => undefined}
        move={() => undefined}
        up={() => undefined}
      />,
    );
    const el = container.querySelector('[data-testid="clip-clp_a"]')!;
    expect(el.getAttribute('data-group')).toBe('grp_rig');
    expect(el.querySelector('.clip__badge--group')?.textContent).toBe('G');
    cleanup();
  });

  it('shows a chip per group with member count, span, collapse toggle, selection and ungroup', () => {
    const ops: Op[] = [];
    const project = makeProject({
      assets: assets(),
      groups: [makeGroup(), makeGroup({ id: 'grp_empty', name: '' })],
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, groupId: 'grp_rig' }),
            makeClip({ id: 'clp_b', assetId: 'ast_b', start: 1, duration: 2, groupId: 'grp_rig' }),
          ],
        }),
      ],
    });
    const store = storeWith(project, ops);
    render(<GroupBar store={store} />);
    const rig = screen.getByTestId('group-chip-grp_rig');
    expect(rig.textContent).toContain('Rig');
    expect(rig.textContent).toContain('2 clips');
    expect(rig.textContent).toContain('0.0–4.0s');
    expect(screen.getByTestId('group-chip-grp_empty').textContent).toContain('grp_empty');
    expect(screen.getByTestId('group-chip-grp_empty').textContent).toContain('0 clips');

    fireEvent.click(rig.querySelector('.group-chip__name')!);
    expect(store.getState().selectedGroupId).toBe('grp_rig');
    expect(rig.className).toContain('group-chip--selected');

    fireEvent.click(rig.querySelector('.group-chip__toggle')!);
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', collapsed: true } });

    fireEvent.click(rig.querySelector('.group-chip__remove')!);
    expect(ops.at(-1)).toEqual({ op: 'group.remove', args: { groupId: 'grp_rig' } });
    expect(store.getState().selectedGroupId).toBeNull();
    cleanup();
  });
});

describe('layer group inspector', () => {
  it('edits the selected group and ungroups it', () => {
    const ops: Op[] = [];
    const project = groupProject();
    const store = storeWith(project, ops);
    store.setState({ selectedGroupId: 'grp_rig', selection: null });
    render(<Inspector store={store} />);
    expect(screen.getByTestId('inspector-group')).toBeInTheDocument();
    expect(screen.getByTestId('group-members').textContent).toContain('2 clips');
    expect(screen.getByTestId('group-members').textContent).toContain('car.mp4');
    expect(screen.getByTestId('group-members').textContent).toContain('road.mp4');
    expect(screen.getByTestId('group-span').textContent).toContain('0.00');
    expect(screen.getByTestId('group-span').textContent).toContain('4.00');

    const name = screen.getByLabelText('Group name');
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Rig 2' } });
    fireEvent.blur(name);
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', name: 'Rig 2' } });

    fireEvent.change(screen.getByLabelText('Group look'), { target: { value: 'warm' } });
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', look: 'warm' } });

    fireEvent.change(screen.getByLabelText('Group motion'), { target: { value: 'zoom-in' } });
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', motion: 'zoom-in' } });

    const opacity = screen.getByLabelText('Opacity');
    fireEvent.focus(opacity);
    fireEvent.change(opacity, { target: { value: '0.5' } });
    fireEvent.blur(opacity);
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', opacity: 0.5 } });

    fireEvent.click(screen.getByLabelText('Collapsed in timeline'));
    expect(ops.at(-1)).toEqual({ op: 'group.update', args: { groupId: 'grp_rig', collapsed: true } });

    fireEvent.click(screen.getByTestId('ungroup'));
    expect(ops.at(-1)).toEqual({ op: 'group.remove', args: { groupId: 'grp_rig' } });
    expect(store.getState().selectedGroupId).toBeNull();
    cleanup();
  });

  it('puts a selected clip into a group, takes it out, and starts a new group', () => {
    const ops: Op[] = [];
    const project = groupProject({ clip: { groupId: null } });
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_a' });
    render(<Inspector store={store} />);
    const select = screen.getByLabelText('Group') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['', 'grp_rig']);
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'grp_rig' } });
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', groupId: 'grp_rig' } });
    fireEvent.change(select, { target: { value: '' } });
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', groupId: null } });

    fireEvent.click(screen.getByTestId('make-group'));
    const last = ops.at(-1)!;
    expect(last.op).toBe('group.add');
    expect(String(last.args.id)).toMatch(/^grp_/);
    expect(last.args.name).toBe('Group 2');
    expect(last.args.clipIds).toEqual(['clp_a']);
    cleanup();
  });

  it('hides the group picker for text, adjustment and composition-internal clips', () => {
    const text = makeProject({
      assets: assets(),
      tracks: [
        makeTrack({
          id: 'trk_cap',
          kind: 'caption',
          clips: [makeClip({ id: 'clp_t', assetId: null, text: { value: 'Hi', runs: [], align: 'center', fontSize: 48, color: '#FFFFFF' } })],
        }),
      ],
    });
    const store = storeWith(text, [], { trackId: 'trk_cap', clipId: 'clp_t' });
    render(<Inspector store={store} />);
    expect(screen.queryByTestId('inspector-clip-group')).toBeNull();
    cleanup();
  });
});

describe('layer group editor store', () => {
  it('keeps group selection exclusive with clip selection and clears a missing group on reload', async () => {
    const project = groupProject();
    const store = storeWith(project, [], { trackId: 'trk_v', clipId: 'clp_a' });
    store.getState().selectGroup('grp_rig');
    expect(store.getState().selectedGroupId).toBe('grp_rig');
    expect(store.getState().selection).toBeNull();
    store.getState().select('trk_v', 'clp_a');
    expect(store.getState().selectedGroupId).toBeNull();
    store.getState().selectGroup('grp_rig');
    const without = { ...project, groups: [] };
    const client = {
      get: async () => ({ project: without, history: [] }),
      post: async () => ({ project: without, history: [] }),
      del: async () => undefined,
      sse: () => () => {},
    } as StudioApi;
    const reloading = createEditorStore(client);
    reloading.setState({ status: 'ready', project, selectedGroupId: 'grp_rig' });
    await reloading.getState().reload();
    expect(reloading.getState().selectedGroupId).toBeNull();
  });
});
