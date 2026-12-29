# @xuemint/gcp-cloud-run

Renders Xuemint Studio projects on Google Cloud Run (BM13): an HTTP service that reads a
project bundle from Google Cloud Storage, renders it with the shared FFmpeg renderer and writes
the output back to GCS, a Node SDK to upload projects and call the service, a container image,
a Cloud Build pipeline and a Terraform module.

## Deploy

```bash
# build and push the image from the repository root
gcloud builds submit --config packages/gcp-cloud-run/cloudbuild.yaml .

# or with Terraform
cd packages/gcp-cloud-run/terraform
terraform init
terraform apply -var project_id=my-project -var image=us-central1-docker.pkg.dev/my-project/xuemint/xuemint-render:latest
```

The Terraform module creates the GCS bucket (`bucket_name` output), a service account with
object access, and a Cloud Run v2 service (`service_url` output) with 4 CPU, 8 GiB memory and a
one-hour request timeout. The service listens on `$PORT` (8080) and exposes:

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
fake, the real HTTP server, the GCS client, the SDK and the Dockerfile/Terraform/Cloud Build files.
