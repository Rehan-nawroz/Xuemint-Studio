# @xuemint/aws-lambda

Renders Xuemint Studio projects on AWS Lambda (BM13): a Lambda handler that reads a project
bundle from S3, renders it with the shared FFmpeg renderer and writes the output back to S3,
plus a small Node SDK to upload projects and invoke the function.

The handler expects Node.js 22 with `ffmpeg`/`ffprobe` available (`XUEMINT_FFMPEG` /
`XUEMINT_FFPROBE` or on `PATH`) and the function's environment to carry AWS credentials
(`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, optional `AWS_SESSION_TOKEN`, `AWS_REGION`).
Packaging and deploying the function (ZIP, image or otherwise) is left to your own
infrastructure; this package ships no container or deployment recipes.

## Render from Node

```ts
import { createS3Client, deploySite, createLambdaInvoker, renderToLambda } from '@xuemint/aws-lambda/sdk';

const s3 = createS3Client({ region: 'us-east-1', credentials: { accessKeyId, secretAccessKey } });
const site = await deploySite({ s3, bucket: 'my-render-bucket', projectDir: './film' });

const invoke = createLambdaInvoker({ region: 'us-east-1', functionName: 'xuemint-render', credentials });
const result = await renderToLambda({
  invoke,
  bucket: site.bucket,
  projectKey: site.key,
  outKey: 'renders/film.mp4',
  format: 'h264',
});
console.log(result.files, result.frames, result.duration);
```

`renderToLambda` validates the config first (`validateRenderConfig`) and returns the handler
result: the uploaded keys, frame count, duration and elapsed milliseconds.

## Handler

`createLambdaHandler({ s3 })` returns the async handler (the default `handler` export builds
the S3 client from the function's environment). The event:

```json
{
  "mode": "render",
  "bucket": "my-render-bucket",
  "projectKey": "sites/prj_abc/bundle.json",
  "outKey": "renders/film.mp4",
  "format": "h264",
  "workers": 2
}
```

- `mode`: `render` (whole film) or `chunk` (needs `range: { start, end }` in seconds).
- `format`: any Xuemint export format (`h264`, `h265`, `av1`, `prores`, `prores4444`, `dnxhr`,
  `webm`, `hls`, `gif`, `png`, `exr`, `tiff`, `targa`, `jpeg`).
- `outKey`: the first output file; extra files (HLS segments, PNG frames) are written under the
  same key prefix.
- `workers`: 1-8 parallel frame workers; `gpu`: Vulkan compositing when the function has a GPU.

## Bundle format

A bundle is one JSON document: `{ "project": <project.json>, "files": { "assets/card.png": "<base64>", ... } }`.
`deploySite` builds it from a project directory (`project.json` plus `assets/`, `luts/`, `fonts/`).
The handler unpacks it into `/tmp`, renders and uploads the result.

## Tests

`packages/aws-lambda/test/lambda-bm13.test.ts` covers the handler with an in-memory S3 fake, the
SigV4 signer and the SDK.
