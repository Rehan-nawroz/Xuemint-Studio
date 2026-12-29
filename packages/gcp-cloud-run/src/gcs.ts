import { XuemintError } from '@xuemint/schema';

/** The two object-store calls the Cloud Run service and SDK need; tests pass an in-memory fake. */
export type GcsLike = {
  download(bucket: string, key: string): Promise<Uint8Array>;
  upload(bucket: string, key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
};

export type GcsClientOptions = {
  /** OAuth access token, or a provider that fetches one (the metadata server on Cloud Run). */
  token: string | (() => Promise<string> | string);
  fetch?: typeof fetch;
  /** Override the storage endpoint (fake-gcs-server or a test double). */
  endpoint?: string;
};

/** A dependency-free GCS client over the JSON API: media download and simple upload. */
export function createGcsClient(options: GcsClientOptions): GcsLike {
  const doFetch = options.fetch ?? globalThis.fetch;
  const base = (options.endpoint ?? 'https://storage.googleapis.com').replace(/\/+$/, '');
  const resolveToken = async (): Promise<string> => (typeof options.token === 'function' ? await options.token() : options.token);
  return {
    async download(bucket, key) {
      const url = `${base}/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}?alt=media`;
      const response = await doFetch(url, { method: 'GET', headers: { authorization: `Bearer ${await resolveToken()}` } });
      if (!response.ok) {
        throw new XuemintError('ASSET_UNREADABLE', `GCS download gs://${bucket}/${key} failed with HTTP ${response.status}.`, { bucket, key, status: response.status });
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    async upload(bucket, key, bytes, contentType = 'application/octet-stream') {
      const url = `${base}/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${encodeURIComponent(key)}`;
      const response = await doFetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${await resolveToken()}`, 'content-type': contentType },
        body: bytes,
      });
      if (!response.ok) {
        throw new XuemintError('RENDER_FAILED', `GCS upload gs://${bucket}/${key} failed with HTTP ${response.status}.`, { bucket, key, status: response.status });
      }
    },
  };
}

/** Fetch an access token from the GCE/Cloud Run metadata server. */
export async function metadataToken(fetchImpl: typeof fetch = globalThis.fetch): Promise<string> {
  const response = await fetchImpl('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' },
  });
  if (!response.ok) {
    throw new XuemintError('INVALID_ARGS', `The metadata server returned HTTP ${response.status} for an access token.`, { status: response.status });
  }
  const body = (await response.json()) as { access_token?: string };
  if (typeof body.access_token !== 'string' || body.access_token === '') {
    throw new XuemintError('INVALID_ARGS', 'The metadata server response has no access_token.', {});
  }
  return body.access_token;
}
