// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Inspector } from '../src/inspector/Inspector.js';
import { Stage } from '../src/preview/Stage.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Font, Project } from '@xuemint/schema';
import { projectWithCaption } from './project-fixtures.js';

const variableFont: Font = {
  id: 'fnt_var',
  family: 'TestVar',
  path: 'fonts/fnt_var.ttf',
  sha256: 'a'.repeat(64),
  axes: [{ tag: 'wght', min: 100, default: 400, max: 900, name: 'Weight' }],
};

const staticFont: Font = {
  id: 'fnt_plain',
  family: 'Plain',
  path: 'fonts/fnt_plain.ttf',
  sha256: 'b'.repeat(64),
  axes: [],
};

function storeWith(project: Project, ops: Array<{ op: string; args: Record<string, unknown> }> = []) {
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
  store.setState({ status: 'ready', project, playhead: 0.5, selection: { trackId: 'trk_cap', clipId: 'clp_c' } });
  return store;
}

function variableProject(font: Font = variableFont, variations: { axis: string; value: number }[] = []): Project {
  const project = projectWithCaption();
  project.fonts = [font];
  const text = project.tracks[1]!.clips[0]!.text!;
  text.fontFamily = font.family;
  if (variations.length > 0) text.fontVariations = variations;
  return project;
}

describe('TextPanel variable axes (A32)', () => {
  it('shows one field per axis of the selected bundled variable font and commits a value', () => {
    const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
    const store = storeWith(variableProject(), ops);
    render(<Inspector store={store} dir="trip" />);
    const group = screen.getByRole('group', { name: 'Variable axes' });
    expect(group).toBeInTheDocument();
    const field = screen.getByLabelText('Weight (wght)');
    expect(field).toHaveValue(400);
    expect(field).toHaveAttribute('min', '100');
    expect(field).toHaveAttribute('max', '900');
    fireEvent.change(field, { target: { value: '700' } });
    fireEvent.blur(field);
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', fontVariations: [{ axis: 'wght', value: 700 }] } }]);
  });

  it('shows the stored axis value and resets every axis', () => {
    const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
    const store = storeWith(variableProject(variableFont, [{ axis: 'wght', value: 700 }]), ops);
    render(<Inspector store={store} dir="trip" />);
    expect(screen.getByLabelText('Weight (wght)')).toHaveValue(700);
    fireEvent.click(screen.getByRole('button', { name: 'Reset axes' }));
    expect(ops).toEqual([{ op: 'clip.setText', args: { clipId: 'clp_c', value: 'Hello', fontVariations: [] } }]);
  });

  it('hides the axes group for static bundled fonts and unbundled families', () => {
    const staticStore = storeWith(variableProject(staticFont));
    const view = render(<Inspector store={staticStore} dir="trip" />);
    expect(screen.queryByRole('group', { name: 'Variable axes' })).not.toBeInTheDocument();
    view.unmount();
    const plain = projectWithCaption();
    plain.tracks[1]!.clips[0]!.text!.fontFamily = 'Arial';
    render(<Inspector store={storeWith(plain)} dir="trip" />);
    expect(screen.queryByRole('group', { name: 'Variable axes' })).not.toBeInTheDocument();
  });
});

describe('Stage variable fonts (A32)', () => {
  it('declares weight and width ranges on the @font-face of a variable font only', () => {
    const project = variableProject();
    project.fonts = [variableFont, staticFont];
    const { unmount } = render(<Stage store={storeWith(project)} dir="trip" />);
    const style = document.head.querySelector('style[data-xuemint-fonts]');
    const rules = style?.textContent?.split('\n') ?? [];
    const variableRule = rules.find((rule) => rule.includes('font-family:"TestVar"'))!;
    const staticRule = rules.find((rule) => rule.includes('font-family:"Plain"'))!;
    expect(variableRule).toContain('font-weight:100 900');
    expect(variableRule).toContain('font-stretch:50% 200%');
    expect(staticRule).not.toContain('font-weight');
    unmount();
  });

  it('applies the style axis values as font-variation-settings on the caption', () => {
    const project = variableProject(variableFont, [{ axis: 'wght', value: 700 }]);
    render(<Stage store={storeWith(project)} />);
    const text = document.querySelector<HTMLElement>('.stage-captions__text')!;
    expect(text.getAttribute('style')).toContain('font-variation-settings');
    expect(text.style.getPropertyValue('font-variation-settings')).toBe('"wght" 700');
  });
});
