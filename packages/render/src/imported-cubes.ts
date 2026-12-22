import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { parseCube, type CubeLut, type Project } from '@xuemint/schema';

/** Write the generated `.cube` files the graph names; called before ffmpeg starts. */
export async function writeCubes(cubes: readonly { path: string; text: string }[]): Promise<void> {
  for (const cube of cubes) {
    await mkdir(dirname(cube.path), { recursive: true });
    await writeFile(cube.path, cube.text, 'utf8');
  }
}

/** Remove the generated `.cube` files; safe to call when some were never written. */
export async function removeCubes(cubes: readonly { path: string }[]): Promise<void> {
  for (const cube of cubes) await rm(cube.path, { force: true });
}

/**
 * Read the project's imported `.cube` LUTs into parsed tables keyed by lut id. A missing or
 * malformed file is skipped rather than failing the render, so a grade naming it keeps its
 * other sections and every other LUT still works.
 */
export async function readImportedCubes(project: Project, projectDir: string): Promise<Map<string, CubeLut>> {
  const cubes = new Map<string, CubeLut>();
  for (const lut of project.luts) {
    try {
      const path = isAbsolute(lut.path) ? lut.path : join(projectDir, lut.path);
      cubes.set(lut.id, parseCube(await readFile(path, 'utf8')));
    } catch {
      // Skip this LUT record.
    }
  }
  return cubes;
}
