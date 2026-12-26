// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SCHEMA_VERSION, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type OpInvocation } from '@xuemint/core';
import { createEditorStore } from '../src/store/editor.js';
import { CompsPanel } from '../src/comps/CompsPanel.js';
import { TimelineDock } from '../src/timeline/TimelineDock.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { stageModel } from '../src/preview/model.js';
import { buildMediaInsert } from '../src/media/media-fit.js';
import type { StudioApi } from '../src/api/client.js';

function baseProject(): Project {
  return parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_comp',
    name: 'Comp Film',
    width: 320,
    height: 180,
    fps: 30,
    background: '#000000',
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        name: 'Video',
        clips: [{ id: 'clp_root', assetId: 'ast_v', start: 0, duration: 2 }],
      },
    ],
    assets: [
      { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 320, height: 180, hasAudio: true },
      { id: 'ast_b', kind: 'video', path: 'assets/b.mp4', duration: 10, width: 320, height: 180, hasAudio: false },
    ],
    revision: 1,
    updatedAt: '2026-12-26T00:00:00.000Z',
  });
}

function apply(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { ops, author: { kind: 'user', name: 'test' } }).project;
}

/** A project with one 2 s composition holding two 1 s cuts, and a comp clip on the film timeline. */
function compProject(): { project: Project; compId: string; videoTrackId: string } {
  const compId = 'cmp_intro';
  let project = baseProject();
  project = apply(project, [{ op: 'comp.add', args: { id: compId, name: 'Intro' } }]);
  const comp = project.compositions.find((candidate) => candidate.id === compId)!;
  const videoTrackId = comp.tracks.find((track) => track.kind === 'video')!.id;
  project = apply(project, [
    { op: 'clip.add', args: { id: 'clp_a', trackId: videoTrackId, assetId: 'ast_v', start: 0, duration: 1 } },
    { op: 'clip.add', args: { id: 'clp_b', trackId: videoTrackId, assetId: 'ast_b', start: 1, duration: 1 } },
    { op: 'clip.add', args: { id: 'clp_outer', trackId: 'trk_v', compId, start: 2, duration: 2 } },
  ]);
  return { project, compId, videoTrackId };
}

function makeClient(initial: Project): { client: StudioApi; ops: OpInvocation[]; current: () => Project } {
  let project = initial;
  const ops: OpInvocation[] = [];
  const payload = () => ({ project, history: [] });
  const client = {
    get: async () => payload(),
    post: async (_path: string, body?: unknown) => {
      const batch = body as { ops: OpInvocation[] };
      ops.push(...batch.ops);
      project = apply(project, batch.ops);
      return payload();
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops, current: () => project };
}

function makeStore(project: Project) {
  const { client, ops, current } = makeClient(project);
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0 });
  return { store, ops, current };
}

describe('compositions panel', () => {
  it('creates a composition and opens it in the timeline', async () => {
    const user = userEvent.setup();
    const { store, ops } = makeStore(baseProject());
    const onClose = vi.fn();
    render(<CompsPanel store={store} onClose={onClose} />);
    expect(screen.getByText('No compositions yet. Create one to build a reusable scene.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('New composition name'), 'Intro');
    await user.click(screen.getByRole('button', { name: 'New comp' }));
    expect(ops[0]).toMatchObject({ op: 'comp.add', args: { name: 'Intro' } });
    const created = store.getState().project!.compositions[0]!;
    expect(created.name).toBe('Intro');
    expect(store.getState().editingComp).toBe(created.id);
    expect(onClose).toHaveBeenCalled();
  });

  it('renames, inserts at the playhead and deletes a composition', async () => {
    const user = userEvent.setup();
    const { project, compId } = compProject();
    const { store, ops, current } = makeStore(project);
    store.setState({ playhead: 4 });
    render(<CompsPanel store={store} onClose={() => {}} />);
    const row = screen.getByTestId(`comp-row-${compId}`);
    expect((screen.getByLabelText('Composition name') as HTMLInputElement).value).toBe('Intro');
    expect(row.textContent).toContain('2 clips');
    const name = screen.getByLabelText('Composition name');
    await user.clear(name);
    await user.type(name, 'Opening');
    fireEvent.blur(name);
    expect(ops[0]).toEqual({ op: 'comp.update', args: { comp: compId, name: 'Opening' } });
    await user.click(screen.getByRole('button', { name: 'Insert Intro at the playhead' }));
    const added = ops[1]!;
    expect(added.op).toBe('clip.add');
    expect(added.args).toMatchObject({ trackId: 'trk_v', compId, start: 4, duration: 2 });
    expect(current().tracks[0]!.clips.some((clip) => clip.compId === compId && clip.start === 4)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Delete Opening' }));
    await user.click(screen.getByRole('button', { name: 'Confirm deleting Opening and the clips that play it' }));
    expect(ops[2]).toEqual({ op: 'comp.remove', args: { comp: compId, force: true } });
    expect(current().compositions).toHaveLength(0);
    expect(current().tracks[0]!.clips.some((clip) => clip.compId === compId)).toBe(false);
  });
});

describe('composition timeline', () => {
  it('opens a composition in place of the film timeline and returns with the breadcrumb', async () => {
    const user = userEvent.setup();
    const { project, compId } = compProject();
    const { store } = makeStore(project);
    render(<TimelineDock store={store} />);
    expect(screen.getByTestId('clip-clp_outer')).toHaveAttribute('data-comp', 'true');
    expect(screen.getByTestId('clip-clp_outer').textContent).toContain('Intro');
    expect(screen.queryByTestId('clip-clp_a')).not.toBeInTheDocument();
    store.getState().setEditingComp(compId);
    const crumb = await screen.findByTestId('comp-breadcrumb');
    expect(crumb.textContent).toContain('Film');
    expect(crumb.textContent).toContain('Intro');
    expect(screen.getByTestId('clip-clp_a')).toBeInTheDocument();
    expect(screen.getByTestId('clip-clp_b')).toBeInTheDocument();
    expect(screen.queryByTestId('clip-clp_outer')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to film' }));
    expect(store.getState().editingComp).toBeNull();
    expect(await screen.findByTestId('clip-clp_outer')).toBeInTheDocument();
  });

  it('adds a composition from the timeline toolbar', async () => {
    const user = userEvent.setup();
    const onAddComp = vi.fn();
    const { store } = makeStore(baseProject());
    render(<TimelineDock store={store} onAddComp={onAddComp} />);
    await user.click(screen.getByRole('button', { name: 'Add composition' }));
    expect(onAddComp).toHaveBeenCalled();
  });
});

describe('composition inspector', () => {
  it('shows the composition source and opens it for editing', async () => {
    const user = userEvent.setup();
    const { project, compId } = compProject();
    const { store } = makeStore(project);
    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_outer' } });
    render(<Inspector store={store} dir="prj_comp" />);
    const section = screen.getByTestId('inspector-comp');
    expect(section.textContent).toContain('Composition');
    expect(screen.getByRole('combobox', { name: 'Composition' })).toHaveValue(compId);
    expect(section.textContent).toContain('2.00s composition');
    await user.click(screen.getByRole('button', { name: 'Edit composition' }));
    expect(store.getState().editingComp).toBe(compId);
  });
});

describe('media inside a composition', () => {
  it('places an asset on the composition tracks instead of the film timeline', () => {
    const { project, compId, videoTrackId } = compProject();
    const asset = project.assets.find((candidate) => candidate.id === 'ast_v')!;
    const plan = buildMediaInsert(project, asset, {}, 3, false, compId)!;
    expect(plan.trackId).toBe(videoTrackId);
    expect(plan.ops).toEqual([{ op: 'clip.add', args: expect.objectContaining({ trackId: videoTrackId, assetId: 'ast_v', start: 3 }) }]);
    const empty = apply(project, [{ op: 'comp.add', args: { id: 'cmp_empty', name: 'Empty' } }]);
    const bare = apply(empty, [{ op: 'track.remove', args: { trackId: empty.compositions.find((c) => c.id === 'cmp_empty')!.tracks.find((t) => t.kind === 'video')!.id, force: true } }]);
    const created = buildMediaInsert(bare, asset, {}, 0, false, 'cmp_empty')!;
    expect(created.ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'video', comp: 'cmp_empty' } });
  });
});

describe('composition stage model', () => {
  it('expands a comp clip into its inner cuts at the right film time', () => {
    const { project, compId } = compProject();
    const canvas = { width: 320, height: 180 };
    const first = stageModel(project, 2.5, canvas);
    expect(first.layers.map((layer) => layer.clipId)).toEqual(['clp_outer/clp_a']);
    expect(first.layers[0]!.assetId).toBe('ast_v');
    const second = stageModel(project, 3.5, canvas);
    expect(second.layers.map((layer) => layer.clipId)).toEqual(['clp_outer/clp_b']);
    expect(second.layers[0]!.assetId).toBe('ast_b');
    expect(stageModel(project, 0.5, canvas).layers.map((layer) => layer.clipId)).toEqual(['clp_root']);
    expect(compId).toBe('cmp_intro');
  });

  it('maps a comp clip box onto the inner layers and carries comp captions', () => {
    let project = baseProject();
    project = apply(project, [{ op: 'comp.add', args: { id: 'cmp_cap', name: 'Titled' } }]);
    const comp = project.compositions[0]!;
    const video = comp.tracks.find((track) => track.kind === 'video')!;
    project = apply(project, [
      { op: 'track.add', args: { id: 'trk_cap', kind: 'caption', comp: 'cmp_cap' } },
      { op: 'clip.add', args: { id: 'clp_inner', trackId: video.id, assetId: 'ast_v', start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_cap', trackId: 'trk_cap', text: { value: 'Inside' }, start: 0, duration: 2 } },
      { op: 'clip.add', args: { id: 'clp_outer', trackId: 'trk_v', compId: 'cmp_cap', start: 2, duration: 2, scale: 0.5, x: 0.25, y: 0.25 } },
    ]);
    const model = stageModel(project, 2.5, { width: 320, height: 180 });
    const layer = model.layers.find((candidate) => candidate.clipId === 'clp_outer/clp_inner')!;
    expect(layer.width).toBeCloseTo(160, 3);
    expect(layer.left).toBeCloseTo(80 - 80, 3);
    expect(layer.top).toBeCloseTo(45 - 45, 3);
    expect(model.compCaptions).toHaveLength(1);
    expect(model.compCaptions[0]!.compClipId).toBe('clp_outer');
    expect(model.compCaptions[0]!.cues[0]!.text).toBe('Inside');
    expect(model.compCaptions[0]!.cues[0]!.clipId).toBe('clp_cap');
  });
});
