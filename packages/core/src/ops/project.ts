import { ColorSettingsUpdateSchema, XuemintError, ProjectSchema, mergeColor, parseProject, type Project } from '@xuemint/schema';
import { mergeProjects } from '../merge.js';
import { z } from 'zod';
import { defineOp } from './registry.js';

const COLOR = /^#[0-9A-Fa-f]{6}$/;

export const projectUpdateArgs = z
  .object({
    name: z.string().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    fps: z.number().finite().positive().max(240).optional(),
    background: z.string().regex(COLOR).optional(),
    transparentBackground: z.boolean().optional(),
    proxies: z.boolean().optional(),
    color: ColorSettingsUpdateSchema.optional(),
  })
  .strict()
  .refine((args) => Object.values(args).some((value) => value !== undefined), {
    message: 'pass at least one of name, width, height, fps, background, transparentBackground, proxies, color',
  });

export type ProjectUpdateArgs = z.infer<typeof projectUpdateArgs>;

/** Film settings only: clip times are timeline seconds and do not move when the canvas changes. */
export const projectUpdate = defineOp<ProjectUpdateArgs>({
  name: 'project.update',
  description: 'Change the film settings: name, canvas size, frame rate, background (six-digit hex colour behind every clip; new projects default to #000000 black), transparent background, proxy media or managed colour (workingSpace, output, float, hdr).',
  schema: projectUpdateArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const next: Project = { ...project };
    if (args.name !== undefined) next.name = args.name;
    if (args.width !== undefined) next.width = args.width;
    if (args.height !== undefined) next.height = args.height;
    if (args.fps !== undefined) next.fps = args.fps;
    if (args.background !== undefined) next.background = args.background;
    if (args.transparentBackground !== undefined) next.transparentBackground = args.transparentBackground;
    if (args.proxies !== undefined) next.proxies = args.proxies;
    if (args.color !== undefined) next.color = mergeColor(project.color, args.color);
    const parsed = ProjectSchema.safeParse(next);
    if (!parsed.success) {
      throw new XuemintError('INVALID_ARGS', `Invalid film settings: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    return parsed.data;
  },
});

export const projectReplaceArgs = z
  .object({ project: z.unknown() })
  .strict()
  .refine((args) => args.project !== undefined, { message: 'project is required' });

export type ProjectReplaceArgs = z.infer<typeof projectReplaceArgs>;

/**
 * The agent's whole-document write. It does not overwrite: it merges against the document the
 * batch was built on, so work the person did in the meantime survives, and a field both sides
 * changed keeps the person's value.
 */
export const projectReplace = defineOp<ProjectReplaceArgs>({
  name: 'project.replace',
  description:
    'Replace the whole document by merging it against the revision the batch was built on; a field both sides changed keeps the current value.',
  schema: projectReplaceArgs,
  readOnly: false,
  destructive: false,
  apply(project, args, ctx) {
    if (!ctx.base) {
      throw new XuemintError(
        'INVALID_ARGS',
        'project.replace needs the document the batch was built on; send baseRevision so the merge has a base.',
        { op: 'project.replace' },
      );
    }
    const theirs = parseProject(args.project);
    const merged = mergeProjects(ctx.base, project, theirs);
    return { ...merged.project, revision: project.revision, updatedAt: project.updatedAt };
  },
});
