# @xuemint/gcp-cloud-run

Renders Xuemint Studio projects on Google Cloud Run (BM13): an HTTP service that reads a
project bundle from Google Cloud Storage, renders it with the shared FFmpeg renderer and writes
the output back to GCS, plus a Node SDK to upload projects and call the service.

The service expects Node.js 22 with `ffmpeg`/`ffprobe` available (`XUEMINT_FFMPEG` /
`XUEMINT_FFPROBE` or on `PATH`) and the runtime to provide an access token from the metadata
server. Packaging and deploying the service is left to your own infrastructure; this package
ships no container or deployment recipes.

## Service

`startServer({ port, deps })` starts the HTTP service (the `main.ts` entry reads `PORT`,
default 8080, and uses the metadata server token). `createRenderApp({ gcs })` returns the
fetch-style request handler for embedding:

- `GET /health` → `{ "ok": true, "service": "xuemint-cloud-run" }`
- `POST /render` with `{ "bucket", "projectKey", "outKey", "format"?, "preset"?, "alpha"?, "range"?, "workers"?, "gpu"?, "outName"? }`

## Render from Node

```ts
import { createGcsClient, deploySite, renderToCloudRun } from '@xuemint/gcp-cloud-run/sdk';

const gcs = createGcsClient({ token: accessToken });
const site = await deploySite({ gcs, bucket: 'xuemint-render', projectDir: './film' });
const result = await renderToCloudRun({
  serviceUrl: 'https://xuemint-render-abc123-uc.a.run.app',
  bucket: site.bucket,
  projectKey: site.key,
  outKey: 'renders/film.mp4',
  format: 'h264',
});
console.log(result.files, result.frames, result.duration);
```

`renderToCloudRun` validates the config first (`validateRenderConfig`), POSTs the request and
returns the service result: uploaded keys, frame count, duration and elapsed milliseconds.
`checkHealth` reads `GET /health`.

## Bundle format

A bundle is one JSON document: `{ "project": <project.json>, "files": { "assets/card.png": "<base64>", ... } }`.
`deploySite` builds it from a project directory (`project.json` plus `assets/`, `luts/`, `fonts/`).
The service unpacks it into a temporary directory, renders and uploads the result. Extra output
files (HLS segments, PNG frames) are written under the `outKey` prefix.

## Tests

`packages/gcp-cloud-run/test/cloudrun-bm13.test.ts` covers the HTTP app with an in-memory GCS
fake, the real HTTP server, the GCS client and the SDK.
