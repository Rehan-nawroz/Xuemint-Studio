import { z } from 'zod';
import { findComp } from './compositions.js';
import type { Clip, Composition, Project } from './project.js';

/**
 * Reusable templates / Essential Properties (A46): a template wraps one composition and exposes a
 * few of its clips' properties as named controls (title text, colour, size, duration, …). A comp
 * clip that plays the template's composition carries `templateValues`; the renderer applies them
 * to a copy of the composition for that instance, so one template can be reused with different
 * values without touching the composition itself.
 */

export const MAX_TEMPLATES = 32;
export const MAX_TEMPLATE_PROPS = 16;

export const TEMPLATE_TARGETS = [
  'text',
  'textColor',
  'textSize',
  'fill',
  'opacity',
  'scale',
  'rotation',
  'x',
  'y',
  'volume',
  'duration',
] as const;
export type TemplateTarget = (typeof TEMPLATE_TARGETS)[number];

export type TemplateValue = string | number | boolean;
export type TemplateValues = Record<string, TemplateValue>;

const COLOR = /^#[0-9A-Fa-f]{6}$/;
const PROP_ID = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export type TemplateTargetKind = 'text' | 'color' | 'number';

/** The value type a target property exposes: text, a #rrggbb colour or a number. */
export function templateTargetKind(property: TemplateTarget): TemplateTargetKind {
  if (property === 'text') return 'text';
  if (property === 'textColor' || property === 'fill') return 'color';
  return 'number';
}

/** The natural range of a numeric target property, or null for text and colour targets. */
export function templateTargetRange(property: TemplateTarget): { min: number; max: number } | null {
  switch (property) {
    case 'textSize':
      return { min: 1, max: 400 };
    case 'opacity':
      return { min: 0, max: 1 };
    case 'scale':
      return { min: 0.05, max: 10 };
    case 'rotation':
      return { min: -360, max: 360 };
    case 'x':
    case 'y':
      return { min: 0, max: 1 };
    case 'volume':
      return { min: 0, max: 4 };
    case 'duration':
      return { min: 0.01, max: 3600 };
    default:
      return null;
  }
}

/** True when the target property exists on this clip (text targets need a text clip, fill a shape clip). */
export function templateTargetApplies(clip: Pick<Clip, 'text' | 'shape'>, property: TemplateTarget): boolean {
  if (property === 'text' || property === 'textColor' || property === 'textSize') return clip.text !== null;
  if (property === 'fill') return clip.shape !== null;
  return true;
}

/** The clip's current value for a target property, used as the default when a template omits one. */
export function templateTargetValue(clip: Clip, property: TemplateTarget): TemplateValue {
  switch (property) {
    case 'text':
      return clip.text?.value ?? '';
    case 'textColor':
      return clip.text?.color ?? '#FFFFFF';
    case 'textSize':
      return clip.text?.fontSize ?? 48;
    case 'fill':
      return clip.shape?.shapes[0]?.fill.color ?? '#FFFFFF';
    case 'opacity':
      return clip.opacity;
    case 'scale':
      return clip.scale;
    case 'rotation':
      return clip.rotation;
    case 'x':
      return clip.x;
    case 'y':
      return clip.y;
    case 'volume':
      return clip.volume;
    case 'duration':
      return clip.duration;
  }
}

export type TemplateProperty = {
  id: string;
  label: string;
  target: { clipId: string; property: TemplateTarget };
  default: TemplateValue;
  minimum?: number;
  maximum?: number;
  description?: string;
};

export type Template = {
  id: string;
  name: string;
  compId: string;
  properties: TemplateProperty[];
};

function propertyLabel(prop: Pick<TemplateProperty, 'id'>): string {
  return `Property "${prop.id}"`;
}

/** The first problem with one exposed property's default or bounds, or null when it is valid. */
export function templatePropertyProblem(prop: TemplateProperty): string | null {
  const kind = templateTargetKind(prop.target.property);
  const label = propertyLabel(prop);
  if (kind === 'text') {
    if (prop.minimum !== undefined || prop.maximum !== undefined) return `${label} can only have a minimum or maximum when it is a number.`;
    return typeof prop.default === 'string' ? null : `${label} default must be text.`;
  }
  if (kind === 'color') {
    if (prop.minimum !== undefined || prop.maximum !== undefined) return `${label} can only have a minimum or maximum when it is a number.`;
    if (typeof prop.default !== 'string' || !COLOR.test(prop.default)) return `${label} default must be a colour like #ff8800.`;
    return null;
  }
  const range = templateTargetRange(prop.target.property)!;
  if (prop.minimum !== undefined && prop.minimum < range.min) return `${label} minimum is below the smallest allowed value (${range.min}).`;
  if (prop.maximum !== undefined && prop.maximum > range.max) return `${label} maximum is above the largest allowed value (${range.max}).`;
  if (prop.minimum !== undefined && prop.maximum !== undefined && prop.minimum > prop.maximum) return `${label} minimum is above its maximum.`;
  if (typeof prop.default !== 'number' || !Number.isFinite(prop.default)) return `${label} default must be a number.`;
  const low = prop.minimum ?? range.min;
  const high = prop.maximum ?? range.max;
  if (prop.default < low) return `${label} default is below its minimum.`;
  if (prop.default > high) return `${label} default is above its maximum.`;
  return null;
}

/** The first problem with one value against a property's type and bounds, or null when it fits. */
export function templateValueRangeProblem(prop: TemplateProperty, value: TemplateValue): string | null {
  const kind = templateTargetKind(prop.target.property);
  const label = propertyLabel(prop);
  if (kind === 'text') return typeof value === 'string' ? null : `${label} must be text.`;
  if (kind === 'color') {
    return typeof value === 'string' && COLOR.test(value) ? null : `${label} must be a colour like #ff8800.`;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${label} must be a number.`;
  if (prop.minimum !== undefined && value < prop.minimum) return `${label} must be at least ${prop.minimum}.`;
  if (prop.maximum !== undefined && value > prop.maximum) return `${label} must be at most ${prop.maximum}.`;
  const range = templateTargetRange(prop.target.property)!;
  if (value < range.min) return `${label} must be at least ${range.min}.`;
  if (value > range.max) return `${label} must be at most ${range.max}.`;
  return null;
}

export const TemplatePropertySchema = z
  .object({
    id: z.string().regex(PROP_ID, { message: 'Property ids start with a letter and use letters, digits and underscores (max 40).' }),
    label: z.string().min(1).max(60),
    target: z
      .object({
        clipId: z.string().min(1).describe('The clip inside the template composition whose property is exposed.'),
        property: z.enum(TEMPLATE_TARGETS).describe('Which clip property is exposed: text, textColor, textSize, fill, opacity, scale, rotation, x, y, volume or duration.'),
      })
      .strict(),
    default: z.union([z.string().max(400), z.number().finite(), z.boolean()]).describe('Value a new instance starts with; must match the target type and range.'),
    minimum: z.number().finite().optional().describe('Smallest allowed number (number targets only).'),
    maximum: z.number().finite().optional().describe('Largest allowed number (number targets only).'),
    description: z.string().max(200).optional(),
  })
  .strict()
  .superRefine((prop, ctx) => {
    const problem = templatePropertyProblem(prop as TemplateProperty);
    if (problem !== null) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['default'], message: problem });
  });

export const TemplateSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(100),
    compId: z.string().min(1).describe('The composition this template exposes.'),
    properties: z.array(TemplatePropertySchema).max(MAX_TEMPLATE_PROPS),
  })
  .strict()
  .superRefine((template, ctx) => {
    const seen = new Set<string>();
    for (const prop of template.properties) {
      if (seen.has(prop.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['properties'], message: `Property id "${prop.id}" is used more than once in template ${template.id}.` });
      }
      seen.add(prop.id);
    }
  });

export const TemplateValueSchema = z.union([z.string().max(400), z.number().finite(), z.boolean()]);
export const TemplateValuesSchema = z.record(TemplateValueSchema).default({});

/** The first problem with a set of values against a template's exposed properties, or null. */
export function templateValueProblem(template: Pick<Template, 'id' | 'properties'>, values: TemplateValues): string | null {
  const props = new Map(template.properties.map((prop) => [prop.id, prop]));
  for (const [key, value] of Object.entries(values)) {
    const prop = props.get(key);
    if (prop === undefined) return `Template ${template.id} has no exposed property "${key}".`;
    const problem = templateValueRangeProblem(prop, value);
    if (problem !== null) return problem;
  }
  return null;
}

export function findTemplate(project: Pick<Project, 'templates'>, templateId: string): Template | undefined {
  return (project.templates ?? []).find((template) => template.id === templateId);
}

/** The template that exposes a composition, or undefined when the comp is a plain composition. */
export function templateOfComp(project: Pick<Project, 'templates'>, compId: string): Template | undefined {
  return (project.templates ?? []).find((template) => template.compId === compId);
}

/** The values a fresh instance starts with: every exposed property's default. */
export function templateDefaults(template: Pick<Template, 'properties'>): TemplateValues {
  const values: TemplateValues = {};
  for (const prop of template.properties) values[prop.id] = prop.default;
  return values;
}

/** The effective values of one instance: the template's defaults overridden by the clip's values. */
export function templateClipValues(clip: Pick<Clip, 'templateValues'>, template: Pick<Template, 'properties'>): TemplateValues {
  const values = templateDefaults(template);
  const overrides = clip.templateValues ?? {};
  for (const prop of template.properties) {
    const value = overrides[prop.id];
    if (value !== undefined) values[prop.id] = value;
  }
  return values;
}

function applyTemplateTarget(clip: Clip, property: TemplateTarget, value: TemplateValue): Clip {
  switch (property) {
    case 'text':
      return { ...clip, text: { ...clip.text!, value: String(value) } };
    case 'textColor':
      return { ...clip, text: { ...clip.text!, color: String(value) } };
    case 'textSize':
      return { ...clip, text: { ...clip.text!, fontSize: Number(value) } };
    case 'fill':
      return {
        ...clip,
        shape: {
          ...clip.shape!,
          shapes: clip.shape!.shapes.map((shape, index) =>
            index === 0 ? { ...shape, fill: { ...shape.fill, color: String(value) } } : shape,
          ),
        },
      };
    default:
      return { ...clip, [property]: Number(value) };
  }
}

/** A copy of the composition with the template's bound clip properties set to the instance's values. */
export function applyTemplateValues(comp: Composition, template: Pick<Template, 'properties'>, values: TemplateValues): Composition {
  const effective = templateClipValues({ templateValues: values }, template);
  const byClip = new Map<string, Array<{ property: TemplateTarget; value: TemplateValue }>>();
  for (const prop of template.properties) {
    const value = effective[prop.id];
    if (value === undefined) continue;
    const list = byClip.get(prop.target.clipId) ?? [];
    list.push({ property: prop.target.property, value });
    byClip.set(prop.target.clipId, list);
  }
  const tracks = comp.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => {
      const overrides = byClip.get(clip.id);
      if (overrides === undefined) return clip;
      let next = clip;
      for (const { property, value } of overrides) next = applyTemplateTarget(next, property, value);
      return next;
    }),
  }));
  return { ...comp, tracks };
}

function formatTemplateValue(value: TemplateValue): string {
  if (typeof value !== 'string') return String(value);
  return /\s|["',[\]]/.test(value) ? JSON.stringify(value) : value;
}

/** One-line description of a template instance for the timeline: `template Title [title="Hello", accent=#ff8800]`. */
export function describeTemplateClip(clip: Pick<Clip, 'templateValues'>, template: Pick<Template, 'name' | 'properties'>): string {
  const values = clip.templateValues ?? {};
  const parts = template.properties
    .filter((prop) => values[prop.id] !== undefined)
    .map((prop) => `${prop.id}=${formatTemplateValue(values[prop.id]!)}`);
  return parts.length === 0 ? `template ${template.name}` : `template ${template.name} [${parts.join(', ')}]`;
}

/** One-line description of a template declaration for the timeline. */
export function describeTemplate(template: Pick<Template, 'id' | 'name' | 'compId' | 'properties'>): string {
  return `${template.id} "${template.name}" comp ${template.compId} [${template.properties.map((prop) => prop.id).join(', ')}]`;
}

/**
 * The first structural problem with a project's templates or clip template values, or null when
 * they are sound: duplicate ids, too many templates, a missing comp, two templates on one comp,
 * a target clip or property that does not exist, a bad default, or a clip carrying values that
 * its composition's template does not declare.
 */
export function templateProblem(project: Pick<Project, 'templates' | 'compositions' | 'tracks'>): string | null {
  const templates = project.templates ?? [];
  if (templates.length > MAX_TEMPLATES) {
    return `A project holds at most ${MAX_TEMPLATES} templates; this one has ${templates.length}.`;
  }
  const ids = new Set<string>();
  const byComp = new Map<string, string>();
  for (const template of templates) {
    if (ids.has(template.id)) return `Template id ${template.id} is used more than once.`;
    ids.add(template.id);
    const comp = findComp(project, template.compId);
    if (comp === undefined) {
      return `Template ${template.id} points at composition ${template.compId}, which this project does not have.`;
    }
    const existing = byComp.get(template.compId);
    if (existing !== undefined) {
      return `Composition ${template.compId} already has template ${existing}; a composition has at most one template.`;
    }
    byComp.set(template.compId, template.id);
    const propIds = new Set<string>();
    for (const prop of template.properties) {
      if (propIds.has(prop.id)) return `Property id "${prop.id}" is used more than once in template ${template.id}.`;
      propIds.add(prop.id);
      const problem = templatePropertyProblem(prop);
      if (problem !== null) return `Template ${template.id}: ${problem}`;
      const clip = comp.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === prop.target.clipId);
      if (clip === undefined) {
        return `Template ${template.id} exposes clip ${prop.target.clipId}, which composition ${comp.id} does not have.`;
      }
      if (!templateTargetApplies(clip, prop.target.property)) {
        const needs = prop.target.property === 'fill' ? 'a shape clip' : 'a text clip';
        return `Template ${template.id} binds "${prop.id}" to ${prop.target.property} on clip ${clip.id}, which is not ${needs}.`;
      }
    }
  }
  const allClips: Array<{ clip: Clip; where: string }> = [];
  for (const track of project.tracks) for (const clip of track.clips) allClips.push({ clip, where: '' });
  for (const comp of project.compositions) {
    for (const track of comp.tracks) for (const clip of track.clips) allClips.push({ clip, where: ` in composition ${comp.id}` });
  }
  for (const { clip, where } of allClips) {
    const values = clip.templateValues ?? {};
    if (Object.keys(values).length === 0) continue;
    if (clip.compId === null) return `Clip ${clip.id}${where} carries template values but is not a composition clip.`;
    const template = templates.find((candidate) => candidate.compId === clip.compId);
    if (template === undefined) {
      return `Clip ${clip.id}${where} carries template values but composition ${clip.compId} has no template.`;
    }
    const problem = templateValueProblem(template, values);
    if (problem !== null) return `Clip ${clip.id}${where}: ${problem}`;
  }
  return null;
}

/** The first problem with a clip's template values against the template of its composition, or null. */
export function clipTemplateValuesProblem(
  project: Pick<Project, 'templates'>,
  compId: string | null,
  values: TemplateValues,
): string | null {
  if (Object.keys(values).length === 0) return null;
  if (compId === null) return 'Template values only apply to a composition clip; set compId to a template composition first.';
  const template = templateOfComp(project, compId);
  if (template === undefined) return `Composition ${compId} has no template; remove templateValues or use a template composition.`;
  return templateValueProblem(template, values);
}
