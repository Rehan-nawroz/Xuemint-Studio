import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { studioRoot, studioUiDir } from '../src/paths.js';

const app = { getPath: () => join('C:/Users/ana/Videos') };

describe('studio paths', () => {
  it('puts the studio root under the user videos folder', () => {
    expect(studioRoot(app)).toBe(join('C:/Users/ana/Videos', 'Mintdit'));
  });

  it('honours an explicit studio root', () => {
    expect(studioRoot(app, { MINTDIT_STUDIO_ROOT: ' C:/scratch/mintdit ' }))
      .toBe(resolve('C:/scratch/mintdit'));
  });

  it('reads the built UI from the package and from its sibling in development', () => {
    const packaged = { isPackaged: true, getAppPath: () => join('C:/Program Files/Mintdit/resources/app.asar') };
    const development = { isPackaged: false, getAppPath: () => join('C:/repo/packages/desktop') };

    expect(studioUiDir(packaged)).toBe(join('C:/Program Files/Mintdit/resources/app.asar', 'dist', 'ui'));
    expect(studioUiDir(development)).toBe(resolve('C:/repo/packages/ui/dist'));
  });

  it('lets an explicit UI directory win', () => {
    const development = { isPackaged: false, getAppPath: () => join('C:/repo/packages/desktop') };
    expect(studioUiDir(development, { MINTDIT_STUDIO_UI: ' C:/preview/ui ' }))
      .toBe(resolve('C:/preview/ui'));
  });
});
