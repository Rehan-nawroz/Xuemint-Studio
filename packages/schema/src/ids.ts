/** The kinds of id a project or board document holds. */
export type IdPrefix = 'prj' | 'trk' | 'clp' | 'cmp' | 'tpl' | 'grp' | 'lnk' | 'mrk' | 'ast' | 'fnt' | 'lut' | 'nod' | 'edg' | 'lit' | 'mtr';

/* 32 symbols, all matching [0-9a-z], so an id is safe in URLs, filter graphs and tool names. */
const ALPHABET = '0123456789abcdefghijklmnopqrstuv';

/**
 * A random id: `<prefix>_` and eight base-32 characters (40 bits), e.g. `clp_3f9a0k2m`.
 * Ids are never derived from array positions, so a clip keeps its identity when it moves.
 * Web Crypto is available in Node and in the browser, so the same generator serves both.
 */
export function newId(prefix: IdPrefix): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(5));
  let bits = 0;
  let buffer = 0;
  let out = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((buffer >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  return `${prefix}_${out}`;
}