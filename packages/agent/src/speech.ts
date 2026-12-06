import { XuemintError } from '@xuemint/schema';

export type SpeechConfig = {
  baseUrl: string;
  apiKey: string;
  model?: string;
  /**
   * How the provider speaks. `gemini` posts generateContent and gets PCM back;
   * `openai` posts /audio/speech and gets an encoded file. Omit to detect from the
   * baseUrl host, so a Google endpoint never gets an OpenAI-only request.
   */
  kind?: 'openai' | 'gemini';
  fetch?: typeof fetch;
};

export type SpeechRequest = { text: string; voice: string; signal?: AbortSignal };

export type SpeechDeps = { fetch?: typeof fetch };

export type SpeechAudio = { bytes: Uint8Array; mime: string };

function failure(status: number, body: string): XuemintError {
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
  return new XuemintError(
    'PROVIDER_ERROR',
    `The speech provider answered ${status}${detail === '' ? '' : `: ${detail}`}`,
    { status },
  );
}

const GEMINI_TTS_MODEL = 'models/gemini-2.5-flash-preview-tts';

/* The chat model reaches for the OpenAI voice names; Google's voices answer to their own. */
const GEMINI_VOICES: Record<string, string> = {
  alloy: 'Kore',
  echo: 'Puck',
  fable: 'Charon',
  onyx: 'Fenrir',
  nova: 'Aoede',
  shimmer: 'Zephyr',
};

const GEMINI_VOICE_NAMES = new Set(Object.values(GEMINI_VOICES));

function geminiVoice(voice: string): string {
  const mapped = GEMINI_VOICES[voice.toLowerCase()];
  if (mapped !== undefined) return mapped;
  const known = [...GEMINI_VOICE_NAMES].find((name) => name.toLowerCase() === voice.toLowerCase());
  return known ?? voice;
}

/** PCM straight from Google, wrapped in a WAV header so the asset pipeline can read it. */
function wavFrom(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const write = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  const wav = new Uint8Array(44 + pcm.byteLength);
  wav.set(header, 0);
  wav.set(pcm, 44);
  return wav;
}

/**
 * Google speaks through generateContent, not /audio/speech: ask for AUDIO and the
 * answer arrives as 16-bit PCM in the model's voice.
 */
async function geminiSpeech(config: SpeechConfig, request: SpeechRequest): Promise<SpeechAudio> {
  const transport = config.fetch ?? globalThis.fetch;
  const model = config.model ?? GEMINI_TTS_MODEL;
  /* The OpenAI-compatible base ends in /openai; generateContent lives one level up. */
  const root = config.baseUrl.replace(/\/$/, '').replace(/\/openai$/, '');
  const endpoint = `${root}/models/${model.replace(/^models\//, '')}:generateContent`;
  let response: Response;
  try {
    response = await transport(endpoint, {
      method: 'POST',
      headers: {
        'x-goog-api-key': config.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: request.text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiVoice(request.voice) } } },
        },
      }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  } catch (error) {
    if (error instanceof XuemintError) throw error;
    if (request.signal?.aborted === true) throw error;
    throw new XuemintError(
      'PROVIDER_ERROR',
      `The speech provider could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) throw failure(response.status, await response.text());
  let payload: {
    candidates?: { content?: { parts?: { inlineData?: { data?: unknown; mimeType?: unknown } }[] } }[];
    error?: { message?: unknown };
  };
  try {
    payload = JSON.parse(await response.text());
  } catch {
    throw new XuemintError('PROVIDER_ERROR', 'The speech provider answered with something that was not audio.', {});
  }
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.map((part) => part.inlineData).find((data) => typeof data?.data === 'string');
  if (inline === undefined || typeof inline.data !== 'string') {
    const detail = typeof payload.error?.message === 'string' ? `: ${payload.error.message}` : '';
    throw new XuemintError('PROVIDER_ERROR', `The speech provider returned no audio${detail}`, {});
  }
  const pcm = new Uint8Array(Buffer.from(inline.data, 'base64'));
  if (pcm.byteLength === 0) {
    throw new XuemintError('PROVIDER_ERROR', 'The speech provider returned an empty audio file.', {});
  }
  const rate = typeof inline.mimeType === 'string' ? Number(/rate=(\d+)/.exec(inline.mimeType)?.[1]) : Number.NaN;
  return { bytes: wavFrom(pcm, Number.isFinite(rate) ? rate : 24000), mime: 'audio/wav' };
}

function isGemini(config: SpeechConfig): boolean {
  if (config.kind !== undefined) return config.kind === 'gemini';
  try {
    return new URL(config.baseUrl).hostname.endsWith('.googleapis.com');
  } catch {
    return false;
  }
}

/** Synthesize speech through any OpenAI-compatible `/audio/speech` endpoint. */
export async function synthesizeSpeech(
  config: SpeechConfig,
  request: SpeechRequest,
  deps: SpeechDeps = {},
): Promise<SpeechAudio> {
  if (isGemini({ ...config, fetch: deps.fetch ?? config.fetch })) return geminiSpeech({ ...config, fetch: deps.fetch ?? config.fetch }, request);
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
    if (error instanceof XuemintError) throw error;
    if (request.signal?.aborted === true) throw error;
    throw new XuemintError(
      'PROVIDER_ERROR',
      `The speech provider could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) throw failure(response.status, await response.text());
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new XuemintError('PROVIDER_ERROR', 'The speech provider returned an empty audio file.', { status: response.status });
  }
  const header = response.headers.get('content-type') ?? '';
  const mime = header.split(';')[0]?.trim() || 'audio/mpeg';
  return { bytes, mime };
}
