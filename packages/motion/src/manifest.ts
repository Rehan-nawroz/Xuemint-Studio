import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';

/**
 * The compositions a motion workspace holds. The manifest is the source of truth: `Root.tsx` is
 * generated from it, so asking what is in the project is a read of one small file and never a
 * bundle or a render.
 */
export const CompositionSchema = z
  .object({
    /** What `render` names: the id Remotion registers and the tool takes. */
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/, 'a composition id starts with a letter and holds letters, digits, _ and -'),
    /** Scene file relative to `src/`, for example `scenes/Title.tsx`. */
    src: z
      .string()
      .min(1)
      .max(200)
      .refine((value) => !isAbsolute(value) && !value.split(/[\\/]/).includes('..'), 'must stay inside src/'),
    /** The named export in that file. `export const TitleScene` means `TitleScene`. */
    export: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z_$][a-zA-Z0-9_$]*$/, 'must be a JavaScript identifier'),
    width: z.number().int().min(16).max(7680),
    height: z.number().int().min(16).max(4320),
    fps: z.number().int().min(1).max(120),
    durationInFrames: z.number().int().min(1).max(108_000),
    /** Defaults the scene reads; a render can override them with its own input props. */
    props: z.record(z.unknown()).optional(),
  })
  .strict();

export type Composition = z.infer<typeof CompositionSchema>;

export const ManifestSchema = z
  .object({ compositions: z.array(CompositionSchema).max(64) })
  .strict()
  .superRefine((manifest, context) => {
    const seen = new Set<string>();
    manifest.compositions.forEach((composition, index) => {
      if (seen.has(composition.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['compositions', index, 'id'], message: 'composition ids must be unique' });
      }
      seen.add(composition.id);
    });
  });

export type Manifest = z.infer<typeof ManifestSchema>;

export const MANIFEST_FILE = 'manifest.json';

export function manifestPath(motionDir: string): string {
  return join(motionDir, MANIFEST_FILE);
}

function invalid(error: z.ZodError): XuemintError {
  return new XuemintError(
    'INVALID_ARGS',
    `Invalid motion manifest: ${error.issues.map((issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`).join('; ')}`,
    { issues: error.issues },
  );
}

/** An empty workspace reads as an empty manifest, so `motion_list` works before `motion_init`. */
export async function loadManifest(motionDir: string): Promise<Manifest> {
  let raw: string;
  try {
    raw = await readFile(manifestPath(motionDir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { compositions: [] };
    throw new XuemintError('IO_FAILED', `Could not read ${manifestPath(motionDir)}: ${(error as Error).message}`, {});
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new XuemintError('INVALID_ARGS', `${MANIFEST_FILE} is not valid JSON: ${(error as Error).message}`, {});
  }
  const result = ManifestSchema.safeParse(parsed);
  if (!result.success) throw invalid(result.error);
  return result.data;
}

export async function saveManifest(motionDir: string, manifest: Manifest): Promise<Manifest> {
  const checked = ManifestSchema.safeParse(manifest);
  if (!checked.success) throw invalid(checked.error);
  await mkdir(motionDir, { recursive: true });
  await writeFile(manifestPath(motionDir), `${JSON.stringify(checked.data, null, 2)}\n`, 'utf8');
  return checked.data;
}

/** `scenes/Title.tsx` becomes `./scenes/Title`: the bundler resolves the extension itself. */
function importSpecifier(src: string): string {
  return `./${src.replace(/\\/g, '/').replace(/\.(tsx|ts|jsx|js)$/, '')}`;
}

/**
 * The root the manifest describes. Generated, never hand-edited — one list, one truth, so the
 * compositions Remotion sees are exactly the ones the manifest reports.
 */
export function rootSource(manifest: Manifest): string {
  const imports = manifest.compositions
    .map((composition) => `import { ${composition.export} } from '${importSpecifier(composition.src)}';`)
    .join('\n');
  const compositions = manifest.compositions
    .map((composition) => {
      const props = composition.props === undefined ? '' : `\n        defaultProps={${JSON.stringify(composition.props)}}`;
      return `      <Composition
        id="${composition.id}"
        component={${composition.export}}
        width={${composition.width}}
        height={${composition.height}}
        fps={${composition.fps}}
        durationInFrames={${composition.durationInFrames}}${props}
      />`;
    })
    .join('\n');
  return `import React from 'react';
import { Composition } from 'remotion';

${imports}

export const RemotionRoot: React.FC = () => {
  return (
    <>
${compositions}
    </>
  );
};
`;
}

export function indexSource(): string {
  return `import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';

registerRoot(RemotionRoot);
`;
}

/** Rewrite the generated entry points so they always match the manifest the caller just saved. */
export async function writeGeneratedSources(motionDir: string, manifest: Manifest): Promise<void> {
  const src = join(motionDir, 'src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'Root.tsx'), rootSource(manifest), 'utf8');
  await writeFile(join(src, 'index.ts'), indexSource(), 'utf8');
}

/** Where a composition's scene file lives, checked so a write can never escape the workspace. */
export function scenePath(motionDir: string, src: string): string {
  const checked = CompositionSchema.shape.src.safeParse(src);
  if (!checked.success) {
    throw new XuemintError('INVALID_ARGS', `Invalid scene path "${src}": it must stay inside src/.`, { src });
  }
  const root = resolve(motionDir, 'src');
  const target = resolve(root, checked.data);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new XuemintError('INVALID_ARGS', `Invalid scene path "${src}": it must stay inside src/.`, { src });
  }
  return target;
}