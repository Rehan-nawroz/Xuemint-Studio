// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { regularMeshPoints, type Project, type Warp } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { needsCanvas, stageModel } from '../src/preview/model.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

type Op = { op: string; args: Record<string, unknown> };

const samplePin = { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.6, y: 0.5 }] };
const sampleStroke = { mode: 'push' as const, x: 0.5, y: 0.5, radius: 0.2, strength: 0.5, dx: 0.1, dy: 0, keyframes: [] };
const sampleMesh = { cols: 3, rows: 3, points: regularMeshPoints(3, 3), keyframes: [{ at: 0, points: regularMeshPoints(3, 3) }] };

const sampleWarp: Warp = { pins: [samplePin], mesh: null, liquify: [] };

function warpedProject(warp: Warp | null, overrides: Record<string, unknown> = {}): Project {
  return makeProject({
    tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', warp, ...overrides })] })],
  });
}

function storeWith(project: Project, ops: Op[] = []) {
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
  store.setState({ status: 'ready', project, playhead: 0.5, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
  return store;
}

function renderInspector(project: Project, ops: Op[] = []) {
  const store = storeWith(project, ops);
  render(<Inspector store={store} dir="demo" />);
  return { store, ops };
}

function setField(input: HTMLElement, value: string): void {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('warp inspector (A40)', () => {
  it('shows the Warp section with pins, mesh and liquify controls', () => {
    renderInspector(warpedProject(null));
    const section = screen.getByTestId('inspector-warp');
    expect(within(section).getByTestId('warp-status').textContent).toBe('Not warped');
    expect(within(section).getByTestId('warp-add-pin')).toBeInTheDocument();
    expect(within(section).getByTestId('warp-add-mesh')).toBeInTheDocument();
    expect(within(section).getByTestId('warp-add-stroke')).toBeInTheDocument();
    cleanup();
    const text = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, text: { value: 'Hi', runs: [], align: 'center', fontSize: 48, color: '#FFFFFF' } })] })],
    });
    renderInspector(text);
    expect(screen.queryByTestId('inspector-warp')).not.toBeInTheDocument();
    cleanup();
    const adjustment = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: null, adjustment: true })] })] });
    renderInspector(adjustment);
    expect(screen.queryByTestId('inspector-warp')).not.toBeInTheDocument();
    cleanup();
  });

  it('adds a pin, edits its rest position and keyframe, and adds a key', () => {
    const { ops } = renderInspector(warpedProject(null));
    fireEvent.click(screen.getByTestId('warp-add-pin'));
    expect(ops.at(-1)).toEqual({
      op: 'warp.set',
      args: { clipId: 'clp_a', pins: [{ x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }], mesh: null, liquify: [] },
    });
    cleanup();
    const second: Op[] = [];
    renderInspector(warpedProject(sampleWarp), second);
    const section = screen.getByTestId('inspector-warp');
    const pin = section.querySelector('[data-warp-pin="0"]') as HTMLElement;
    setField(within(pin).getByLabelText('Rest X'), '0.4');
    expect((second.at(-1)!.args.pins as { x: number }[])[0]!.x).toBe(0.4);
    const key = pin.querySelector('[data-warp-pin-key="0"]') as HTMLElement;
    setField(within(key).getByLabelText('X'), '0.65');
    expect((second.at(-1)!.args.pins as { keyframes: { x: number }[] }[])[0]!.keyframes[0]!.x).toBe(0.65);
    setField(within(key).getByLabelText('Y'), '0.4');
    expect((second.at(-1)!.args.pins as { keyframes: { y: number }[] }[])[0]!.keyframes[0]!.y).toBe(0.4);
    cleanup();
    const third: Op[] = [];
    renderInspector(warpedProject({ pins: [{ x: 0.4, y: 0.5, keyframes: [{ at: 0, x: 0.65, y: 0.4 }] }], mesh: null, liquify: [] }), third);
    const editedPin = screen.getByTestId('inspector-warp').querySelector('[data-warp-pin="0"]') as HTMLElement;
    fireEvent.click(within(editedPin).getByTestId('warp-add-pin-key-0'));
    const keys = (third.at(-1)!.args.pins as { keyframes: { at: number; x: number; y: number }[] }[])[0]!.keyframes;
    expect(keys).toHaveLength(2);
    expect(keys[1]).toEqual({ at: 0.5, x: 0.65, y: 0.4 });
    cleanup();
  });

  it('adds a mesh, edits a point and a mesh key, and removes the mesh', () => {
    const { ops } = renderInspector(warpedProject(null));
    fireEvent.click(screen.getByTestId('warp-add-mesh'));
    const added = ops.at(-1)!;
    expect(added.op).toBe('warp.set');
    const mesh = added.args.mesh as { cols: number; rows: number; points: { x: number; y: number }[]; keyframes: { at: number; points: { x: number; y: number }[] }[] };
    expect(mesh.cols).toBe(3);
    expect(mesh.rows).toBe(3);
    expect(mesh.points).toEqual(regularMeshPoints(3, 3));
    expect(mesh.keyframes).toHaveLength(1);
    expect(mesh.keyframes[0]!.at).toBe(0);
    cleanup();
    const second: Op[] = [];
    renderInspector(warpedProject({ pins: [], mesh: sampleMesh, liquify: [] }), second);
    const section = screen.getByTestId('inspector-warp');
    setField(within(section).getByLabelText('Point 5 X'), '0.65');
    const edited = (second.at(-1)!.args.mesh as { keyframes: { points: { x: number }[] }[] }).keyframes[0]!.points[4]!.x;
    expect(edited).toBe(0.65);
    cleanup();
    const third: Op[] = [];
    const moved = regularMeshPoints(3, 3).map((point, index) => (index === 4 ? { x: 0.65, y: 0.5 } : point));
    renderInspector(warpedProject({ pins: [], mesh: { cols: 3, rows: 3, points: regularMeshPoints(3, 3), keyframes: [{ at: 0, points: moved }] }, liquify: [] }), third);
    const editedSection = screen.getByTestId('inspector-warp');
    fireEvent.click(within(editedSection).getByTestId('warp-add-mesh-key'));
    const keys = (third.at(-1)!.args.mesh as { keyframes: { at: number; points: { x: number }[] }[] }).keyframes;
    expect(keys).toHaveLength(2);
    expect(keys[1]!.at).toBe(0.5);
    expect(keys[1]!.points[4]!.x).toBe(0.65);
    fireEvent.click(within(editedSection).getByTestId('warp-remove-mesh'));
    expect(third.at(-1)).toEqual({ op: 'warp.remove', args: { clipId: 'clp_a' } });
    cleanup();
  });

  it('adds a liquify stroke, switches mode and edits radius, strength and push', () => {
    const { ops } = renderInspector(warpedProject(null));
    fireEvent.click(screen.getByTestId('warp-add-stroke'));
    expect(ops.at(-1)).toEqual({
      op: 'warp.set',
      args: {
        clipId: 'clp_a',
        pins: [],
        mesh: null,
        liquify: [{ mode: 'push', x: 0.5, y: 0.5, radius: 0.2, strength: 0.5, dx: 0.1, dy: 0, keyframes: [] }],
      },
    });
    cleanup();
    const second: Op[] = [];
    renderInspector(warpedProject({ pins: [], mesh: null, liquify: [sampleStroke] }), second);
    const section = screen.getByTestId('inspector-warp');
    const row = section.querySelector('[data-warp-stroke="0"]') as HTMLElement;
    expect(within(row).getByLabelText('Push X')).not.toBeDisabled();
    setField(within(row).getByLabelText('Radius'), '0.4');
    expect((second.at(-1)!.args.liquify as { radius: number }[])[0]!.radius).toBe(0.4);
    setField(within(row).getByLabelText('Strength'), '0.8');
    expect((second.at(-1)!.args.liquify as { strength: number }[])[0]!.strength).toBe(0.8);
    setField(within(row).getByLabelText('Push X'), '0.25');
    expect((second.at(-1)!.args.liquify as { dx: number }[])[0]!.dx).toBe(0.25);
    fireEvent.change(within(row).getByLabelText('Mode'), { target: { value: 'twirl' } });
    expect((second.at(-1)!.args.liquify as { mode: string }[])[0]!.mode).toBe('twirl');
    cleanup();
    const third: Op[] = [];
    renderInspector(warpedProject({ pins: [], mesh: null, liquify: [{ ...sampleStroke, mode: 'pinch' }] }), third);
    const pinchRow = screen.getByTestId('inspector-warp').querySelector('[data-warp-stroke="0"]') as HTMLElement;
    expect(within(pinchRow).getByLabelText('Push X')).toBeDisabled();
    fireEvent.click(within(pinchRow).getByRole('button', { name: 'Remove stroke' }));
    expect(third.at(-1)).toEqual({ op: 'warp.remove', args: { clipId: 'clp_a' } });
    cleanup();
  });

  it('removes the last pin through warp.remove and shows the status', () => {
    const { ops } = renderInspector(warpedProject(sampleWarp));
    const section = screen.getByTestId('inspector-warp');
    expect(within(section).getByTestId('warp-status').textContent).toBe('1 pins · no mesh · 0 strokes');
    const pin = section.querySelector('[data-warp-pin="0"]') as HTMLElement;
    fireEvent.click(within(pin).getByRole('button', { name: 'Remove pin' }));
    expect(ops.at(-1)).toEqual({ op: 'warp.remove', args: { clipId: 'clp_a' } });
    cleanup();
    renderInspector(warpedProject({ pins: [samplePin], mesh: sampleMesh, liquify: [sampleStroke] }));
    expect(screen.getByTestId('warp-status').textContent).toBe('1 pins · mesh 3×3 · 1 strokes');
    cleanup();
  });

  it('carries the warp on the stage layer and needs the canvas', () => {
    const project = warpedProject(sampleWarp);
    const layer = stageModel(project, 0.5, { width: 320, height: 180 }).layers.find((candidate) => candidate.clipId === 'clp_a')!;
    expect(layer.warp).toEqual(sampleWarp);
    expect(layer.needsCanvas).toBe(true);
    expect(needsCanvas(makeClip({ warp: sampleWarp }))).toBe(true);
    expect(needsCanvas(makeClip({ warp: null }))).toBe(false);
    expect(needsCanvas(makeClip({ warp: { pins: [], mesh: null, liquify: [] } }))).toBe(false);
    cleanup();
  });
});
