import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  fontInstanceFamily,
  instanceVariableFont,
  type Font,
  type FontVariation,
  type Project,
} from '@xuemint/schema';

/**
 * Font preparation for the renderer (A32). libass reads every font in its `fontsdir` and cannot
 * select variation axes, so a variable font is written out as one static TrueType instance per
 * (family, axis values) pair the film uses, under the deterministic instance family name the ASS
 * document asks for (`<family> XV wght700 wdth90`). Bundled static fonts are copied alongside so
 * libass sees one directory with everything the film names.
 */

export type PreparedFonts = {
  /** Directory libass reads fonts from; null when the project bundles no fonts. */
  dir: string | null;
  /** Instance family (or bundled family) → file written into `dir`. */
  files: Record<string, string>;
  cleanup(): Promise<void>;
};

export type PrepareFontsOptions = {
  projectDir: string;
};

type Wanted = { font: Font; variations: FontVariation[] };

function styleVariations(project: Project): { family: string; variations: FontVariation[] }[] {
  const out: { family: string; variations: FontVariation[] }[] = [];
  const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
  for (const track of tracks) {
    if (track.caption !== null) out.push({ family: track.caption.fontFamily, variations: track.caption.fontVariations });
    for (const clip of track.clips) {
      if (clip.text === null) continue;
      out.push({
        family: clip.text.fontFamily ?? track.caption?.fontFamily ?? '',
        variations: clip.text.fontVariations ?? track.caption?.fontVariations ?? [],
      });
    }
  }
  return out;
}

export async function prepareFonts(project: Project, opts: PrepareFontsOptions): Promise<PreparedFonts> {
  if (project.fonts.length === 0) return { dir: null, files: {}, cleanup: async () => undefined };
  const dir = join(opts.projectDir, '.xuemint', 'fonts');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const files: Record<string, string> = {};
  for (const font of project.fonts) {
    const target = join(dir, `${font.id}${extname(font.path)}`);
    await copyFile(join(opts.projectDir, font.path), target);
    files[font.family] = target;
  }
  const variable = project.fonts.filter((font) => font.axes.length > 0);
  if (variable.length > 0) {
    const wanted = new Map<string, Wanted>();
    for (const style of styleVariations(project)) {
      if (style.variations.length === 0) continue;
      const font = variable.find((entry) => entry.family === style.family);
      if (font === undefined) continue;
      const family = fontInstanceFamily(font.family, style.variations);
      if (!wanted.has(family)) wanted.set(family, { font, variations: style.variations });
    }
    let index = 0;
    for (const [family, entry] of wanted) {
      const source = await readFile(join(opts.projectDir, entry.font.path));
      const bytes = instanceVariableFont(source, entry.variations, family);
      if (bytes === null) continue;
      const target = join(dir, `instance-${index}.ttf`);
      index += 1;
      await writeFile(target, bytes);
      files[family] = target;
    }
  }
  return {
    dir,
    files,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
