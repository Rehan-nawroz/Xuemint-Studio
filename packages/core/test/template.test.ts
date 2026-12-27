import { describe, expect, it } from 'vitest';
import { MAX_TEMPLATES, parseProject, type Project } from '@xuemint/schema';
import { applyBatch, getOp, mergeProjects, opNames, type Author, type OpInvocation } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 4,
    id: 'prj_tpl12345',
    name: 'Template demo',
    width: 640,
    height: 360,
    fps: 30,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 640, height: 360, hasAudio: false }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
  });
}

function run(project: Project, ops: OpInvocation[]): Project {
  return applyBatch(project, { author: A, ops }).project;
}

/** A comp with a 2 s title text clip and a 2 s shape bar, ready to become a template. */
function withTitleComp(): Project {
  let project = run(fixture(), [{ op: 'comp.add', args: { id: 'cmp_title', name: 'Title' } }]);
  const comp = project.compositions[0]!;
  const trackId = comp.tracks[0]!.id;
  project = run(project, [
    { op: 'clip.add', args: { id: 'clp_title', trackId, start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } } },
    {
      op: 'clip.add',
      args: {
        id: 'clp_bar',
        trackId,
        start: 0,
        duration: 2,
        shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.8 }, size: { w: 0.6, h: 0.08 }, fill: { enabled: true, color: '#FF8800', opacity: 1, gradient: null } }] },
      },
    },
  ]);
  return project;
}

const TITLE_PROPS = [
  { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
  { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
  { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
  { id: 'bar', label: 'Bar colour', target: { clipId: 'clp_bar', property: 'fill' } },
  { id: 'length', label: 'Length', target: { clipId: 'clp_bar', property: 'duration' }, default: 2, minimum: 0.5, maximum: 10 },
];

function withTemplate(): Project {
  return run(withTitleComp(), [{ op: 'template.add', args: { id: 'tpl_title', name: 'Title package', comp: 'cmp_title', properties: TITLE_PROPS } }]);
}

describe('template ops', () => {
  it('registers template.add, template.update and template.remove as batch-only ops', () => {
    for (const name of ['template.add', 'template.update', 'template.remove']) {
      expect(opNames()).toContain(name);
      expect(getOp(name).expose).toBe(false);
    }
  });

  it('adds a template over a comp and reads omitted defaults from the clips', () => {
    const project = withTemplate();
    expect(project.templates).toHaveLength(1);
    const template = project.templates[0]!;
    expect(template).toMatchObject({ id: 'tpl_title', name: 'Title package', compId: 'cmp_title' });
    expect(template.properties.map((prop) => [prop.id, prop.default])).toEqual([
      ['title', 'Title'],
      ['accent', '#FFCC00'],
      ['size', 64],
      ['bar', '#ff8800'],
      ['length', 2],
    ]);
    expect(template.properties[2]).toMatchObject({ minimum: 24, maximum: 120 });
  });

  it('generates a template id when none is given', () => {
    const project = run(withTitleComp(), [{ op: 'template.add', args: { name: 'Auto', comp: 'cmp_title', properties: [TITLE_PROPS[0]!] } }]);
    expect(project.templates[0]!.id).toMatch(/^tpl_[0-9a-z]{8}$/);
  });

  it('refuses a second template on one comp, a missing comp, a missing clip, a wrong clip kind, duplicate ids and bad defaults', () => {
    const taken = withTemplate();
    expect(() => run(taken, [{ op: 'template.add', args: { name: 'Again', comp: 'cmp_title', properties: [TITLE_PROPS[0]!] } }])).toThrow(/already has template/);
    const project = withTitleComp();
    const add = (args: Record<string, unknown>) => () => run(project, [{ op: 'template.add', args: args as never }]);
    expect(add({ name: 'Missing', comp: 'cmp_nope', properties: [TITLE_PROPS[0]!] })).toThrow(/No composition cmp_nope/);
    expect(add({ name: 'No clip', comp: 'cmp_title', properties: [{ id: 'x', label: 'X', target: { clipId: 'clp_nope', property: 'text' } }] })).toThrow(/does not have/);
    expect(add({ name: 'Wrong kind', comp: 'cmp_title', properties: [{ id: 'x', label: 'X', target: { clipId: 'clp_bar', property: 'text' } }] })).toThrow(/not a text clip/);
    expect(add({ name: 'Wrong kind', comp: 'cmp_title', properties: [{ id: 'x', label: 'X', target: { clipId: 'clp_title', property: 'fill' } }] })).toThrow(/not a shape clip/);
    expect(add({ name: 'Dup', comp: 'cmp_title', properties: [TITLE_PROPS[0]!, { ...TITLE_PROPS[1]!, id: 'title' }] })).toThrow(/used more than once/);
    expect(add({ name: 'Bad default', comp: 'cmp_title', properties: [{ ...TITLE_PROPS[2]!, default: 500 }] })).toThrow(/above its maximum/);
    expect(add({ name: 'Bad colour', comp: 'cmp_title', properties: [{ ...TITLE_PROPS[1]!, default: 'orange' }] })).toThrow(/must be a colour/);
    const empty = run(project, [{ op: 'template.add', args: { name: 'No props', comp: 'cmp_title', properties: [] } }]);
    expect(empty.templates[0]!.properties).toEqual([]);
  });

  it('holds one template per composition up to MAX_TEMPLATES', () => {
    let project = fixture();
    for (let index = 0; index < MAX_TEMPLATES; index += 1) {
      project = run(project, [{ op: 'comp.add', args: { id: `cmp_${index}`, name: `Comp ${index}` } }]);
      const trackId = project.compositions.find((comp) => comp.id === `cmp_${index}`)!.tracks[0]!.id;
      project = run(project, [
        { op: 'clip.add', args: { id: `clp_${index}`, trackId, start: 0, duration: 1, text: { value: 'T' } } },
        { op: 'template.add', args: { id: `tpl_${index}`, name: `T ${index}`, comp: `cmp_${index}`, properties: [{ id: 'title', label: 'Title', target: { clipId: `clp_${index}`, property: 'text' } }] } },
      ]);
    }
    expect(project.templates).toHaveLength(MAX_TEMPLATES);
    expect(project.templates.every((template, index) => template.id === `tpl_${index}`)).toBe(true);
  });

  it('updates a template name and properties, dropping removed or invalid clip values', () => {
    let project = withTemplate();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello', accent: '#00FF00', size: 80 } } },
    ]);
    project = run(project, [{ op: 'template.update', args: { template: 'tpl_title', name: 'Title v2' } }]);
    expect(project.templates[0]!.name).toBe('Title v2');
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Hello', accent: '#00FF00', size: 80 });
    project = run(project, [
      {
        op: 'template.update',
        args: {
          template: 'tpl_title',
          properties: [
            { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
            { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
          ],
        },
      },
    ]);
    expect(project.templates[0]!.properties.map((prop) => prop.id)).toEqual(['title', 'size']);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Hello', size: 80 });
    project = run(project, [
      {
        op: 'template.update',
        args: {
          template: 'tpl_title',
          properties: [
            { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' } },
            { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 70 },
          ],
        },
      },
    ]);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Hello' });
    expect(() => run(project, [{ op: 'template.update', args: { template: 'tpl_nope', name: 'X' } }])).toThrow(/No template tpl_nope/);
  });

  it('removes a template, refusing while clips carry values unless forced', () => {
    let project = withTemplate();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello' } } },
    ]);
    expect(() => run(project, [{ op: 'template.remove', args: { template: 'tpl_title' } }])).toThrow(/used by 1 clip/);
    const forced = run(project, [{ op: 'template.remove', args: { template: 'tpl_title', force: true } }]);
    expect(forced.templates).toEqual([]);
    expect(forced.compositions.map((comp) => comp.id)).toEqual(['cmp_title']);
    expect(forced.tracks[0]!.clips[0]!.templateValues).toEqual({});
    expect(() => run(forced, [{ op: 'template.remove', args: { template: 'tpl_title' } }])).toThrow(/No template tpl_title/);
  });
});

describe('clip template values', () => {
  it('sets, validates and clears templateValues through clip.add and clip.update', () => {
    let project = withTemplate();
    project = run(project, [
      { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello', size: 80 } } },
    ]);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Hello', size: 80 });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { title: 'World', accent: '#00FF00' } } }]);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'World', accent: '#00FF00' });
    project = run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: null } }]);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({});
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { ghost: 1 } } }])).toThrow(/no exposed property "ghost"/);
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { size: 5 } } }])).toThrow(/must be at least 24/);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_bad', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { accent: 'red' } } }])).toThrow(/must be a colour/);
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_plain', trackId: 'trk_v1', assetId: 'ast_v', start: 0, duration: 2, templateValues: { title: 'x' } } }])).toThrow(/only apply to a composition clip/);
  });

  it('refuses templateValues on a comp without a template and clears them when compId changes', () => {
    let project = withTemplate();
    project = run(project, [
      { op: 'comp.add', args: { id: 'cmp_plain', name: 'Plain' } },
      { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello' } } },
    ]);
    const plainTrack = project.compositions.find((comp) => comp.id === 'cmp_plain')!.tracks[0]!.id;
    project = run(project, [{ op: 'clip.add', args: { id: 'clp_plain_in', trackId: plainTrack, assetId: 'ast_v', start: 0, duration: 2 } }]);
    expect(() => run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', compId: 'cmp_plain' } }])).not.toThrow();
    const switched = run(project, [{ op: 'clip.update', args: { clipId: 'clp_inst', compId: 'cmp_plain' } }]);
    expect(switched.tracks[0]!.clips[0]!.templateValues).toEqual({});
    expect(() => run(project, [{ op: 'clip.add', args: { id: 'clp_plain', trackId: 'trk_v1', compId: 'cmp_plain', start: 0, duration: 2, templateValues: { title: 'x' } } }])).toThrow(/has no template/);
  });

  it('merges templateValues and templates in a three-way merge', () => {
    const base = run(withTemplate(), [
      { op: 'clip.add', args: { id: 'clp_inst', trackId: 'trk_v1', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Base' } } },
    ]);
    const ours = run(base, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { title: 'Ours' } } }]);
    const theirs = run(base, [{ op: 'template.update', args: { template: 'tpl_title', name: 'Theirs v2' } }]);
    const merged = mergeProjects(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Ours' });
    expect(merged.project.templates[0]!.name).toBe('Theirs v2');
    const clash = run(base, [{ op: 'clip.update', args: { clipId: 'clp_inst', templateValues: { title: 'Theirs' } } }]);
    const conflicted = mergeProjects(base, ours, clash);
    expect(conflicted.conflicts.map((conflict) => conflict.path)).toContain('tracks/trk_v1/clips/clp_inst/templateValues');
    expect(conflicted.project.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Ours' });
  });
});
