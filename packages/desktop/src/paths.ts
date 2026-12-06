import { join, resolve } from 'node:path';

export type StudioApp = { getPath(name: 'videos'): string };
export type UiApp = { isPackaged: boolean; getAppPath(): string };

/** Projects live in the user's Videos folder unless the caller points somewhere else. */
export function studioRoot(app: StudioApp, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.XUEMINT_STUDIO_ROOT?.trim();
  if (override !== undefined && override !== '') return resolve(override);
  return join(app.getPath('videos'), 'Xuemint');
}

/** The package carries a copy of the built UI; development reads the sibling UI build. */
export function studioUiDir(app: UiApp, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.XUEMINT_STUDIO_UI?.trim();
  if (override !== undefined && override !== '') return resolve(override);
  if (app.isPackaged) return join(app.getAppPath(), 'dist', 'ui');
  return resolve(app.getAppPath(), '..', 'ui', 'dist');
}
