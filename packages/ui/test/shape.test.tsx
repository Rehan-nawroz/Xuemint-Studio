// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { applyBatch, type OpInvocation } from '@xuemint/core';
import { defaultShapeItem, type Clip, type Project, type ShapeLayer } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { stageModel, stageVisuals } from '../src/preview/model.js';
import { addShapeOps } from '../src/timeline/add-shape.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

function shapeClip(shape: ShapeLayer, overrides: Partial<Clip> = {}): Clip {
  return makeClip({ id: 'clp_shape', assetId: null, start: 0, duration: 3, shape, ...overrides });
}

function shapeProject(shape: ShapeLayer, overrides: Partial<Clip> = {}): Project {
  return makeProject({
    tracks: [makeTrack({ id: 'trk_v', clips: [shapeClip(shape, overrides)] })],
  });
}

function storeWith(project: Project, ops: Op[] = [], selection: { trackId: string; clipId: string } | null = null) {
  let current = project;
  const client = {
    get: async () => ({ project: current, history: [] }),
    post: async (_path: string, body?: unknown) => {
      const batch = body as { ops: Op[] };
      ops.push(...batch.ops);
      current = applyBatch(current, { ops: batch.ops as OpInvocation[], author: { kind: 'user', name: 'test' } }).project;
      return { project: current, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 1, selection });
  return store;
}

const rectLayer: ShapeLayer = { shapes: [defaultShapeItem('rect')] };

describe('shape layer stage model', () => {
  it('exposes a shape clip as a shape layer and a shape visual', () => {
    const project = shapeProject(rectLayer);
    expect(stageVisuals(project)).toEqual([
      { clipId: 'clp_shape', assetId: '', kind: 'shape', aboveText: false },
    ]);
    const model = stageModel(project, 1, { width: 320, height: 180 });
    const layer = model.layers.find((candidate) => candidate.clipId === 'clp_shape')!;
    expect(layer.kind).toBe('shape');
    expect(layer.assetId).toBe('');
    expect(layer.src).toBe('');
    expect(layer.shape).toEqual(rectLayer);
    expect(layer.width).toBe(320);
    expect(layer.height).toBe(180);
  });

  it('uses a shape clip as a matte source layer', () => {
    const project = makeProject({
      tracks: [
        makeTrack({ id: 'trk_v', clips: [makeClip({ id: 'clp_a', matte: { clipId: 'clp_shape', mode: 'alpha' } })] }),
        makeTrack({ id: 'trk_s', clips: [shapeClip(rectLayer)] }),
      ],
    });
    const model = stageModel(project, 1, { width: 320, height: 180 });
    const layer = model.layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(layer.matte?.source?.kind).toBe('shape');
    expect(layer.matte?.source?.shape).toEqual(rectLayer);
    expect(model.matteLayers.map((entry) => entry.clipId)).toEqual(['clp_shape']);
  });
});

describe('shape layer stage and inspector', () => {
  it('draws a shape clip on a shape canvas instead of a media element', () => {
    render(<Stage store={storeWith(shapeProject(rectLayer))} />);
    expect(screen.getByTestId('stage-shape')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-video')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stage-image')).not.toBeInTheDocument();
    cleanup();
  });

  it('hides the shape canvas behind the keyed canvas when a grade needs pixels', () => {
    const key = { target: '#0000ff', tolerance: 0.3, softness: 0.25, hue: -120, saturation: 0.2, amount: 1, region: null };
    const project = shapeProject(rectLayer, { selective: key });
    render(<Stage store={storeWith(project)} />);
    expect(screen.getByTestId('stage-shape')).toHaveStyle({ visibility: 'hidden' });
    expect(screen.getByTestId('stage-keyed')).toBeInTheDocument();
    cleanup();
  });

  it('edits fill, operators, shapes, kind and path keys through clip.setShape', async () => {
    const ops: Op[] = [];
    const project = shapeProject(rectLayer);
    const store = storeWith(project, ops, { trackId: 'trk_v', clipId: 'clp_shape' });
    render(<Inspector store={store} />);
    const section = screen.getByTestId('shape-section');
    expect(within(section).getByText('Shape layer')).toBeInTheDocument();

    /* Fill colour: change the first colour field and commit with Enter. */
    const color = within(section).getAllByLabelText('Colour')[0]!;
    fireEvent.focus(color);
    fireEvent.change(color, { target: { value: '#00ff00' } });
    fireEvent.keyDown(color, { key: 'Enter' });
    await waitFor(() => expect(ops).toHaveLength(1));
    expect(ops[0]).toEqual({
      op: 'clip.setShape',
      args: { clipId: 'clp_shape', shape: { shapes: [{ ...defaultShapeItem('rect'), fill: { ...defaultShapeItem('rect').fill, color: '#00ff00' } }] } },
    });
    await waitFor(() => expect((within(section).getAllByLabelText('Colour')[0] as HTMLInputElement).value).toBe('#00ff00'));

    /* Add a repeater operator. */
    fireEvent.change(within(section).getByLabelText('Add operator'), { target: { value: 'repeater' } });
    await waitFor(() => expect(ops).toHaveLength(2));
    expect((ops[1]!.args.shape as ShapeLayer).shapes[0]!.operators).toEqual([
      { kind: 'repeater', copies: 3, offsetX: 0.1, offsetY: 0, rotation: 0, scale: 1, opacity: 1 },
    ]);
    await waitFor(() => expect(within(section).getByTestId('shape-operator-0-0')).toBeInTheDocument());

    /* Add an ellipse shape. */
    fireEvent.click(within(section).getByRole('button', { name: 'Add Ellipse' }));
    await waitFor(() => expect(ops).toHaveLength(3));
    const withEllipse = ops[2]!.args.shape as ShapeLayer;
    expect(withEllipse.shapes).toHaveLength(2);
    expect(withEllipse.shapes[1]!.kind).toBe('ellipse');
    await waitFor(() => expect(within(section).getByTestId('shape-item-1')).toBeInTheDocument());

    /* Switch the first shape to a polygon: geometry is replaced, fill kept. */
    fireEvent.change(within(section).getAllByLabelText('Shape kind')[0]!, { target: { value: 'polygon' } });
    await waitFor(() => expect(ops).toHaveLength(4));
    const polygon = (ops[3]!.args.shape as ShapeLayer).shapes[0]!;
    expect(polygon.kind).toBe('polygon');
    expect(polygon.points).toHaveLength(3);
    expect(polygon.center).toBeUndefined();
    expect(polygon.fill.color).toBe('#00ff00');
    cleanup();

    /* Add a path key at the playhead (1s into the clip). */
    const polygonLayer: ShapeLayer = { shapes: [defaultShapeItem('polygon')] };
    const keyOps: Op[] = [];
    const keyStore = storeWith(shapeProject(polygonLayer), keyOps, { trackId: 'trk_v', clipId: 'clp_shape' });
    render(<Inspector store={keyStore} />);
    fireEvent.click(within(screen.getByTestId('shape-section')).getByRole('button', { name: 'Add path key' }));
    await waitFor(() => expect(keyOps).toHaveLength(1));
    const keyed = (keyOps[0]!.args.shape as ShapeLayer).shapes[0]!;
    expect(keyed.keys).toHaveLength(1);
    expect(keyed.keys[0]!.at).toBe(1);
    expect(keyed.keys[0]!.nodes).toHaveLength(3);
    expect(keyed.keys[0]!.nodes[0]).toEqual({ x: 0.5, y: 0.3 });

    /* Edit the key's own nodes through the Edit key select: the base polygon stays put. */
    const keySection = screen.getByTestId('shape-section');
    fireEvent.change(within(keySection).getByLabelText('Edit key'), { target: { value: '0' } });
    const pointX = within(keySection).getByLabelText('Point X 1');
    fireEvent.focus(pointX);
    fireEvent.change(pointX, { target: { value: '0.7' } });
    fireEvent.keyDown(pointX, { key: 'Enter' });
    await waitFor(() => expect(keyOps).toHaveLength(2));
    const moved = (keyOps[1]!.args.shape as ShapeLayer).shapes[0]!;
    expect(moved.keys[0]!.nodes[0]).toEqual({ x: 0.7, y: 0.3 });
    expect(moved.points![0]).toEqual({ x: 0.5, y: 0.3 });
    cleanup();
  });

  it('shows shape clip transform fields without source range or speed', () => {
    const project = shapeProject(rectLayer);
    const store = storeWith(project, [], { trackId: 'trk_v', clipId: 'clp_shape' });
    render(<Inspector store={store} />);
    const clipSection = screen.getByRole('region', { name: 'Clip' });
    expect(within(clipSection).queryByText(/Source/)).not.toBeInTheDocument();
    expect(within(clipSection).queryByLabelText('Speed')).not.toBeInTheDocument();
    expect(within(clipSection).getByLabelText('Opacity')).toBeInTheDocument();
    cleanup();
  });
});

describe('add shape placement', () => {
  it('adds a video track and a rect shape clip when the film has no video track', () => {
    const project = makeProject({ tracks: [] });
    const placement = addShapeOps(project, 1.5);
    expect(placement.ops[0]).toEqual({ op: 'track.add', args: { id: placement.trackId, kind: 'video' } });
    const add = placement.ops[1] as { op: string; args: Record<string, unknown> };
    expect(add.op).toBe('clip.add');
    expect(add.args.trackId).toBe(placement.trackId);
    expect(add.args.assetId).toBeNull();
    expect(add.args.start).toBe(1.5);
    expect(add.args.duration).toBe(3);
    const shape = add.args.shape as ShapeLayer;
    expect(shape.shapes).toHaveLength(1);
    expect(shape.shapes[0]!.kind).toBe('rect');
  });

  it('reuses an unlocked video track and moves past a clip already at the playhead', () => {
    const project = shapeProject(rectLayer);
    const placement = addShapeOps(project, 1);
    expect(placement.ops).toHaveLength(1);
    expect(placement.trackId).toBe('trk_v');
    expect(placement.start).toBe(3);
  });
});
