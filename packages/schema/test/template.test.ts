import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseProject, type Project } from '../src/project.js';
import {
  MAX_TEMPLATES,
  TemplatePropertySchema,
  TemplateSchema,
  applyTemplateValues,
  describeTemplate,
  describeTemplateClip,
  templateClipValues,
  templateDefaults,
  templateOfComp,
  templateProblem,
  templatePropertyProblem,
  templateTargetApplies,
  templateTargetKind,
  templateTargetRange,
  templateTargetValue,
  templateValueProblem,
} from '../src/template.js';

function baseProject(): Project {
  return parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_tpl',
    name: 'Template Film',
    width: 640,
    height: 360,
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
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 10, width: 640, height: 360, hasAudio: false }],
    compositions: [
      {
        id: 'cmp_title',
        name: 'Title',
        tracks: [
          {
            id: 'trk_t',
            kind: 'video',
            name: 'Video',
            clips: [
              { id: 'clp_title', start: 0, duration: 2, text: { value: 'Title', color: '#FFFFFF', fontSize: 64 } },
              { id: 'clp_bar', start: 0, duration: 2, shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.8 }, size: { w: 0.6, h: 0.08 }, fill: { enabled: true, color: '#FF8800', opacity: 1, gradient: null } }] } },
            ],
          },
        ],
      },
    ],
    templates: [
      {
        id: 'tpl_title',
        name: 'Title package',
        compId: 'cmp_title',
        properties: [
          { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Title' },
          { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' },
          { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 },
          { id: 'bar', label: 'Bar colour', target: { clipId: 'clp_bar', property: 'fill' }, default: '#FF8800' },
          { id: 'length', label: 'Length', target: { clipId: 'clp_bar', property: 'duration' }, default: 2, minimum: 0.5, maximum: 10 },
        ],
      },
    ],
    revision: 1,
    updatedAt: '2026-12-27T00:00:00.000Z',
  });
}

describe('template targets', () => {
  it('maps each target to its kind and range', () => {
    expect(templateTargetKind('text')).toBe('text');
    expect(templateTargetKind('textColor')).toBe('color');
    expect(templateTargetKind('fill')).toBe('color');
    expect(templateTargetKind('textSize')).toBe('number');
    expect(templateTargetKind('opacity')).toBe('number');
    expect(templateTargetRange('text')).toBeNull();
    expect(templateTargetRange('textColor')).toBeNull();
    expect(templateTargetRange('textSize')).toEqual({ min: 1, max: 400 });
    expect(templateTargetRange('opacity')).toEqual({ min: 0, max: 1 });
    expect(templateTargetRange('scale')).toEqual({ min: 0.05, max: 10 });
    expect(templateTargetRange('rotation')).toEqual({ min: -360, max: 360 });
    expect(templateTargetRange('x')).toEqual({ min: 0, max: 1 });
    expect(templateTargetRange('y')).toEqual({ min: 0, max: 1 });
    expect(templateTargetRange('volume')).toEqual({ min: 0, max: 4 });
    expect(templateTargetRange('duration')).toEqual({ min: 0.01, max: 3600 });
  });

  it('applies text targets only to text clips and fill only to shape clips', () => {
    const project = baseProject();
    const comp = project.compositions[0]!;
    const title = comp.tracks[0]!.clips[0]!;
    const bar = comp.tracks[0]!.clips[1]!;
    expect(templateTargetApplies(title, 'text')).toBe(true);
    expect(templateTargetApplies(title, 'fill')).toBe(false);
    expect(templateTargetApplies(bar, 'fill')).toBe(true);
    expect(templateTargetApplies(bar, 'text')).toBe(false);
    expect(templateTargetApplies(bar, 'opacity')).toBe(true);
    expect(templateTargetValue(title, 'text')).toBe('Title');
    expect(templateTargetValue(title, 'textColor')).toBe('#FFFFFF');
    expect(templateTargetValue(title, 'textSize')).toBe(64);
    expect(templateTargetValue(bar, 'fill')).toBe('#ff8800');
    expect(templateTargetValue(bar, 'duration')).toBe(2);
  });
});

describe('template properties and schemas', () => {
  const textProp = { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'Hello' };
  const colorProp = { id: 'accent', label: 'Accent', target: { clipId: 'clp_title', property: 'textColor' }, default: '#FFCC00' };
  const numberProp = { id: 'size', label: 'Size', target: { clipId: 'clp_title', property: 'textSize' }, default: 64, minimum: 24, maximum: 120 };

  it('accepts text, colour and number properties', () => {
    expect(TemplatePropertySchema.parse(textProp)).toMatchObject({ id: 'title', default: 'Hello' });
    expect(TemplatePropertySchema.parse(colorProp).default).toBe('#FFCC00');
    expect(TemplatePropertySchema.parse(numberProp)).toMatchObject({ minimum: 24, maximum: 120 });
  });

  it('refuses wrong defaults, bad bounds and bounds on non-numbers', () => {
    expect(TemplatePropertySchema.safeParse({ ...textProp, default: 5 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...textProp, minimum: 1 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...colorProp, default: 'orange' }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...colorProp, maximum: 2 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, default: 'big' }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, default: 10 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, default: 200 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, minimum: 200, maximum: 100 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, minimum: 0 }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...numberProp, maximum: 500 }).success).toBe(false);
    expect(templatePropertyProblem({ ...numberProp, minimum: 200, maximum: 100 } as never)).toContain('minimum is above its maximum');
    expect(TemplatePropertySchema.safeParse({ ...textProp, id: '1bad' }).success).toBe(false);
    expect(TemplatePropertySchema.safeParse({ ...textProp, target: { clipId: 'clp_title', property: 'blur' } }).success).toBe(false);
  });

  it('allows an empty property list and refuses duplicate property ids', () => {
    expect(TemplateSchema.safeParse({ id: 'tpl', name: 'T', compId: 'cmp', properties: [] }).success).toBe(true);
    const duplicate = TemplateSchema.safeParse({ id: 'tpl', name: 'T', compId: 'cmp', properties: [textProp, { ...colorProp, id: 'title' }] });
    expect(duplicate.success).toBe(false);
    expect(TemplateSchema.safeParse({ id: 'tpl', name: 'T', compId: 'cmp', properties: [textProp, colorProp, numberProp] }).success).toBe(true);
  });

  it('validates values against a template and fills defaults', () => {
    const template = baseProject().templates[0]!;
    expect(templateDefaults(template)).toEqual({ title: 'Title', accent: '#FFCC00', size: 64, bar: '#FF8800', length: 2 });
    expect(templateClipValues({ templateValues: { title: 'Hello', size: 80 } }, template)).toEqual({
      title: 'Hello',
      accent: '#FFCC00',
      size: 80,
      bar: '#FF8800',
      length: 2,
    });
    expect(templateValueProblem(template, { title: 'Hello', size: 80 })).toBeNull();
    expect(templateValueProblem(template, { ghost: 1 })).toContain('has no exposed property "ghost"');
    expect(templateValueProblem(template, { title: 5 })).toContain('must be text');
    expect(templateValueProblem(template, { accent: 'red' })).toContain('must be a colour');
    expect(templateValueProblem(template, { size: 10 })).toContain('must be at least 24');
    expect(templateValueProblem(template, { size: 200 })).toContain('must be at most 120');
    expect(templateValueProblem(template, { size: 'big' })).toContain('must be a number');
    expect(templateValueProblem(template, { length: 0 })).toContain('must be at least 0.5');
  });
});

describe('template application', () => {
  it('overrides the bound clip properties on a copy of the composition', () => {
    const project = baseProject();
    const template = project.templates[0]!;
    const comp = project.compositions[0]!;
    const applied = applyTemplateValues(comp, template, { title: 'Hello', accent: '#00FF00', size: 80, bar: '#0000FF', length: 3 });
    const title = applied.tracks[0]!.clips[0]!;
    const bar = applied.tracks[0]!.clips[1]!;
    expect(title.text).toMatchObject({ value: 'Hello', color: '#00FF00', fontSize: 80 });
    expect(bar.shape!.shapes[0]!.fill.color).toBe('#0000FF');
    expect(bar.duration).toBe(3);
    expect(title.duration).toBe(2);
    expect(comp.tracks[0]!.clips[0]!.text!.value).toBe('Title');
    expect(comp.tracks[0]!.clips[1]!.duration).toBe(2);
  });

  it('falls back to the template defaults for missing values', () => {
    const project = baseProject();
    const template = project.templates[0]!;
    const applied = applyTemplateValues(project.compositions[0]!, template, { title: 'Only title' });
    const title = applied.tracks[0]!.clips[0]!;
    expect(title.text).toMatchObject({ value: 'Only title', color: '#FFCC00', fontSize: 64 });
    expect(applied.tracks[0]!.clips[1]!.shape!.shapes[0]!.fill.color).toBe('#FF8800');
  });

  it('describes templates and instances', () => {
    const project = baseProject();
    const template = project.templates[0]!;
    expect(describeTemplate(template)).toBe('tpl_title "Title package" comp cmp_title [title, accent, size, bar, length]');
    expect(describeTemplateClip({ templateValues: {} }, template)).toBe('template Title package');
    expect(describeTemplateClip({ templateValues: { title: 'Hello world', size: 80 } }, template)).toBe('template Title package [title="Hello world", size=80]');
    expect(templateOfComp(project, 'cmp_title')?.id).toBe('tpl_title');
    expect(templateOfComp(project, 'cmp_other')).toBeUndefined();
  });
});

describe('template project validation', () => {
  it('accepts a sound template project and defaults templates and clip values', () => {
    const project = baseProject();
    expect(templateProblem(project)).toBeNull();
    expect(project.templates).toHaveLength(1);
    expect(project.tracks[0]!.clips[0]!.templateValues).toEqual({});
  });

  it('refuses duplicate ids, two templates on one comp, missing comps and bad targets', () => {
    const project = baseProject();
    const template = project.templates[0]!;
    expect(templateProblem({ ...project, templates: [template, { ...template, compId: 'cmp_other' }] })).toContain('used more than once');
    expect(templateProblem({ ...project, templates: [template, { ...template, id: 'tpl_two' }] })).toContain('already has template');
    expect(templateProblem({ ...project, templates: [{ ...template, compId: 'cmp_missing' }] })).toContain('does not have');
    expect(
      templateProblem({
        ...project,
        templates: [{ ...template, properties: [{ ...template.properties[0]!, target: { clipId: 'clp_missing', property: 'text' } }] }],
      }),
    ).toContain('does not have');
    expect(
      templateProblem({
        ...project,
        templates: [{ ...template, properties: [{ ...template.properties[0]!, target: { clipId: 'clp_bar', property: 'text' } }] }],
      }),
    ).toContain('not a text clip');
    expect(
      templateProblem({
        ...project,
        templates: [{ ...template, properties: [{ ...template.properties[3]!, target: { clipId: 'clp_title', property: 'fill' } }] }],
      }),
    ).toContain('not a shape clip');
    const many = Array.from({ length: MAX_TEMPLATES + 1 }, (_, index) => ({ ...template, id: `tpl_${index}`, compId: `cmp_${index}` }));
    expect(templateProblem({ ...project, templates: many })).toContain(`at most ${MAX_TEMPLATES}`);
  });

  it('refuses template values on clips that are not template instances or carry bad values', () => {
    const project = baseProject();
    const root = project.tracks[0]!.clips[0]!;
    expect(templateProblem({ ...project, tracks: [{ ...project.tracks[0]!, clips: [{ ...root, templateValues: { title: 'x' } }] }] })).toContain('not a composition clip');
    const comp = project.compositions[0]!;
    const withClip = (clip: Record<string, unknown>) => ({
      ...project,
      compositions: [{ ...comp, tracks: [{ ...comp.tracks[0]!, clips: [...comp.tracks[0]!.clips, clip] }] }],
    });
    expect(templateProblem(withClip({ id: 'clp_plain', start: 0, duration: 1, templateValues: { title: 'x' } }) as never)).toContain('has no template');
    expect(templateProblem(withClip({ id: 'clp_inst', start: 0, duration: 1, compId: 'cmp_title', templateValues: { ghost: 1 } }) as never)).toContain('no exposed property "ghost"');
    expect(templateProblem(withClip({ id: 'clp_inst', start: 0, duration: 1, compId: 'cmp_title', templateValues: { size: 5 } }) as never)).toContain('must be at least 24');
  });

  it('parses a project with a template instance and refuses a bad template in parseProject', () => {
    const project = baseProject();
    const withInstance = parseProject({
      ...project,
      tracks: [
        {
          ...project.tracks[0]!,
          clips: [{ id: 'clp_root', compId: 'cmp_title', start: 0, duration: 2, templateValues: { title: 'Hello', size: 80 } }],
        },
      ],
    });
    expect(withInstance.tracks[0]!.clips[0]!.templateValues).toEqual({ title: 'Hello', size: 80 });
    expect(() =>
      parseProject({
        ...project,
        templates: [{ ...project.templates[0]!, properties: [{ ...project.templates[0]!.properties[0]!, default: 5 }] }],
      }),
    ).toThrow();
    expect(() =>
      parseProject({
        ...project,
        templates: [{ ...project.templates[0]!, compId: 'cmp_missing' }],
      }),
    ).toThrow(/does not have/);
  });
});
