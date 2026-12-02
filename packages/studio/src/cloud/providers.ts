import { dropboxProvider } from './dropbox.js';
import { driveProvider } from './drive.js';
import type { CloudProvider } from './types.js';

/** Connectors offered in the Studio, in the order the picker shows them. */
export const CLOUD_PROVIDERS: readonly CloudProvider[] = [driveProvider, dropboxProvider];
