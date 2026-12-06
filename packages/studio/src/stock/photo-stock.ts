import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';

const ENDPOINT = 'https://api.pexels.com/v1/search';
const RESULT_LIMIT = 24;
const CACHE_MS = 10 * 60 * 1000;

const PhotoSchema = z.object({
  id: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  url: z.string().url(),
  photographer: z.string().min(1).max(200),
  alt: z.string().nullable().optional(),
  src: z.object({
    original: z.string().url(),
    medium: z.string().url(),
  }),
});

const ReplySchema = z.object({ photos: z.array(PhotoSchema) }).passthrough();

export type StockPhoto = {
  id: string;
  kind: 'image';
  name: string;
  width: number;
  height: number;
  thumbnailUrl: string;
  downloadUrl: string;
  sourceUrl: string;
  license: string;
  credit: string;
};

export type StockSearch = {
  key: string;
  query: string;
  page?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};

const cache = new Map<string, { photo: StockPhoto; at: number }>();

function remember(photo: StockPhoto): StockPhoto {
  cache.set(photo.id, { photo, at: Date.now() });
  if (cache.size > 200) {
    const oldest = [...cache.entries()].sort((left, right) => left[1].at - right[1].at).slice(0, cache.size - 200);
    for (const [id] of oldest) cache.delete(id);
  }
  return photo;
}

export function cachedStockPhoto(id: string): StockPhoto {
  const found = cache.get(id);
  if (found === undefined || Date.now() - found.at > CACHE_MS) {
    cache.delete(id);
    throw new XuemintError('INVALID_ARGS', 'That stock result has expired. Search again.');
  }
  return found.photo;
}

function nameOf(photo: z.infer<typeof PhotoSchema>): string {
  const alt = photo.alt?.trim() ?? '';
  return alt === '' ? `Stock photo ${photo.id}` : alt.slice(0, 120);
}

/** Search one keyed photo service and normalize its reply for the studio. */
export async function searchStockPhotos(options: StockSearch): Promise<StockPhoto[]> {
  const query = options.query.trim();
  if (query.length < 2 || query.length > 80) {
    throw new XuemintError('INVALID_ARGS', 'Search for a stock image with two to eighty characters.');
  }
  const page = options.page ?? 1;
  if (!Number.isInteger(page) || page < 1 || page > 50) {
    throw new XuemintError('INVALID_ARGS', 'The stock page must be between one and fifty.');
  }
  const url = new URL(ENDPOINT);
  url.searchParams.set('query', query);
  url.searchParams.set('page', String(page));
  url.searchParams.set('per_page', String(RESULT_LIMIT));
  const timeout = AbortSignal.timeout(15_000);
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, {
      signal,
      headers: { authorization: options.key, accept: 'application/json' },
    });
  } catch (error) {
    if (signal.aborted) throw new XuemintError('INVALID_ARGS', 'The stock search was cancelled or timed out.');
    throw new XuemintError('INVALID_ARGS', `The stock service could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new XuemintError('INVALID_ARGS', 'The stock service rejected the API key.');
  }
  if (!response.ok) throw new XuemintError('INVALID_ARGS', `The stock service answered with ${response.status}.`);
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new XuemintError('INVALID_ARGS', 'The stock service returned an unreadable reply.');
  }
  const parsed = ReplySchema.safeParse(raw);
  if (!parsed.success) throw new XuemintError('INVALID_ARGS', 'The stock service returned an unexpected reply.');
  return parsed.data.photos.map((photo) =>
    remember({
      id: String(photo.id),
      kind: 'image',
      name: nameOf(photo),
      width: photo.width,
      height: photo.height,
      thumbnailUrl: photo.src.medium,
      downloadUrl: photo.src.original,
      sourceUrl: photo.url,
      license: 'Stock provider license',
      credit: `Photo by ${photo.photographer}`,
    }),
  );
}