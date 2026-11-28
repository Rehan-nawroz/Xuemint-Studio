import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const source = join(packageRoot, '..', 'ui', 'dist');
const target = join(packageRoot, 'dist', 'ui');

await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true });
process.stdout.write(`Copied the Studio UI into ${target}\n`);
