import { MintditError } from '@mintdit/schema';

export const IMAGE_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const;

export type ImageSize = (typeof IMAGE_SIZES)[number];

export type ImageConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
};

export type ImageRequest = {
  prompt: string;
  size?: ImageSize;
  count?: number;
  signal?: AbortSignal;
};

export type ImageDeps = { fetch?: typeof fetch };

/** One generated image. The bytes are decoded so callers can store them without another request. */
export type GeneratedImage = { bytes: Uint8Array; mime: string };

function failure(status: number, body: string): MintditError {
  let detail = body.slice(0, 4096).trim();
  try {
    const parsed = JSON.parse(detail) as { error?: { message?: unknown } | string };
    if (typeof parsed.error === 'object' && parsed.error !== null && typeof parsed.error.message === 'string') {
      detail = parsed.error.message;
    } else if (typeof parsed.error === 'string') {
      detail = parsed.error;
    }
  } catch {
    // Plain text is already the useful part of the message.
  }
  return new MintditError(
    'PROVIDER_ERROR',
    `The image provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

function sniff(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return 'image/webp';
  return 'image/png';
}

/** Generate images through any OpenAI-compatible `/images/generations` endpoint. */
export async function generateImages(
  config: ImageConfig,
  request: ImageRequest,
  deps: ImageDeps = {},
): Promise<GeneratedImage[]> {
  const transport = deps.fetch ?? config.fetch ?? globalThis.fetch;
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/images/generations`;
  const count = request.count ?? 1;
  let response: Response;
  try {
    response = await transport(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        prompt: request.prompt,
        n: count,
        size: request.size ?? '1024x1024',
        response_format: 'b64_json',
      }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  } catch (error) {
    if (error instanceof MintditError) throw error;
    if (request.signal?.aborted === true) throw error;
    throw new MintditError(
      'PROVIDER_ERROR',
      `The image provider could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) throw failure(response.status, await response.text());
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new MintditError('PROVIDER_ERROR', 'The image provider returned something that is not JSON.', { status: response.status });
  }
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length === 0) {
    throw new MintditError('PROVIDER_ERROR', 'The image provider returned no images.', { status: response.status });
  }
  return data.map((item) => {
    const encoded = (item as { b64_json?: unknown }).b64_json;
    if (typeof encoded !== 'string' || encoded.trim() === '') {
      throw new MintditError('PROVIDER_ERROR', 'The image provider returned a result without image bytes.', { status: response.status });
    }
    const bytes = new Uint8Array(Buffer.from(encoded, 'base64'));
    if (bytes.byteLength === 0) {
      throw new MintditError('PROVIDER_ERROR', 'The image provider returned an empty image.', { status: response.status });
    }
    return { bytes, mime: sniff(bytes) };
  });
}
