# @xuemint/aws-lambda

Renders Xuemint Studio projects on AWS Lambda (BM13): a Lambda handler that reads a project
bundle from S3, renders it with the shared FFmpeg renderer and writes the output back to S3,
a small Node SDK to upload projects and invoke the function, and a SAM template plus container
image to deploy it.

## Deploy

```bash
# from the repository root
sam build --template packages/aws-lambda/template.yaml --build-dir packages/aws-lambda/.aws-sam
sam deploy --guided --template-file packages/aws-lambda/.aws-sam/template.yaml
```

The template creates an S3 bucket (`BucketName` output) and a container-image Lambda function
(`FunctionName` output) with 900 s timeout, 3 GB memory and 2 GB of `/tmp`. The image is built
from `packages/aws-lambda/Dockerfile` on the Lambda Node 22 base with FFmpeg installed.

## Render from Node

```ts
import { createS3Client, deploySite, createLambdaInvoker, renderToLambda } from '@xuemint/aws-lambda/sdk';

const s3 = createS3Client({ region: 'us-east-1', credentials: { accessKeyId, secretAccessKey } });
const site = await deploySite({ s3, bucket: 'my-render-bucket', projectDir: './film' });

const invoke = createLambdaInvoker({ region: 'us-east-1', functionName: 'xuemint-render-prod', credentials });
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

## Event shape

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
SigV4 signer, the SDK and the template/image files.
