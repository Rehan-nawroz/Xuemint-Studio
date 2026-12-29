import { createGcsClient, metadataToken } from './gcs.js';
import { startServer } from './server.js';

const port = Number(process.env.PORT ?? '8080');
const gcs = createGcsClient({ token: () => metadataToken() });
const running = await startServer({ port, deps: { gcs } });
console.log(`xuemint-cloud-run listening on ${running.url}`);
