import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStudio } from '../../studio/dist/index.js';
import { pluginCatalogFetch } from './plugin-catalog.mjs';

const root = await mkdtemp(join(tmpdir(), 'mintdit e2e '));
const uiDir = fileURLToPath(new URL('../dist', import.meta.url));
const studio = await startStudio({
  root,
  port: 4173,
  host: '127.0.0.1',
  token: 'e2e-token',
  uiDir,
  version: 'e2e',
  pluginCatalog: { fetch: pluginCatalogFetch },
});
process.stdout.write(`E2E Studio ready at ${studio.url}\n`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await studio.close();
  await rm(root, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
