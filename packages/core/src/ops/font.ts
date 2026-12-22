import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { defineOp } from './registry.js';

export const fontRemoveArgs = z.object({ fontId: z.string().min(1).describe('The bundled font to drop from the project.') }).strict();

export type FontRemoveArgs = z.infer<typeof fontRemoveArgs>;

/**
 * Removing a font record keeps the file under `fonts/` (the store never deletes media files on
 * an operation either); text that still names the family simply falls back to an installed font.
 */
export const fontRemove = defineOp<FontRemoveArgs>({
  name: 'font.remove',
  description: 'Remove a bundled font from the project document; text that named it falls back to an installed font.',
  schema: fontRemoveArgs,
  readOnly: false,
  destructive: false,
  apply(project, args) {
    const font = project.fonts.find((candidate) => candidate.id === args.fontId);
    if (!font) {
      throw new XuemintError('INVALID_ARGS', `Font ${args.fontId} is not bundled in this project.`, { fontId: args.fontId });
    }
    return { ...project, fonts: project.fonts.filter((candidate) => candidate.id !== font.id) };
  },
});
