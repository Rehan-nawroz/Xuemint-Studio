/** Favicons are decoded in the main process so the Studio page never fetches a page-controlled URL. */

export const MAX_FAVICON_BYTES = 64 * 1024;

function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
  if (bytes.length < at + signature.length) return false;
  return signature.every((byte, index) => bytes[at + index] === byte);
}

function ascii(bytes: Uint8Array, at: number, text: string): boolean {
  return startsWith(bytes, [...text].map((character) => character.charCodeAt(0)), at);
}

/** Accept only raster image signatures; SVG and HTML can never become a Studio image URL. */
export function faviconDataUrl(bytes: Uint8Array): string | null {
  if (bytes.length < 8 || bytes.length > MAX_FAVICON_BYTES) return null;
  let type: string | null = null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) type = 'image/png';
  else if (startsWith(bytes, [0xff, 0xd8, 0xff])) type = 'image/jpeg';
  else if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) type = 'image/gif';
  else if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) type = 'image/webp';
  else if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00]) || startsWith(bytes, [0x00, 0x00, 0x02, 0x00])) type = 'image/x-icon';
  if (type === null) return null;
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}
