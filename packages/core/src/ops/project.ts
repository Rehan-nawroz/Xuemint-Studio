import { MintditError, ProjectSchema, type Project } from '@mintdit/schema';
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
  })
  .strict()
  .refine((args) => Object.values(args).some((value) => value !== undefined), {
    message: 'pass at least one of name, width, height, fps, background',
  });

export type ProjectUpdateArgs = z.infer<typeof projectUpdateArgs>;

/** Film settings only: clip times are timeline seconds and do not move when the canvas changes. */
export const projectUpdate = defineOp<ProjectUpdateArgs>({
  name: 'project.update',
  description: 'Change the film settings: name, canvas size, frame rate or background.',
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
    const parsed = ProjectSchema.safeParse(next);
    if (!parsed.success) {
      throw new MintditError('INVALID_ARGS', `Invalid film settings: ${parsed.error.issues.map((i) => i.message).join('; ')}`, {
        issues: parsed.error.issues,
      });
    }
    return parsed.data;
  },
});
