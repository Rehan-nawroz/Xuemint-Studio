import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { defineOp } from './registry.js';

export const lutRemoveArgs = z.object({ lutId: z.string().min(1).describe('The imported LUT to drop from the project.') }).strict();

export type LutRemoveArgs = z.infer<typeof lutRemoveArgs>;

/**
 * Removing a LUT record keeps the `.cube` file under `luts/` (the store never deletes media files
 * on an operation either); grades that still name the LUT simply skip it.
 */
export const lutRemove = defineOp<LutRemoveArgs>({
  name: 'lut.remove',
  description: 'Remove an imported .cube LUT from the project document; grades that referenced it stop applying it.',
  schema: lutRemoveArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const lut = project.luts.find((candidate) => candidate.id === args.lutId);
    if (!lut) {
      throw new XuemintError('INVALID_ARGS', `LUT ${args.lutId} is not imported in this project.`, { lutId: args.lutId });
    }
    return { ...project, luts: project.luts.filter((candidate) => candidate.id !== lut.id) };
  },
});
