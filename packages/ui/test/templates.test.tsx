// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SCHEMA_VERSION, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, type OpInvocation } from '@xuemint/core';
import { createEditorStore } from '../src/store/editor.js';
import { TemplatesPanel } from '../src/templates/TemplatesPanel.js';
import { Inspector } from '../src/inspector/Inspector.js';
import type { StudioApi } from '../src/api/client.js';

function baseProject(overrides: Record<string, unknown> = {}): Project {
  return parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_tpl',
    name: 'Template Film',
    width: 320,
    height: 180,
    fps: 30,
    background: '#000000',
    tracks: [{ id: 'trk_v', kind: 'video', name: 'Video', clips: [] }],
    compositions: [
      {
        id: 'cmp_title',
        name: 'Title',
        tracks: [
          {
            id: 'trk_title',
            kind: 'video',
            name: 'Video',
            clips: [
              { id: 'clp_title', start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } },
              {
                id: 'clp_bar',
                start: 0,
                duration: 2,
                shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.8 }, size: { w: 0.6, h: 0.08 }, fill: { enabled: true, color: '#FF8800', opacity: 1, gradient: null } }] },
              },
            ],
          },
        ],
      },
    ],
    revision: 1,
    updatedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  });
}

function apply(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { ops, author: { kind: 'user', name: 'test' } }).project;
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

describe('templates panel', () => {
  it('creates a template from a comp, adds and removes properties, renames, inserts and deletes it', async () => {
    const user = userEvent.setup();
    const { store, ops, current } = makeStore(baseProject());
    const onClose = vi.fn();
    render(<TemplatesPanel store={store} onClose={onClose} />);
    expect(screen.getByText(/No templates yet/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Composition to expose'), 'cmp_title');
    await user.type(screen.getByLabelText('New template name'), 'Title package');
    await user.click(screen.getByRole('button', { name: /New template/ }));
    expect(ops[0]).toEqual({ op: 'template.add', args: { name: 'Title package', comp: 'cmp_title', properties: [] } });
    const template = current().templates[0]!;
    expect(template.name).toBe('Title package');
    const row = screen.getByTestId(`template-row-${template.id}`);
    expect(within(row).getByText(/Title · 0 exposed/)).toBeTruthy();

    // The first clip is the text clip: only text targets are offered.
    const targetOptions = Array.from(within(row).getByLabelText('Property to expose').querySelectorAll('option')).map((option) => option.value);
    expect(targetOptions).toEqual(['text', 'textColor', 'textSize', 'opacity', 'scale', 'rotation', 'x', 'y', 'volume', 'duration']);
    await user.type(within(row).getByLabelText('Property id'), 'title');
    await user.type(within(row).getByLabelText('Property label'), 'Title');
    await user.type(within(row).getByLabelText('Property default'), 'Hello');
    await user.click(within(row).getByRole('button', { name: /Add property/ }));
    expect(ops.at(-1)).toEqual({
      op: 'template.update',
      args: { template: template.id, properties: [{ id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Hello' }] },
    });

    // A shape clip exposes fill; the default is a colour string.
    await user.selectOptions(within(row).getByLabelText('Clip to expose'), 'clp_bar');
    const shapeTargets = Array.from(within(row).getByLabelText('Property to expose').querySelectorAll('option')).map((option) => option.value);
    expect(shapeTargets).toContain('fill');
    expect(shapeTargets).not.toContain('text');
    await user.selectOptions(within(row).getByLabelText('Property to expose'), 'fill');
    await user.type(within(row).getByLabelText('Property id'), 'bar');
    await user.type(within(row).getByLabelText('Property label'), 'Bar');
    await user.type(within(row).getByLabelText('Property default'), '#00FF00');
    await user.click(within(row).getByRole('button', { name: /Add property/ }));
    expect(current().templates[0]!.properties.map((prop) => prop.id)).toEqual(['title', 'bar']);
    expect(current().templates[0]!.properties[1]).toMatchObject({ target: { clipId: 'clp_bar', property: 'fill' }, default: '#00FF00' });

    // Remove the first property.
    await user.click(within(row).getByLabelText('Remove property Title'));
    expect(current().templates[0]!.properties.map((prop) => prop.id)).toEqual(['bar']);

    // Rename.
    const nameInput = within(row).getByLabelText('Template name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Title v2{Enter}');
    expect(current().templates[0]!.name).toBe('Title v2');

    // Insert at the playhead: a comp clip carrying the template defaults.
    await user.click(within(row).getByLabelText('Insert Title v2 at the playhead'));
    const placed = current().tracks[0]!.clips[0]!;
    expect(placed.compId).toBe('cmp_title');
    expect(placed.templateValues).toEqual({ bar: '#00FF00' });
    expect(onClose).toHaveBeenCalled();

    // Delete with confirmation.
    await user.click(within(row).getByLabelText('Delete template Title v2'));
    await user.click(within(row).getByLabelText('Confirm deleting template Title v2 and clearing its values'));
    expect(current().templates).toEqual([]);
    expect(current().tracks[0]!.clips[0]!.templateValues).toEqual({});
  });
});

describe('essential properties inspector', () => {
  function templateProject(): Project {
    return baseProject({
      templates: [
        {
          id: 'tpl_title',
          name: 'Title package',
          compId: 'cmp_title',
          properties: [
            { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
            { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
            { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
          ],
        },
      ],
      tracks: [
        {
          id: 'trk_v',
          kind: 'video',
          name: 'Video',
          clips: [{ id: 'clp_inst', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello' } }],
        },
      ],
    });
  }

  it('shows the exposed fields with effective values, edits them and resets to defaults', async () => {
    const user = userEvent.setup();
    const { store, ops, current } = makeStore(templateProject());
    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_inst' } });
    render(<Inspector store={store} />);
    const section = screen.getByRole('region', { name: 'Essential properties' });
    expect(within(section).getByText(/Exposed by template Title package/)).toBeTruthy();
    const title = within(section).getByLabelText('Title') as HTMLInputElement;
    const accent = within(section).getByLabelText('Accent') as HTMLInputElement;
    const size = within(section).getByLabelText('Size') as HTMLInputElement;
    expect(title.value).toBe('Hello');
    expect(accent.value).toBe('#ffcc00');
    expect(size.value).toBe('64');

    await user.clear(title);
    await user.type(title, 'World{Enter}');
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { title: 'World' } } });
    expect(current().tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'World' });

    await user.clear(size);
    await user.type(size, '80{Enter}');
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { title: 'World', size: 80 } } });
    expect(current().tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'World', size: 80 });

    await user.click(within(section).getByRole('button', { name: 'Reset to defaults' }));
    expect(ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: {} } });
    expect(current().tracks[0]!.clips[0]!.templateValues).toEqual({});
  });

  it('hides the section on clips that are not template instances', () => {
    const { store } = makeStore(baseProject());
    render(<Inspector store={store} />);
    expect(screen.queryByRole('region', { name: 'Essential properties' })).toBeNull();
  });
});
