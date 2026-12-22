/* Font files are read only for their human family name, straight from the sfnt `name` table. */

const SFNT_TRUETYPE = 0x00010000;
const SFNT_OTTO = 0x4f54544f; // 'OTTO' — CFF-flavoured OpenType
const SFNT_TRUE = 0x74727565; // 'true'

type NameRecord = {
  platform: number;
  encoding: number;
  language: number;
  nameId: number;
  length: number;
  offset: number;
};

function decodeUtf16be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
  return out;
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

function score(record: NameRecord): number {
  const platform = record.platform === 3 ? 300 : record.platform === 0 ? 200 : record.platform === 1 ? 100 : 0;
  const name = record.nameId === 16 ? 40 : record.nameId === 1 ? 30 : 0;
  if (name === 0) return 0;
  const language =
    record.platform === 3 && record.language === 0x0409
      ? 20
      : record.platform === 1 && record.language === 0
        ? 10
        : 0;
  return platform + name + language;
}

function cleanFamily(raw: string): string | null {
  /* Commas separate families in CSS/ASS and control characters have no place in a name. */
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned === '' ? null : cleaned;
}

/**
 * Read the family name from a TrueType/OpenType buffer's `name` table. Prefers the typographic
 * family (nameID 16) over the legacy family (nameID 1), Windows UTF-16BE over other encodings.
 * Returns null when the buffer is not a readable sfnt font.
 */
export function parseFontFamily(buffer: Uint8Array): string | null {
  if (buffer.length < 12) return null;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const version = view.getUint32(0);
  if (version !== SFNT_TRUETYPE && version !== SFNT_OTTO && version !== SFNT_TRUE) return null;
  const tableCount = view.getUint16(4);
  let nameOffset = -1;
  let nameLength = 0;
  for (let i = 0; i < tableCount; i++) {
    const record = 12 + i * 16;
    if (record + 16 > buffer.length) break;
    const tag = String.fromCharCode(buffer[record]!, buffer[record + 1]!, buffer[record + 2]!, buffer[record + 3]!);
    if (tag !== 'name') continue;
    nameOffset = view.getUint32(record + 8);
    nameLength = view.getUint32(record + 12);
    break;
  }
  if (nameOffset < 0 || nameOffset + 6 > buffer.length) return null;
  const tableEnd = Math.min(buffer.length, nameOffset + nameLength);
  const count = view.getUint16(nameOffset + 2);
  const stringOffset = view.getUint16(nameOffset + 4);
  const records: NameRecord[] = [];
  for (let i = 0; i < count; i++) {
    const at = nameOffset + 6 + i * 12;
    if (at + 12 > tableEnd) break;
    const record: NameRecord = {
      platform: view.getUint16(at),
      encoding: view.getUint16(at + 2),
      language: view.getUint16(at + 4),
      nameId: view.getUint16(at + 6),
      length: view.getUint16(at + 8),
      offset: view.getUint16(at + 10),
    };
    if (score(record) > 0) records.push(record);
  }
  records.sort((a, b) => score(b) - score(a));
  for (const record of records) {
    const start = nameOffset + stringOffset + record.offset;
    const end = start + record.length;
    if (start < 0 || end > tableEnd) continue;
    const bytes = buffer.subarray(start, end);
    let raw: string;
    if (record.platform === 3 || record.platform === 0) raw = decodeUtf16be(bytes);
    else if (record.platform === 1) raw = decodeLatin1(bytes);
    else continue;
    const family = cleanFamily(raw);
    if (family !== null) return family;
  }
  return null;
}

/** The two font formats Xuemint bundles: TrueType and CFF/OpenType. */
export const FONT_EXTENSIONS = ['.ttf', '.otf'] as const;

export function fontExtension(file: string): (typeof FONT_EXTENSIONS)[number] | null {
  const lower = file.toLowerCase();
  for (const extension of FONT_EXTENSIONS) if (lower.endsWith(extension)) return extension;
  return null;
}
