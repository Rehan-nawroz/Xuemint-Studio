import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export type StudioApp = { getPath(name: 'videos' | 'userData'): string };
export type UiApp = { isPackaged: boolean; getAppPath(): string };

/**
 * Projects live in the user's Videos folder unless the installer, the first-launch chooser or the
 * Settings page picked another projects folder (remembered as `stored`), or the environment
 * overrides it outright.
 */
export function studioRoot(
  app: StudioApp,
  env: NodeJS.ProcessEnv = process.env,
  stored?: string | null,
): string {
  const override = env.XUEMINT_STUDIO_ROOT?.trim();
  if (override !== undefined && override !== '') return resolve(override);
  const chosen = stored?.trim();
  if (chosen !== undefined && chosen !== '' && isAbsolute(chosen)) return resolve(chosen);
  return join(app.getPath('videos'), 'Xuemint');
}

/** The file that remembers the chosen projects folder between launches. */
export function workspaceFile(app: StudioApp): string {
  return join(app.getPath('userData'), 'workspace-root.txt');
}

/**
 * Read the remembered projects folder. The Windows installer writes UTF-16 with a BOM; Settings
 * writes UTF-8. Both are accepted; anything that is not an absolute path counts as unset.
 */
export function readStoredRoot(file: string): string | null {
  try {
    const bytes = readFileSync(file);
    const text =
      bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
        ? bytes.subarray(2).toString('utf16le')
        : bytes.toString('utf8').replace(/^\uFEFF/, '');
    const trimmed = text.trim();
    return trimmed === '' || !isAbsolute(trimmed) ? null : resolve(trimmed);
  } catch {
    return null;
  }
}

export function writeStoredRoot(file: string, root: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${resolve(root)}\n`, 'utf8');
}

/**
 * Studio-wide preferences (providers, their keys, agent registrations) live beside the projects
 * in `<root>/.xuemint`. When the projects folder changes, carry them over so the person does not
 * have to enter their providers again. Nothing existing at the destination is overwritten.
 */
export function carryStudioSettings(fromRoot: string, toRoot: string): void {
  const from = join(fromRoot, '.xuemint');
  const to = join(toRoot, '.xuemint');
  for (const name of ['settings.json', 'secrets.json']) {
    const source = join(from, name);
    const target = join(to, name);
    if (!existsSync(source) || existsSync(target)) continue;
    mkdirSync(to, { recursive: true });
    copyFileSync(source, target);
  }
}

/** The package carries a copy of the built UI; development reads the sibling UI build. */
export function studioUiDir(app: UiApp, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.XUEMINT_STUDIO_UI?.trim();
  if (override !== undefined && override !== '') return resolve(override);
  if (app.isPackaged) return join(app.getAppPath(), 'dist', 'ui');
  return resolve(app.getAppPath(), '..', 'ui', 'dist');
}
