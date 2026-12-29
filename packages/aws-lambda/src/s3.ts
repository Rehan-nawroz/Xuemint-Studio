import { XuemintError } from '@xuemint/schema';
import { encodeRfc3986, sigv4Headers, type AwsCredentials } from './sigv4.js';

/** The two object-store calls the Lambda handler and SDK need; tests pass an in-memory fake. */
export type S3Like = {
  getObject(bucket: string, key: string): Promise<Uint8Array>;
  putObject(bucket: string, key: string, bytes: Uint8Array, contentType?: string): Promise<void>;
};

export type S3ClientOptions = {
  region: string;
  credentials: AwsCredentials | (() => Promise<AwsCredentials> | AwsCredentials);
  fetch?: typeof fetch;
  /** Override the S3 endpoint (MinIO, LocalStack or a test double); defaults to virtual-hosted AWS S3. */
  endpoint?: string;
  now?: () => Date;
};

function encodeKey(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/');
}

/** A dependency-free S3 client: SigV4-signed GET and PUT over `fetch`. */
export function createS3Client(options: S3ClientOptions): S3Like {
  const doFetch = options.fetch ?? globalThis.fetch;
  const resolveCredentials = async (): Promise<AwsCredentials> =>
    typeof options.credentials === 'function' ? await options.credentials() : options.credentials;
  const objectUrl = (bucket: string, key: string): string =>
    options.endpoint === undefined
      ? `https://${bucket}.s3.${options.region}.amazonaws.com/${encodeKey(key)}`
      : `${options.endpoint.replace(/\/+$/, '')}/${bucket}/${encodeKey(key)}`;
  return {
    async getObject(bucket, key) {
      const url = objectUrl(bucket, key);
      const headers = sigv4Headers({ method: 'GET', url, region: options.region, service: 's3', credentials: await resolveCredentials(), ...(options.now === undefined ? {} : { now: options.now() }) });
      const response = await doFetch(url, { method: 'GET', headers });
      if (!response.ok) {
        throw new XuemintError('ASSET_UNREADABLE', `S3 GET s3://${bucket}/${key} failed with HTTP ${response.status}.`, { bucket, key, status: response.status });
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    async putObject(bucket, key, bytes, contentType = 'application/octet-stream') {
      const url = objectUrl(bucket, key);
      const headers = sigv4Headers({ method: 'PUT', url, headers: { 'content-type': contentType }, body: bytes, region: options.region, service: 's3', credentials: await resolveCredentials(), ...(options.now === undefined ? {} : { now: options.now() }) });
      const response = await doFetch(url, { method: 'PUT', headers, body: bytes });
      if (!response.ok) {
        throw new XuemintError('RENDER_FAILED', `S3 PUT s3://${bucket}/${key} failed with HTTP ${response.status}.`, { bucket, key, status: response.status });
      }
    },
  };
}
