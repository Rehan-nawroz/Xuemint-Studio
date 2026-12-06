// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import { projectWithCaption } from './project-fixtures.js';

function setup(project: Project = projectWithCaption()) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, selection: { trackId: 'trk_cap', clipId: 'clp_c' } });
  render(<Inspector store={store} />);
  return { ops, store };
}

describe('TextPanel', () => {
  it('opens on the selected text layer with its words and look controls', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Text' })).toBeInTheDocument();
    expect(screen.getByLabelText('Text content')).toHaveValue('Hello');
    expect(screen.getByLabelText('Font')).toHaveValue('Arial');
    expect(screen.getByLabelText('Size')).toHaveValue(48);
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Transform')).toBeInTheDocument();
    expect(screen.getByText('Fill & outline')).toBeInTheDocument();
    expect(screen.getAllByText('Shadow').length).toBeGreaterThan(0);
    expect(screen.getByText('Background')).toBeInTheDocument();
  });

  it('sends an edited draft on blur', () => {
    const { ops } = setup();
    const textarea = screen.getByLabelText('Text content');
    fireEvent.change(textarea, { target: { value: 'Hello there' } });
    fireEvent.blur(textarea);
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello there' } }]);
  });

  it('toggles weight, case and alignment through clip.setText', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uppercase' }));
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', bold: true } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', uppercase: true } },
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', align: 'left' } },
    ]);
  });

  it('applies a preset look and raises an entrance when it animates', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cinema preset' }));
    expect(ops[0]).toMatchObject({
      op: 'clip.setText',
      args: {
        clipId: 'clp_c',
        value: 'Hello',
        fontFamily: 'Arial Black',
        fontSize: 56,
        bold: true,
        outlineWidth: 7,
        animation: 'rise',
      },
    });
    expect(ops).toHaveLength(1);
  });

  it('sets an animation from the animation tab', () => {
    const { ops } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
    fireEvent.click(screen.getByRole('button', { name: /Rise/ }));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', animation: 'rise' } }]);
  });

  it('shows a free position and returns the layer to the frame centre', () => {
    const project = projectWithCaption();
    const text = project.tracks[1]!.clips[0]!.text!;
    text.x = 0.2;
    text.y = 0.3;
    const { ops } = setup(project);
    expect(screen.getByLabelText('Horizontal')).toHaveValue(20);
    expect(screen.getByLabelText('Vertical')).toHaveValue(30);
    fireEvent.click(screen.getByRole('button', { name: 'Centre on frame' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', x: null, y: null } },
    ]);
  });

  it('resets the look and placement together', () => {
    const project = projectWithCaption();
    project.tracks[1]!.clips[0]!.text!.bold = true;
    project.tracks[1]!.clips[0]!.scale = 1.4;
    const { ops } = setup(project);
    fireEvent.click(screen.getByRole('button', { name: 'Reset style' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', resetStyle: true } },
      {
        op: 'clip.update',
        args: { clipId: 'clp_c', scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0 },
      },
    ]);
  });

  it('clears the selection from Done', () => {
    const { store } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(store.getState().selection).toBeNull();
  });

  it('keeps a locked text layer read-only', () => {
    const locked = projectWithCaption();
    locked.tracks[1]!.locked = true;
    setup(locked);
    expect(screen.getByLabelText('Text content')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bold' })).toBeDisabled();
    expect(screen.getByText(/track is locked/i)).toBeInTheDocument();
  });
});
