import {
  MAX_TEMPLATES,
  MAX_TEMPLATE_PROPS,
  TemplatePropertySchema,
  TemplateSchema,
  TEMPLATE_TARGETS,
  XuemintError,
  newId,
  templateOfComp,
  templatePropertyProblem,
  templateTargetApplies,
  templateTargetValue,
  templateValueProblem,
  type Project,
  type Template,
  type TemplateProperty,
  type TemplateValue,
  type Track,
} from '@xuemint/schema';
import { z } from 'zod';
import { allTracks, findComposition } from './lookup.js';
import { defineOp } from './registry.js';

const propertyArgs = z
  .object({
    id: z.string().min(1).describe('Property id used in templateValues (starts with a letter; letters, digits and underscores, max 40).'),
    label: z.string().min(1).max(60).describe('Human label shown in the inspector.'),
    target: z
      .object({
        clipId: z.string().min(1).describe('The clip inside the template composition whose property is exposed.'),
        property: z.enum(TEMPLATE_TARGETS).describe('Which clip property is exposed: text, textColor, textSize, fill, opacity, scale, rotation, x, y, volume or duration.'),
      })
      .strict(),
    default: z
      .union([z.string(), z.number().finite(), z.boolean()])
      .optional()
      .describe("Starting value for a new instance; omit to read the clip's current value."),
    minimum: z.number().finite().optional().describe('Smallest allowed number (number targets only).'),
    maximum: z.number().finite().optional().describe('Largest allowed number (number targets only).'),
    description: z.string().max(200).optional(),
  })
  .strict();

function buildProperties(project: Project, compId: string, args: z.infer<typeof propertyArgs>[]): TemplateProperty[] {
  const comp = findComposition(project, compId);
  const clips = comp.tracks.flatMap((track) => track.clips);
  const seen = new Set<string>();
  const properties: TemplateProperty[] = [];
  for (const arg of args) {
    if (seen.has(arg.id)) {
      throw new XuemintError('INVALID_ARGS', `Property id "${arg.id}" is used more than once.`, { property: arg.id });
    }
    seen.add(arg.id);
    const clip = clips.find((candidate) => candidate.id === arg.target.clipId);
    if (clip === undefined) {
      throw new XuemintError('INVALID_ARGS', `Template exposes clip ${arg.target.clipId}, which composition ${comp.id} does not have.`, {
        compId: comp.id,
        clipId: arg.target.clipId,
      });
    }
    if (!templateTargetApplies(clip, arg.target.property)) {
      const needs = arg.target.property === 'fill' ? 'a shape clip' : 'a text clip';
      throw new XuemintError(
        'INVALID_ARGS',
        `Property "${arg.id}" binds ${arg.target.property} on clip ${clip.id}, which is not ${needs}.`,
        { clipId: clip.id, property: arg.target.property },
      );
    }
    const value: TemplateValue = arg.default ?? templateTargetValue(clip, arg.target.property);
    const property: TemplateProperty = {
      id: arg.id,
      label: arg.label,
      target: { clipId: arg.target.clipId, property: arg.target.property },
      default: value,
      ...(arg.minimum === undefined ? {} : { minimum: arg.minimum }),
      ...(arg.maximum === undefined ? {} : { maximum: arg.maximum }),
      ...(arg.description === undefined ? {} : { description: arg.description }),
    };
    const parsed = TemplatePropertySchema.safeParse(property);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', parsed.error.issues.map((issue) => issue.message).join('; '), {
        property: arg.id,
        issues: parsed.error.issues,
      });
    }
    const problem = templatePropertyProblem(parsed.data as TemplateProperty);
    if (problem !== null) throw new XuemintError('INVALID_ARGS', problem, { property: arg.id });
    properties.push(parsed.data as TemplateProperty);
  }
  return properties;
}

export const templateAddArgs = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1).max(100).describe('Display name for the template.'),
    comp: z.string().min(1).describe('The composition to expose (from comp.add).'),
    properties: z
      .array(propertyArgs)
      .max(MAX_TEMPLATE_PROPS)
      .default([])
      .describe('The exposed controls: one per clip property a client may edit (title text, colour, size, duration, …).'),
  })
  .strict();

export type TemplateAddArgs = z.infer<typeof templateAddArgs>;

/**
 * A template is a composition plus a few exposed clip properties (Essential Properties): a comp
 * clip that plays the template's composition carries `templateValues`, and the renderer applies
 * them to a copy of the composition for that instance.
 */
export const templateAdd = defineOp<TemplateAddArgs>({
  name: 'template.add',
  description:
    'Expose a composition as a reusable template: {name, comp, properties [{id, label, target: {clipId, property}, default?, minimum?, maximum?}]}. Targets: text, textColor, textSize (text clips), fill (shape clips), opacity, scale, rotation, x, y, volume, duration (any clip). Omit default to read the clip\'s current value. A composition has at most one template; place an instance with clip.add {compId, templateValues} and edit it with clip.update {templateValues}.',
  schema: templateAddArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const comp = findComposition(project, args.comp);
    const existing = templateOfComp(project, comp.id);
    if (existing !== undefined) {
      throw new XuemintError('INVALID_ARGS', `Composition ${comp.id} already has template ${existing.id}; a composition has at most one template.`, {
        compId: comp.id,
        templateId: existing.id,
      });
    }
    if (project.templates.length >= MAX_TEMPLATES) {
      throw new XuemintError('INVALID_ARGS', `A project holds at most ${MAX_TEMPLATES} templates.`, { limit: MAX_TEMPLATES });
    }
    const id = args.id ?? newId('tpl');
    if (project.templates.some((template) => template.id === id)) {
      throw new XuemintError('INVALID_ARGS', `Template id ${id} is already used in this project.`, { templateId: id });
    }
    const properties = buildProperties(project, comp.id, args.properties);
    const parsed = TemplateSchema.safeParse({ id, name: args.name, compId: comp.id, properties });
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', parsed.error.issues.map((issue) => issue.message).join('; '), {
        issues: parsed.error.issues,
      });
    }
    return { ...project, templates: [...project.templates, parsed.data as Template] };
  },
});

export const templateUpdateArgs = z
  .object({
    template: z.string().min(1).describe('The template to change.'),
    name: z.string().min(1).max(100).optional().describe('New display name.'),
    properties: z
      .array(propertyArgs)
      .max(MAX_TEMPLATE_PROPS)
      .optional()
      .describe('Replacement exposed controls; clip values for removed or now-invalid properties are dropped.'),
  })
  .strict();

export type TemplateUpdateArgs = z.infer<typeof templateUpdateArgs>;

export const templateUpdate = defineOp<TemplateUpdateArgs>({
  name: 'template.update',
  description:
    'Rename a template or replace its exposed properties. Clip templateValues for properties that are removed or no longer valid are dropped so the project stays valid.',
  schema: templateUpdateArgs,
  readOnly: false,
  destructive: false,
  expose: false,
  apply(project, args) {
    const template = project.templates.find((candidate) => candidate.id === args.template);
    if (template === undefined) {
      throw new XuemintError('TEMPLATE_NOT_FOUND', `No template ${args.template} in this project.`, { templateId: args.template });
    }
    const properties = args.properties === undefined ? template.properties : buildProperties(project, template.compId, args.properties);
    const next: Template = { ...template, name: args.name ?? template.name, properties };
    const parsed = TemplateSchema.safeParse(next);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', parsed.error.issues.map((issue) => issue.message).join('; '), {
        issues: parsed.error.issues,
      });
    }
    const clean = parsed.data as Template;
    const strip = (tracks: Track[]): Track[] =>
      tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.compId !== clean.compId) return clip;
          const kept: Record<string, TemplateValue> = {};
          for (const [key, value] of Object.entries(clip.templateValues)) {
            if (templateValueProblem(clean, { [key]: value }) === null) kept[key] = value;
          }
          return Object.keys(kept).length === Object.keys(clip.templateValues).length ? clip : { ...clip, templateValues: kept };
        }),
      }));
    return {
      ...project,
      tracks: strip(project.tracks),
      compositions: project.compositions.map((comp) => (comp.id === clean.compId ? { ...comp, tracks: strip(comp.tracks) } : comp)),
      templates: project.templates.map((candidate) => (candidate.id === clean.id ? clean : candidate)),
    };
  },
});

export const templateRemoveArgs = z
  .object({
    template: z.string().min(1).describe('The template to remove.'),
    force: z.boolean().optional().describe('Clear template values on clips that carry them instead of refusing.'),
  })
  .strict();

export type TemplateRemoveArgs = z.infer<typeof templateRemoveArgs>;

export const templateRemove = defineOp<TemplateRemoveArgs>({
  name: 'template.remove',
  description:
    'Remove a template (its composition stays). Refuses while any clip carries template values for it unless forced; force clears those values.',
  schema: templateRemoveArgs,
  readOnly: false,
  destructive: true,
  expose: false,
  apply(project, args) {
    const template = project.templates.find((candidate) => candidate.id === args.template);
    if (template === undefined) {
      throw new XuemintError('TEMPLATE_NOT_FOUND', `No template ${args.template} in this project.`, { templateId: args.template });
    }
    const holders = allTracks(project).flatMap((track) =>
      track.clips.filter((clip) => clip.compId === template.compId && Object.keys(clip.templateValues).length > 0),
    );
    if (holders.length > 0 && !args.force) {
      throw new XuemintError(
        'TEMPLATE_IN_USE',
        `Template ${template.id} is used by ${holders.length} clip(s) with values; remove them or pass force.`,
        { templateId: template.id, clipIds: holders.map((clip) => clip.id) },
      );
    }
    const clear = (tracks: Track[]): Track[] =>
      tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.compId === template.compId && Object.keys(clip.templateValues).length > 0 ? { ...clip, templateValues: {} } : clip,
        ),
      }));
    return {
      ...project,
      tracks: clear(project.tracks),
      compositions: project.compositions.map((comp) => ({ ...comp, tracks: clear(comp.tracks) })),
      templates: project.templates.filter((candidate) => candidate.id !== template.id),
    };
  },
});
