import { MintditError } from '@mintdit/schema';

export type SpeechConfig = {
  baseUrl: string;
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
};

export type SpeechRequest = { text: string; voice: string; signal?: AbortSignal };

export type SpeechDeps = { fetch?: typeof fetch };

export type SpeechAudio = { bytes: Uint8Array; mime: string };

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
    `The speech provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

/** Synthesize speech through any OpenAI-compatible `/audio/speech` endpoint. */
export async function synthesizeSpeech(
  config: SpeechConfig,
  request: SpeechRequest,
  deps: SpeechDeps = {},
): Promise<SpeechAudio> {
  const transport = deps.fetch ?? config.fetch ?? globalThis.fetch;
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/audio/speech`;
  let response: Response;
  try {
    response = await transport(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        model: config.model ?? 'tts-1',
        input: request.text,
        voice: request.voice,
        response_format: 'mp3',
      }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  } catch (error) {
    if (error instanceof MintditError) throw error;
    if (request.signal?.aborted === true) throw error;
    throw new MintditError(
      'PROVIDER_ERROR',
      `The speech provider could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) throw failure(response.status, await response.text());
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new MintditError('PROVIDER_ERROR', 'The speech provider returned an empty audio file.', { status: response.status });
  }
  const header = response.headers.get('content-type') ?? '';
  const mime = header.split(';')[0]?.trim() || 'audio/mpeg';
  return { bytes, mime };
}
