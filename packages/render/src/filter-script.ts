import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Windows caps a whole process command line at 32,767 characters, and a project with many
 * graded, non-linear VFX clips compiles a filter graph far past that. Short graphs stay inline
 * (easier to read in logs); longer ones are written to a script file ffmpeg reads with
 * `-/filter_complex <file>` (ffmpeg 7+; the old `-filter_complex_script` flag was removed in 9).
 */
export const FILTER_INLINE_LIMIT = 12000;

/** Filter-graph arguments for ffmpeg: inline when short, through a script file when long. */
export async function filterComplexArgs(
  complex: string,
  scriptPath: string,
): Promise<{ args: string[]; script: string | null }> {
  if (complex.length <= FILTER_INLINE_LIMIT) return { args: ['-filter_complex', complex], script: null };
  await mkdir(dirname(scriptPath), { recursive: true });
  await writeFile(scriptPath, complex, 'utf8');
  return { args: ['-/filter_complex', scriptPath], script: scriptPath };
}
