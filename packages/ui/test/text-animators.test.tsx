// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Project, TextAnimator } from '@xuemint/schema';
import { Stage } from '../src/preview/Stage.js';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { projectWithCaption } from './project-fixtures.js';

const fade: TextAnimator = {
  property: 'opacity',
  from: 0,
  to: 1,
  selector: { type: 'chars', start: 0, end: 50, offset: 0, advanced: false },
};

const grow: TextAnimator = {
  property: 'scale',
  from: 0.5,
  to: 1,
  selector: { type: 'chars', start: 0, end: 50, offset: 0, advanced: false },
};

function setupPanel(project: Project = projectWithCaption({ style: { animators: [grow] } })) {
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

describe('TextPanel animator controls', () => {
  it('shows the stored animator and edits its property, values and selector', () => {
    const { ops } = setupPanel();
    expect(screen.getByTestId('text-animator-0')).toBeInTheDocument();
    expect(screen.getByLabelText('Property 1')).toHaveValue('scale');
    expect(screen.getByLabelText('From 1')).toHaveValue(0.5);
    expect(screen.getByLabelText('To 1')).toHaveValue(1);
    expect(screen.getByLabelText('Selector 1')).toHaveValue('chars');
    expect(screen.getByLabelText('End % 1')).toHaveValue(50);

    fireEvent.change(screen.getByLabelText('Property 1'), { target: { value: 'opacity' } });
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, property: 'opacity' }] },
    });

    const to = screen.getByLabelText('To 1');
    fireEvent.change(to, { target: { value: '9' } });
    fireEvent.blur(to);
    expect(ops[1]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, to: 4 }] },
    });

    fireEvent.change(screen.getByLabelText('Selector 1'), { target: { value: 'words' } });
    expect(ops[2]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, selector: { ...grow.selector, type: 'words' } }] },
    });

    const start = screen.getByLabelText('Start % 1');
    fireEvent.change(start, { target: { value: '25' } });
    fireEvent.blur(start);
    expect(ops[3]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, selector: { ...grow.selector, start: 25 } }] },
    });

    const offset = screen.getByLabelText('Offset % 1');
    fireEvent.change(offset, { target: { value: '-20' } });
    fireEvent.blur(offset);
    expect(ops[4]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, selector: { ...grow.selector, offset: -20 } }] },
    });

    fireEvent.click(screen.getByLabelText('Ramp 1'));
    expect(ops[5]).toEqual({
      op: 'clip.setText',
      args: { clipId: 'clp_c', value: 'Hello', animators: [{ ...grow, selector: { ...grow.selector, advanced: true } }] },
    });
  });

  it('adds a default animator and removes one', () => {
    const { ops } = setupPanel(projectWithCaption());
    expect(screen.getByText('No animators yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('text-animator-add'));
    expect(ops[0]).toEqual({
      op: 'clip.setText',
      args: {
        clipId: 'clp_c',
        value: 'Hello',
        animators: [{ property: 'opacity', from: 0, to: 1, selector: { type: 'range', start: 0, end: 100, offset: 0, advanced: false } }],
      },
    });

    cleanup();
    const second = setupPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Remove 1' }));
    expect(second.ops[0]).toEqual({ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', animators: [] } });
  });

  it('disables adding past sixteen animators', () => {
    const many = Array.from({ length: 16 }, () => fade);
    setupPanel(projectWithCaption({ style: { animators: many } }));
    expect(screen.getByTestId('text-animator-add')).toBeDisabled();
    expect(screen.getAllByTestId(/^text-animator-\d+$/)).toHaveLength(16);
  });
});

describe('Stage animator rendering', () => {
  it('renders one span per character with the composed animator state', () => {
    const project = projectWithCaption({
      text: 'AB',
      style: { animators: [{ property: 'opacity', from: 0, to: 1, selector: { type: 'chars', start: 0, end: 50, offset: 0, advanced: false } }] },
    });
    render(<Stage store={storeWith(project)} />);
    const chars = Array.from(document.querySelectorAll<HTMLElement>('[data-char]'));
    expect(chars.map((span) => span.textContent)).toEqual(['A', 'B']);
    expect(chars[0]!.style.opacity).toBe('');
    expect(chars[1]!.style.opacity).toBe('0');
    cleanup();
  });

  it('moves, turns, scales, blurs and spaces characters from animators', () => {
    const project = projectWithCaption({
      text: 'A B',
      style: {
        animators: [
          { property: 'x', from: 0, to: 40, selector: { type: 'words', start: 50, end: 100, offset: 0, advanced: false } },
          { property: 'rotation', from: 0, to: 30, selector: { type: 'words', start: 50, end: 100, offset: 0, advanced: false } },
          { property: 'scale', from: 1, to: 2, selector: { type: 'words', start: 50, end: 100, offset: 0, advanced: false } },
          { property: 'blur', from: 0, to: 4, selector: { type: 'words', start: 50, end: 100, offset: 0, advanced: false } },
          { property: 'tracking', from: 0, to: 6, selector: { type: 'words', start: 50, end: 100, offset: 0, advanced: false } },
        ],
      },
    });
    render(<Stage store={storeWith(project)} />);
    const chars = Array.from(document.querySelectorAll<HTMLElement>('[data-char]'));
    expect(chars.map((span) => span.textContent)).toEqual(['A', ' ', 'B']);
    expect(chars[0]!.style.transform).toBe('');
    expect(chars[0]!.style.filter).toBe('');
    expect(chars[2]!.style.transform).toContain('translate(40px)');
    expect(chars[2]!.style.transform).toContain('rotate(30deg)');
    expect(chars[2]!.style.transform).toContain('scale(2)');
    expect(chars[2]!.style.filter).toBe('blur(4px)');
    expect(chars[2]!.style.letterSpacing).toBe('6px');
    cleanup();
  });

  it('keeps the chunked line when no animator is set', () => {
    const project = projectWithCaption({ text: 'Hello' });
    render(<Stage store={storeWith(project)} />);
    expect(document.querySelectorAll('[data-char]')).toHaveLength(0);
    cleanup();
  });
});
