// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DEFAULT_TEXT_PATH, formatTextPathData, type Project, type TextPath } from '@xuemint/schema';
import { Stage } from '../src/preview/Stage.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { projectWithCaption } from './project-fixtures.js';

function setupPanel(project: Project = projectWithCaption()) {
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
  render(<Inspector store={store} dir="trip" />);
  fireEvent.click(screen.getByRole('tab', { name: 'Animation' }));
  return { ops };
}

function storeWith(project: Project) {
  const client = {
    get: async () => ({}),
    post: async () => ({ project, history: [] }),
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0.5 });
  return store;
}

const horizontal: TextPath = [
  { x: 0.1, y: 0.5 },
  { x: 0.9, y: 0.5 },
];

const vertical: TextPath = [
  { x: 0.5, y: 0.1 },
  { x: 0.5, y: 0.9 },
];

describe('TextPanel text path controls', () => {
  it('switches a text layer from curve to the default path with one click', () => {
    const { ops } = setupPanel();
    expect(screen.queryByLabelText('Path points')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use path' }));
    expect(ops).toEqual([
      { op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', path: DEFAULT_TEXT_PATH } },
    ]);
  });

  it('shows the stored path, edits it, resets it and removes it', () => {
    const { ops } = setupPanel(projectWithCaption({ style: { path: DEFAULT_TEXT_PATH } }));
    const input = screen.getByLabelText('Path points');
    expect(input).toHaveValue(formatTextPathData(DEFAULT_TEXT_PATH));
    expect((input as HTMLTextAreaElement).value).toContain('C 0.26 0.26');

    fireEvent.change(input, { target: { value: '0.1,0.2 0.5,0.8 0.9,0.2' } });
    fireEvent.blur(input);
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: {
        clipId: 'clp_c',
        value: 'Hello',
        path: [
          { x: 0.1, y: 0.2 },
          { x: 0.5, y: 0.8 },
          { x: 0.9, y: 0.2 },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reset path' }));
    expect(ops[1]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', path: DEFAULT_TEXT_PATH },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove path' }));
    expect(ops[2]).toEqual({ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', path: null } });
  });

  it('refuses an unreadable path and keeps the old one', () => {
    const { ops } = setupPanel(projectWithCaption({ style: { path: DEFAULT_TEXT_PATH } }));
    const input = screen.getByLabelText('Path points');
    fireEvent.change(input, { target: { value: 'M 0.1 0.2' } });
    fireEvent.blur(input);
    expect(ops).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter 2-64 points inside 0-1 using M, L, C or Q commands.',
    );

    fireEvent.change(input, { target: { value: 'M 0.1 0.2 Q 0.5 0.9 0.9 0.2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: {
        clipId: 'clp_c',
        value: 'Hello',
        path: [
          { x: 0.1, y: 0.2, out: { x: 0.5, y: 0.9 } },
          { x: 0.9, y: 0.2 },
        ],
      },
    });
  });
});

describe('Stage text path preview', () => {
  it('lays glyphs out along the path and lets the path override curve', () => {
    const project = projectWithCaption({
      text: 'ARC',
      style: { curve: 70, path: horizontal, fontSize: 40 },
    });
    render(<Stage store={storeWith(project)} />);
    const cue = document.querySelector<HTMLElement>('.stage-captions__cue--path');
    expect(cue).toBeTruthy();
    expect(cue!.style.width).toBe('0px');
    expect(document.querySelector('.stage-captions__cue--curve')).toBeNull();
    const glyphs = Array.from(document.querySelectorAll<HTMLElement>('[data-path-char]'));
    expect(glyphs.map((glyph) => glyph.textContent)).toEqual(['A', 'R', 'C']);
    for (const glyph of glyphs) {
      expect(glyph.style.transform).toContain('translate(-50%, -50%)');
      expect(glyph.style.transform).not.toContain('rotate(');
    }
    expect(glyphs[0]!.style.transform).not.toEqual(glyphs[2]!.style.transform);
    cleanup();
  });

  it('turns glyphs to the tangent of the path', () => {
    const project = projectWithCaption({ text: 'ABC', style: { path: vertical, fontSize: 40 } });
    render(<Stage store={storeWith(project)} />);
    const glyphs = Array.from(document.querySelectorAll<HTMLElement>('[data-path-char]'));
    expect(glyphs).toHaveLength(3);
    for (const glyph of glyphs) expect(glyph.style.transform).toContain('rotate(90deg)');
    cleanup();
  });

  it('keeps circular arc glyphs when no path is set', () => {
    const project = projectWithCaption({ text: 'ARC', style: { curve: 60, fontSize: 40 } });
    render(<Stage store={storeWith(project)} />);
    expect(document.querySelector('.stage-captions__cue--curve')).toBeTruthy();
    expect(document.querySelectorAll('[data-curve-char]')).toHaveLength(3);
    expect(document.querySelector('.stage-captions__cue--path')).toBeNull();
    cleanup();
  });
});
