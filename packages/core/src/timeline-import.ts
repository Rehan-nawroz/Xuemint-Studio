import { newId } from '@xuemint/schema';
import { cfbChild, readCfb, type CfbEntry } from './cfb.js';
import { bentoGet, bentoRef, parseBento, type BentoContainer } from './omf.js';
import type { ImportOp } from './interop-import.js';

/* ------------------------------------------------------------------ timeline import (BM4) */

export type TimelineImportFormat = 'fcpxml' | 'otio' | 'edl' | 'aaf' | 'omf';

export type TimelineImportClip = {
  name: string;
  path: string | null;
  kind: 'video' | 'audio';
  start: number;
  duration: number;
  in: number;
  speed: number;
  volume: number;
};

export type TimelineImportTrack = {
  name: string;
  kind: 'video' | 'audio';
  clips: TimelineImportClip[];
};

export type TimelineImport = {
  format: TimelineImportFormat;
  name: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  tracks: TimelineImportTrack[];
  warnings: string[];
};

export type TimelineImportOptions = {
  /** Frame rate used for EDL timecodes and as the fallback when a container has no rate; defaults to 30. */
  fps?: number;
};

export type TimelineImportResolve = (path: string) => Promise<string | null> | string | null;

export type TimelineImportPlan = {
  ops: ImportOp[];
  trackIds: string[];
  clipIds: string[];
  missing: string[];
  warnings: string[];
};

const MAX_XML_DEPTH = 256;
const MAX_XML_ELEMENTS = 200_000;
const MAX_JSON_DEPTH = 256;

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== '');
  return parts.at(-1) ?? '';
}

function pathFromUrl(value: string): string {
  const trimmed = value.trim();
  if (!/^file:\/\//i.test(trimmed)) return trimmed;
  let path = trimmed.replace(/^file:\/\//i, '');
  if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path when it is not valid percent-encoding.
  }
  return path;
}

function clampSpeed(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(100, Math.max(0.01, value));
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(4, Math.max(0, value));
}

/* ------------------------------------------------------------------ XML reader */

type XmlElement = { name: string; attrs: Record<string, string>; children: XmlElement[] };

function localName(name: string): string {
  const colon = name.lastIndexOf(':');
  return colon < 0 ? name : name.slice(colon + 1);
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x') ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
    return String.fromCodePoint(code);
  });
}

function parseXml(text: string): XmlElement {
  if (/<!ENTITY\b/i.test(text)) throw new Error('XML: entity declarations are not allowed');
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  let count = 0;
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      if (end < 0) throw new Error('XML: unclosed comment');
      i = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9);
      if (end < 0) throw new Error('XML: unclosed CDATA section');
      i = end + 3;
      continue;
    }
    if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2);
      if (end < 0) throw new Error('XML: unclosed processing instruction');
      i = end + 2;
      continue;
    }
    if (source.startsWith('<!', i)) {
      let j = i + 2;
      let quote = '';
      let brackets = 0;
      while (j < source.length) {
        const ch = source[j]!;
        if (quote !== '') {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '[') {
          brackets += 1;
        } else if (ch === ']') {
          brackets = Math.max(0, brackets - 1);
        } else if (ch === '>' && brackets === 0) {
          break;
        }
        j += 1;
      }
      if (j >= source.length) throw new Error('XML: unclosed declaration');
      i = j + 1;
      continue;
    }
    let j = i + 1;
    let quote = '';
    while (j < source.length) {
      const ch = source[j]!;
      if (quote !== '') {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    if (j >= source.length) throw new Error('XML: unclosed tag');
    const raw = source.slice(i + 1, j);
    i = j + 1;
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      const top = stack.pop();
      if (top === undefined || top.name !== name) throw new Error(`XML: unexpected closing tag </${name}>`);
      continue;
    }
    const selfClose = raw.endsWith('/');
    const body = selfClose ? raw.slice(0, -1) : raw;
    const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(body);
    if (nameMatch === null) throw new Error('XML: invalid element name');
    const name = nameMatch[1]!;
    const attrs: Record<string, string> = {};
    let k = nameMatch[0].length;
    while (k < body.length) {
      while (k < body.length && /\s/.test(body[k]!)) k += 1;
      if (k >= body.length) break;
      const attrMatch = /^([A-Za-z_][\w:.-]*)/.exec(body.slice(k));
      if (attrMatch === null) throw new Error(`XML: invalid attribute in <${name}>`);
      const attrName = attrMatch[1]!;
      k += attrMatch[0].length;
      while (k < body.length && /\s/.test(body[k]!)) k += 1;
      if (body[k] !== '=') throw new Error(`XML: attribute ${attrName} in <${name}> has no value`);
      k += 1;
      while (k < body.length && /\s/.test(body[k]!)) k += 1;
      const q = body[k];
      if (q !== '"' && q !== "'") throw new Error(`XML: attribute ${attrName} in <${name}> is not quoted`);
      k += 1;
      const endQuote = body.indexOf(q, k);
      if (endQuote < 0) throw new Error(`XML: attribute ${attrName} in <${name}> is not closed`);
      attrs[attrName] = decodeXmlEntities(body.slice(k, endQuote));
      k = endQuote + 1;
    }
    count += 1;
    if (count > MAX_XML_ELEMENTS) throw new Error(`XML: more than ${MAX_XML_ELEMENTS} elements`);
    if (stack.length >= MAX_XML_DEPTH) throw new Error(`XML: nesting exceeds ${MAX_XML_DEPTH} elements`);
    const element: XmlElement = { name, attrs, children: [] };
    if (stack.length === 0) {
      if (root !== null) throw new Error('XML: multiple root elements');
      root = element;
    } else {
      stack[stack.length - 1]!.children.push(element);
    }
    if (!selfClose) stack.push(element);
  }
  if (stack.length > 0) throw new Error(`XML: unclosed <${stack[stack.length - 1]!.name}>`);
  if (root === null) throw new Error('XML: no root element');
  return root;
}

function findFirst(element: XmlElement, name: string): XmlElement | null {
  if (localName(element.name) === name) return element;
  for (const child of element.children) {
    const found = findFirst(child, name);
    if (found !== null) return found;
  }
  return null;
}

function findAll(element: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  if (localName(element.name) === name) out.push(element);
  for (const child of element.children) findAll(child, name, out);
  return out;
}

function parseFcpxmlTime(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?$/.exec(value.trim());
  if (match === null) return null;
  const numerator = Number(match[1]);
  const denominator = match[2] === undefined ? 1 : Number(match[2]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return null;
  return numerator / denominator;
}

/* ------------------------------------------------------------------ FCPXML reader */

export function importFcpxml(text: string): TimelineImport {
  const root = parseXml(text);
  if (localName(root.name) !== 'fcpxml') throw new Error('FCPXML: root element is not <fcpxml>');
  const warnings: string[] = [];
  const resources = findFirst(root, 'resources');
  const formats = new Map<string, { width: number | null; height: number | null; fps: number | null }>();
  const assets = new Map<string, { src: string | null; name: string; hasVideo: boolean | null; duration: number | null }>();
  if (resources !== null) {
    for (const format of findAll(resources, 'format')) {
      const id = format.attrs.id;
      if (id === undefined) continue;
      const width = format.attrs.width === undefined ? null : Number(format.attrs.width);
      const height = format.attrs.height === undefined ? null : Number(format.attrs.height);
      const frameDuration = parseFcpxmlTime(format.attrs.frameDuration);
      formats.set(id, {
        width: width !== null && Number.isFinite(width) && width > 0 ? width : null,
        height: height !== null && Number.isFinite(height) && height > 0 ? height : null,
        fps: frameDuration !== null && frameDuration > 0 ? round(1 / frameDuration, 3) : null,
      });
    }
    for (const asset of findAll(resources, 'asset')) {
      const id = asset.attrs.id;
      if (id === undefined) continue;
      const hasVideo = asset.attrs.hasVideo === undefined ? null : asset.attrs.hasVideo !== '0' && asset.attrs.hasVideo !== 'false';
      assets.set(id, {
        src: asset.attrs.src === undefined ? null : asset.attrs.src,
        name: asset.attrs.name ?? id,
        hasVideo,
        duration: parseFcpxmlTime(asset.attrs.duration),
      });
    }
  }
  const sequence = findFirst(root, 'sequence');
  if (sequence === null) throw new Error('FCPXML: no <sequence> found');
  const formatRef = sequence.attrs.format;
  const format = formatRef === undefined ? undefined : formats.get(formatRef);
  const fps = format?.fps ?? null;
  const project = findFirst(root, 'project');
  const event = findFirst(root, 'event');
  const name = project?.attrs.name ?? event?.attrs.name ?? 'FCPXML';
  const spine = sequence.children.find((child) => localName(child.name) === 'spine') ?? findFirst(sequence, 'spine');
  if (spine === null) throw new Error('FCPXML: sequence has no <spine>');
  const videoLanes = new Map<string, TimelineImportClip[]>();
  const audioLanes = new Map<string, TimelineImportClip[]>();
  let cursor = 0;
  let skipped = 0;
  for (const child of spine.children) {
    const tag = localName(child.name);
    if (tag === 'gap') {
      const offset = parseFcpxmlTime(child.attrs.offset) ?? cursor;
      const duration = parseFcpxmlTime(child.attrs.duration) ?? 0;
      cursor = Math.max(cursor, offset + Math.max(0, duration));
      continue;
    }
    if (tag !== 'asset-clip' && tag !== 'clip') {
      skipped += 1;
      continue;
    }
    const offset = parseFcpxmlTime(child.attrs.offset) ?? cursor;
    const start = parseFcpxmlTime(child.attrs.start) ?? 0;
    const duration = parseFcpxmlTime(child.attrs.duration) ?? 0;
    if (!(duration > 0)) {
      warnings.push(`FCPXML: skipped ${tag} "${child.attrs.name ?? child.attrs.ref ?? ''}" with no duration`);
      cursor = Math.max(cursor, offset);
      continue;
    }
    const ref = child.attrs.ref;
    const asset = ref === undefined ? undefined : assets.get(ref);
    if (ref !== undefined && asset === undefined) warnings.push(`FCPXML: clip references unknown asset ${ref}`);
    const path = asset?.src === null || asset?.src === undefined ? null : pathFromUrl(asset.src);
    const lane = child.attrs.lane;
    const laneNumber = lane === undefined ? 0 : Number(lane);
    const isAudio = (Number.isFinite(laneNumber) && laneNumber < 0) || asset?.hasVideo === false;
    const kind: 'video' | 'audio' = isAudio ? 'audio' : 'video';
    const clip: TimelineImportClip = {
      name: child.attrs.name ?? asset?.name ?? `clip ${child.attrs.id ?? videoLanes.size + audioLanes.size + 1}`,
      path,
      kind,
      start: Math.max(0, offset),
      duration,
      in: Math.max(0, start),
      speed: 1,
      volume: 1,
    };
    const key = lane ?? '0';
    const lanes = kind === 'audio' ? audioLanes : videoLanes;
    const list = lanes.get(key) ?? [];
    list.push(clip);
    lanes.set(key, list);
    cursor = Math.max(cursor, offset + duration);
  }
  if (skipped > 0) warnings.push(`FCPXML: skipped ${skipped} unsupported spine element(s)`);
  const numericLane = (key: string): number => {
    const value = Number(key);
    return Number.isFinite(value) ? value : 0;
  };
  const sortKeys = (keys: string[]): string[] => [...keys].sort((a, b) => numericLane(a) - numericLane(b));
  const tracks: TimelineImportTrack[] = [];
  for (const key of sortKeys([...videoLanes.keys()])) {
    const clips = videoLanes.get(key)!;
    tracks.push({ name: key === '0' ? 'Video' : `Video lane ${key}`, kind: 'video', clips: clips.sort((a, b) => a.start - b.start) });
  }
  const audioKeys = sortKeys([...audioLanes.keys()]);
  for (const key of audioKeys) {
    const clips = audioLanes.get(key)!;
    tracks.push({
      name: audioKeys.length === 1 ? 'Audio' : `Audio lane ${key}`,
      kind: 'audio',
      clips: clips.sort((a, b) => a.start - b.start),
    });
  }
  return {
    format: 'fcpxml',
    name,
    width: format?.width ?? null,
    height: format?.height ?? null,
    fps,
    tracks,
    warnings,
  };
}

/* ------------------------------------------------------------------ OTIO reader */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function assertJsonDepth(value: unknown, max: number, label: string): void {
  const seen = new Set<object>();
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > max) throw new Error(`${label}: nesting exceeds ${max} levels`);
    if (Array.isArray(current.value)) {
      if (seen.has(current.value)) continue;
      seen.add(current.value);
      for (const item of current.value) stack.push({ value: item, depth: current.depth + 1 });
    } else if (isRecord(current.value)) {
      if (seen.has(current.value)) continue;
      seen.add(current.value);
      for (const item of Object.values(current.value)) stack.push({ value: item, depth: current.depth + 1 });
    }
  }
}

function rationalTime(value: unknown): { seconds: number | null; rate: number | null } {
  if (!isRecord(value)) return { seconds: null, rate: null };
  const rate = numberValue(value.rate);
  const raw = numberValue(value.value);
  if (raw === null) return { seconds: null, rate };
  if (rate === null || rate <= 0) return { seconds: null, rate };
  return { seconds: raw / rate, rate };
}

function xuemintMeta(node: Record<string, unknown>): Record<string, unknown> | null {
  const metadata = node.metadata;
  if (!isRecord(metadata)) return null;
  const meta = metadata.xuemint;
  return isRecord(meta) ? meta : null;
}

function otioClip(node: Record<string, unknown>, cursor: number, warnings: string[]): { clip: TimelineImportClip | null; advance: number } {
  const meta = xuemintMeta(node);
  const range = isRecord(node.source_range) ? node.source_range : null;
  const startTime = rationalTime(range?.start_time);
  const durationTime = rationalTime(range?.duration);
  const duration = numberValue(meta?.duration) ?? durationTime.seconds ?? 0;
  const start = numberValue(meta?.start) ?? cursor;
  const sourceIn = numberValue(meta?.in) ?? startTime.seconds ?? 0;
  if (!(duration > 0)) {
    warnings.push(`OTIO: skipped clip "${String(node.name ?? '')}" with no duration`);
    return { clip: null, advance: cursor };
  }
  const media = isRecord(node.media_reference) ? node.media_reference : null;
  const mediaSchema = String(media?.OTIO_SCHEMA ?? '');
  let path: string | null = null;
  if (media !== null && !mediaSchema.startsWith('MissingReference')) {
    const target = typeof media.target_url === 'string' ? media.target_url : null;
    if (target !== null && target.trim() !== '') path = pathFromUrl(target);
  }
  const clip: TimelineImportClip = {
    name: typeof node.name === 'string' && node.name !== '' ? node.name : `clip ${Math.round(start * 1000)}`,
    path,
    kind: 'video',
    start: Math.max(0, start),
    duration,
    in: Math.max(0, sourceIn),
    speed: clampSpeed(numberValue(meta?.speed) ?? 1),
    volume: clampVolume(numberValue(meta?.volume) ?? 1),
  };
  return { clip, advance: Math.max(cursor, start + duration) };
}

function collectOtioTracks(node: Record<string, unknown>, out: Array<Record<string, unknown>>, warnings: string[]): void {
  const schema = String(node.OTIO_SCHEMA ?? '');
  if (schema.startsWith('Track.')) {
    out.push(node);
    return;
  }
  if (schema.startsWith('Stack.')) {
    const children = Array.isArray(node.children) ? node.children : [];
    for (const child of children) {
      if (isRecord(child)) collectOtioTracks(child, out, warnings);
    }
    return;
  }
  warnings.push(`OTIO: skipped ${schema || 'unknown'} item in the tracks stack`);
}

export function importOtio(input: string | Record<string, unknown>): TimelineImport {
  let data: unknown = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input) as unknown;
    } catch {
      throw new Error('OTIO: not valid JSON');
    }
  }
  assertJsonDepth(data, MAX_JSON_DEPTH, 'OTIO');
  if (!isRecord(data)) throw new Error('OTIO: timeline is not a JSON object');
  const schema = String(data.OTIO_SCHEMA ?? '');
  if (!schema.startsWith('Timeline.')) throw new Error('OTIO: root is not a Timeline');
  const stack = isRecord(data.tracks) ? data.tracks : null;
  if (stack === null || !String(stack.OTIO_SCHEMA ?? '').startsWith('Stack.')) throw new Error('OTIO: timeline has no tracks stack');
  const warnings: string[] = [];
  const timelineMeta = xuemintMeta(data);
  const globalTime = rationalTime(data.global_start_time);
  const trackNodes: Array<Record<string, unknown>> = [];
  collectOtioTracks(stack, trackNodes, warnings);
  let width = numberValue(timelineMeta?.width);
  let height = numberValue(timelineMeta?.height);
  let fps = numberValue(timelineMeta?.fps) ?? globalTime.rate;
  const tracks: TimelineImportTrack[] = [];
  for (const trackNode of trackNodes) {
    const trackMeta = xuemintMeta(trackNode);
    const rawKind = String(trackNode.kind ?? trackMeta?.kind ?? '').toLowerCase();
    const kind: 'video' | 'audio' = rawKind === 'audio' ? 'audio' : 'video';
    const name = typeof trackNode.name === 'string' && trackNode.name !== '' ? trackNode.name : kind === 'audio' ? 'Audio' : 'Video';
    const children = Array.isArray(trackNode.children) ? trackNode.children : [];
    let cursor = 0;
    const clips: TimelineImportClip[] = [];
    for (const child of children) {
      if (!isRecord(child)) continue;
      const childSchema = String(child.OTIO_SCHEMA ?? '');
      if (childSchema.startsWith('Gap.')) {
        const range = isRecord(child.source_range) ? child.source_range : null;
        const duration = rationalTime(range?.duration);
        const meta = xuemintMeta(child);
        const gap = numberValue(meta?.duration) ?? duration.seconds ?? 0;
        if (fps === null && duration.rate !== null) fps = duration.rate;
        cursor += Math.max(0, gap);
        continue;
      }
      if (childSchema.startsWith('Clip.')) {
        const result = otioClip(child, cursor, warnings);
        if (result.clip !== null) {
          if (fps === null) {
            const range = isRecord(child.source_range) ? child.source_range : null;
            fps = rationalTime(range?.duration).rate ?? rationalTime(range?.start_time).rate;
          }
          const clip = { ...result.clip, kind };
          clips.push(clip);
        }
        cursor = result.advance;
        continue;
      }
      warnings.push(`OTIO: skipped ${childSchema || 'unknown'} track item`);
    }
    if (clips.length > 0) tracks.push({ name, kind, clips });
  }
  return {
    format: 'otio',
    name: typeof data.name === 'string' && data.name !== '' ? data.name : 'OTIO',
    width,
    height,
    fps,
    tracks,
    warnings,
  };
}

/* ------------------------------------------------------------------ EDL reader */

function edlTimecode(tc: string, fps: number): number | null {
  const match = /^(\d{2}):(\d{2}):(\d{2})[:;](\d{2})$/.exec(tc);
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[4]);
  const nominal = Math.max(1, Math.round(fps));
  if (frames >= nominal || minutes >= 60 || seconds >= 60) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * nominal + frames;
}

function splitEdlClipName(value: string): { name: string; path: string | null } {
  const trimmed = value.trim();
  const match = /^(.*?)\s+\((.+)\)$/.exec(trimmed);
  if (match === null) return { name: trimmed, path: null };
  const path = pathFromUrl(match[2]!.trim());
  return { name: match[1]!.trim(), path: path === '' ? null : path };
}

export function importEdl(text: string, options: TimelineImportOptions = {}): TimelineImport {
  const fps = options.fps ?? 30;
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('EDL: frame rate must be a positive number');
  const nominal = Math.max(1, Math.round(fps));
  const warnings: string[] = [];
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = source.split(/\r?\n/);
  let title = 'EDL';
  let dropFrameWarned = false;
  type EdlEvent = {
    event: number;
    channel: string;
    transition: string;
    srcIn: string;
    srcOut: string;
    recIn: string;
    recOut: string;
    name: string;
    path: string | null;
  };
  const events: EdlEvent[] = [];
  const eventPattern =
    /^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d{2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{2}:\d{2}:\d{2}[:;]\d{2})/;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const titleMatch = /^TITLE:\s*(.*)$/i.exec(trimmed);
    if (titleMatch !== null) {
      if (titleMatch[1]!.trim() !== '') title = titleMatch[1]!.trim();
      continue;
    }
    if (/^FCM:\s*DROP\s+FRAME/i.test(trimmed) && !dropFrameWarned) {
      dropFrameWarned = true;
      warnings.push('EDL: drop-frame timecode is read as non-drop-frame');
      continue;
    }
    if (/^FCM:/i.test(trimmed)) continue;
    const clipComment = /^\*\s*FROM CLIP NAME:\s*(.*)$/i.exec(trimmed) ?? /^\*\s*FROM CLIP:\s*(.*)$/i.exec(trimmed);
    if (clipComment !== null) {
      const last = events.at(-1);
      if (last !== undefined) {
        const parsed = splitEdlClipName(clipComment[1]!);
        last.name = parsed.name;
        last.path = parsed.path;
      }
      continue;
    }
    if (trimmed.startsWith('*')) continue;
    const match = eventPattern.exec(line);
    if (match === null) {
      if (/^\d/.test(trimmed)) warnings.push(`EDL: skipped malformed event line "${trimmed.slice(0, 60)}"`);
      continue;
    }
    const srcIn = match[5]!;
    const srcOut = match[6]!;
    const recIn = match[7]!;
    const recOut = match[8]!;
    if ([srcIn, srcOut, recIn, recOut].some((tc) => tc.includes(';')) && !dropFrameWarned) {
      dropFrameWarned = true;
      warnings.push('EDL: drop-frame timecode is read as non-drop-frame');
    }
    events.push({
      event: Number(match[1]),
      channel: match[3]!.toUpperCase(),
      transition: match[4]!.toUpperCase(),
      srcIn,
      srcOut,
      recIn,
      recOut,
      name: `clip ${Number(match[1])}`,
      path: null,
    });
  }
  if (events.length === 0) throw new Error('EDL: no CMX3600 events found');
  const tracks = new Map<string, { name: string; kind: 'video' | 'audio'; clips: TimelineImportClip[] }>();
  for (const event of events) {
    const transition = event.transition;
    if (transition !== 'C') {
      warnings.push(`EDL: event ${event.event} transition ${transition} is treated as a cut`);
    }
    const srcIn = edlTimecode(event.srcIn, fps);
    const srcOut = edlTimecode(event.srcOut, fps);
    const recIn = edlTimecode(event.recIn, fps);
    const recOut = edlTimecode(event.recOut, fps);
    if (srcIn === null || srcOut === null || recIn === null || recOut === null) {
      warnings.push(`EDL: skipped event ${event.event} with invalid timecode`);
      continue;
    }
    const start = recIn / nominal;
    const duration = (recOut - recIn) / nominal;
    const sourceSpan = (srcOut - srcIn) / nominal;
    if (!(duration > 0)) {
      warnings.push(`EDL: skipped event ${event.event} with no duration`);
      continue;
    }
    if (sourceSpan <= 0) warnings.push(`EDL: event ${event.event} has no source span; speed 1 is used`);
    const speed = sourceSpan > 0 ? round(sourceSpan / duration, 4) : 1;
    const channel = event.channel;
    const videoChannel = channel.includes('V') || channel === 'B';
    const kind: 'video' | 'audio' = videoChannel ? 'video' : 'audio';
    if (channel.includes('V') && channel.includes('A')) {
      warnings.push(`EDL: event ${event.event} channel ${channel} is read as video only`);
    }
    const key = kind === 'video' ? 'V' : channel;
    const existing = tracks.get(key) ?? {
      name: kind === 'video' ? 'Video' : channel === 'A' || channel === 'AA' ? 'Audio' : `Audio ${channel}`,
      kind,
      clips: [],
    };
    existing.clips.push({
      name: event.name,
      path: event.path,
      kind,
      start: Math.max(0, start),
      duration,
      in: Math.max(0, srcIn / nominal),
      speed,
      volume: 1,
    });
    tracks.set(key, existing);
  }
  return {
    format: 'edl',
    name: title,
    width: null,
    height: null,
    fps,
    tracks: [...tracks.values()],
    warnings,
  };
}

/* ------------------------------------------------------------------ AAF reader */

const AAF_CLASS = {
  compositionMob: '0d010101-0101-3500-060e-2b3402060101',
  masterMob: '0d010101-0101-3600-060e-2b3402060101',
  sourceMob: '0d010101-0101-3700-060e-2b3402060101',
  sequence: '0d010101-0101-0f00-060e-2b3402060101',
  sourceClip: '0d010101-0101-1100-060e-2b3402060101',
  filler: '0d010101-0101-0900-060e-2b3402060101',
} as const;

const AAF_DATA_DEF = {
  picture: '01030202-0100-0000-060e-2b3404010101',
  sound: '01030202-0200-0000-060e-2b3404010101',
  timecode: '01030201-0100-0000-060e-2b3404010101',
} as const;

type AafProp = { format: number; data: Uint8Array };

type AafNode = {
  entry: CfbEntry;
  props: Map<number, AafProp>;
  children: AafNode[];
};

function guidFromBytes(raw: Uint8Array): string {
  if (raw.length < 16) return '';
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  let hex = '';
  for (const index of order) hex += raw[index]!.toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hexBytes(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function utf16z(data: Uint8Array | undefined): string {
  if (data === undefined) return '';
  const units: number[] = [];
  for (let i = 0; i + 1 < data.length; i += 2) {
    const unit = data[i]! | (data[i + 1]! << 8);
    if (unit === 0) break;
    units.push(unit);
  }
  let out = '';
  for (let i = 0; i < units.length; i += 4096) out += String.fromCharCode(...units.slice(i, i + 4096));
  return out;
}

function aafPropData(node: AafNode, pid: number): Uint8Array | undefined {
  return node.props.get(pid)?.data;
}

function readPropertiesStream(data: Uint8Array): Map<number, AafProp> | null {
  if (data.length < 4 || data[0] !== 0x4c) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint16(2, true);
  const header = 4 + count * 6;
  if (header > data.length) throw new Error('AAF: truncated properties header');
  const props = new Map<number, AafProp>();
  let at = header;
  for (let i = 0; i < count; i += 1) {
    const pid = view.getUint16(4 + i * 6, true);
    const format = view.getUint16(6 + i * 6, true);
    const length = view.getUint16(8 + i * 6, true);
    if (at + length > data.length) throw new Error('AAF: property value lies outside its stream');
    props.set(pid, { format, data: data.subarray(at, at + length) });
    at += length;
  }
  return props;
}

function buildAafNode(entry: CfbEntry): AafNode {
  const stream = cfbChild(entry, 'properties');
  let props = new Map<number, AafProp>();
  if (stream?.kind === 'stream') {
    const parsed = readPropertiesStream(stream.data);
    if (parsed !== null) props = parsed;
  }
  return { entry, props, children: entry.children.map(buildAafNode) };
}

function walkAaf(node: AafNode, visit: (node: AafNode) => void): void {
  visit(node);
  for (const child of node.children) walkAaf(child, visit);
}

function aafStrongChild(node: AafNode, pid: number): AafNode | null {
  const prop = node.props.get(pid);
  if (prop === undefined) return null;
  const name = utf16z(prop.data);
  if (name === '') return null;
  const lower = name.toLowerCase();
  return node.children.find((child) => child.entry.kind === 'storage' && child.entry.name.toLowerCase() === lower) ?? null;
}

function aafVectorChildren(node: AafNode, pid: number): AafNode[] {
  const prop = node.props.get(pid);
  if (prop === undefined) return [];
  const indexName = utf16z(prop.data);
  const prefix = `${indexName}{`;
  const found = node.children.filter(
    (child) => child.entry.kind === 'storage' && (child.entry.name === indexName || child.entry.name.startsWith(prefix)),
  );
  const suffix = (name: string): number => {
    const match = /\{([0-9a-fA-F]+)\}$/.exec(name);
    return match === null ? Number.NaN : parseInt(match[1]!, 16);
  };
  return found.sort((a, b) => {
    const ai = suffix(a.entry.name);
    const bi = suffix(b.entry.name);
    if (Number.isNaN(ai) && Number.isNaN(bi)) return a.entry.name.localeCompare(b.entry.name);
    if (Number.isNaN(ai)) return 1;
    if (Number.isNaN(bi)) return -1;
    return ai - bi;
  });
}

function aafWeakGuid(node: AafNode, pid: number): string | null {
  const data = aafPropData(node, pid);
  if (data === undefined || data.length < 5) return null;
  const keySize = data[4]!;
  if (keySize < 16 || data.length < 5 + keySize) return null;
  return guidFromBytes(data.subarray(5, 5 + 16));
}

function aafI64(data: Uint8Array | undefined): number | null {
  if (data === undefined || data.length < 8) return null;
  const value = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(0, true);
  return Number(value);
}

function aafU32(data: Uint8Array | undefined): number | null {
  if (data === undefined || data.length < 4) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
}

function aafRational(data: Uint8Array | undefined): number | null {
  if (data === undefined || data.length < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const numerator = view.getInt32(0, true);
  const denominator = view.getInt32(4, true);
  if (denominator === 0) return null;
  return numerator / denominator;
}

function aafFirstSourceMob(node: AafNode, mobs: Map<string, AafNode>): AafNode | null {
  for (const slot of aafVectorChildren(node, 0x4403)) {
    const sequence = aafStrongChild(slot, 0x4803);
    if (sequence === null) continue;
    for (const component of aafVectorChildren(sequence, 0x1001)) {
      if (guidFromBytes(component.entry.clsid) !== AAF_CLASS.sourceClip) continue;
      const id = aafPropData(component, 0x1101);
      if (id === undefined || id.length < 32) continue;
      return mobs.get(hexBytes(id.subarray(0, 32))) ?? null;
    }
  }
  return null;
}

function aafLocatorPath(descriptor: AafNode | null): string | null {
  if (descriptor === null) return null;
  for (const locator of aafVectorChildren(descriptor, 0x2f01)) {
    const url = utf16z(aafPropData(locator, 0x4001));
    if (url !== '') return pathFromUrl(url);
  }
  return null;
}

function aafResolveMob(
  node: AafNode,
  mobs: Map<string, AafNode>,
): { path: string | null; width: number | null; height: number | null } {
  let fallback = '';
  let filePath: string | null = null;
  let width: number | null = null;
  let height: number | null = null;
  const seen = new Set<AafNode>();
  let current: AafNode | null = node;
  for (let hop = 0; hop < 8 && current !== null && !seen.has(current); hop += 1) {
    seen.add(current);
    const name = utf16z(aafPropData(current, 0x4402));
    if (name !== '') fallback = fallback === '' ? name : fallback;
    const descriptor = aafStrongChild(current, 0x4701);
    if (descriptor !== null) {
      const w = aafU32(aafPropData(descriptor, 0x3203));
      const h = aafU32(aafPropData(descriptor, 0x3202));
      if (width === null && w !== null && w > 0) width = w;
      if (height === null && h !== null && h > 0) height = h;
      if (filePath === null) filePath = aafLocatorPath(descriptor);
    }
    const classId = guidFromBytes(current.entry.clsid);
    if (classId === AAF_CLASS.sourceMob) {
      if (name !== '') filePath = name;
      else if (filePath === null) filePath = aafLocatorPath(descriptor);
      break;
    }
    const next = aafFirstSourceMob(current, mobs);
    if (next === null) {
      if (name !== '') filePath = filePath ?? name;
      break;
    }
    if (descriptor !== null && classId !== AAF_CLASS.masterMob && classId !== AAF_CLASS.compositionMob) {
      if (name !== '') filePath = name;
      break;
    }
    current = next;
  }
  return { path: filePath ?? (fallback === '' ? null : fallback), width, height };
}

export function importAaf(bytes: Uint8Array, options: TimelineImportOptions = {}): TimelineImport {
  const root = buildAafNode(readCfb(bytes));
  const nodes: AafNode[] = [];
  walkAaf(root, (node) => nodes.push(node));
  const mobs = new Map<string, AafNode>();
  let composition: AafNode | null = null;
  for (const node of nodes) {
    if (node.entry.kind !== 'storage') continue;
    const id = aafPropData(node, 0x4401);
    if (id === undefined || id.length < 32) continue;
    mobs.set(hexBytes(id.subarray(0, 32)), node);
    if (composition === null && guidFromBytes(node.entry.clsid) === AAF_CLASS.compositionMob) composition = node;
  }
  if (composition === null) throw new Error('AAF: no composition mob found');
  const warnings: string[] = [];
  const name = utf16z(aafPropData(composition, 0x4402)) || 'AAF';
  const tracks: TimelineImportTrack[] = [];
  let videoFps: number | null = null;
  let audioFps: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  for (const slot of aafVectorChildren(composition, 0x4403)) {
    const slotName = utf16z(aafPropData(slot, 0x4802));
    const rate = aafRational(aafPropData(slot, 0x4b01));
    const fps = rate !== null && rate > 0 ? rate : options.fps ?? 30;
    const sequence = aafStrongChild(slot, 0x4803);
    if (sequence === null) {
      warnings.push(`AAF: slot "${slotName}" has no sequence`);
      continue;
    }
    const components = aafVectorChildren(sequence, 0x1001);
    let dataDef = aafWeakGuid(sequence, 0x0201);
    if (dataDef === null) {
      for (const component of components) {
        dataDef = aafWeakGuid(component, 0x0201);
        if (dataDef !== null) break;
      }
    }
    if (dataDef === AAF_DATA_DEF.timecode || (dataDef === null && slotName.toUpperCase().startsWith('TC'))) continue;
    let kind: 'video' | 'audio';
    if (dataDef === AAF_DATA_DEF.sound) kind = 'audio';
    else if (dataDef === AAF_DATA_DEF.picture) kind = 'video';
    else {
      kind = 'video';
      warnings.push(`AAF: slot "${slotName}" has no data definition; read as video`);
    }
    let cursor = 0;
    const clips: TimelineImportClip[] = [];
    for (const component of components) {
      const componentClass = guidFromBytes(component.entry.clsid);
      const length = aafI64(aafPropData(component, 0x0202)) ?? 0;
      const frames = Math.max(0, length);
      if (componentClass === AAF_CLASS.filler) {
        cursor += frames;
        continue;
      }
      if (componentClass !== AAF_CLASS.sourceClip) {
        warnings.push(`AAF: skipped component ${componentClass || 'unknown'} in slot "${slotName}"`);
        cursor += frames;
        continue;
      }
      const mobId = aafPropData(component, 0x1101);
      const target = mobId === undefined || mobId.length < 32 ? undefined : mobs.get(hexBytes(mobId.subarray(0, 32)));
      if (target === undefined) {
        warnings.push(`AAF: source clip in slot "${slotName}" references a missing mob`);
        cursor += frames;
        continue;
      }
      const resolved = aafResolveMob(target, mobs);
      if (width === null && resolved.width !== null) width = resolved.width;
      if (height === null && resolved.height !== null) height = resolved.height;
      if (resolved.path === null) {
        warnings.push(`AAF: source clip in slot "${slotName}" has no media path`);
        cursor += frames;
        continue;
      }
      if (!(frames > 0)) continue;
      const startFrames = aafI64(aafPropData(component, 0x1201)) ?? 0;
      const start = cursor / fps;
      clips.push({
        name: basename(resolved.path) || `clip ${clips.length + 1}`,
        path: resolved.path,
        kind,
        start,
        duration: frames / fps,
        in: Math.max(0, startFrames) / fps,
        speed: 1,
        volume: 1,
      });
      cursor += frames;
    }
    if (clips.length > 0) {
      tracks.push({ name: slotName || (kind === 'audio' ? 'Audio' : 'Video'), kind, clips });
      if (kind === 'video' && videoFps === null) videoFps = fps;
      if (kind === 'audio' && audioFps === null) audioFps = fps;
    }
  }
  return {
    format: 'aaf',
    name,
    width,
    height,
    fps: videoFps ?? audioFps ?? options.fps ?? 30,
    tracks,
    warnings,
  };
}

/* ------------------------------------------------------------------ OMF reader */

function omfString(bytes: Uint8Array | null): string {
  if (bytes === null) return '';
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  return new TextDecoder('utf-8').decode(bytes.subarray(0, end));
}

function omfClass(container: BentoContainer, obj: number): string {
  return omfString(bentoGet(container, obj, 'OMFI:OOBJ:ObjClass'));
}

function omfStr(container: BentoContainer, obj: number, name: string): string {
  return omfString(bentoGet(container, obj, name));
}

function omfBeU16(bytes: Uint8Array | null): number | null {
  if (bytes === null || bytes.length < 2) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(0, false);
}

function omfBeU32(bytes: Uint8Array | null): number | null {
  if (bytes === null || bytes.length < 4) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
}

function omfBeI32(bytes: Uint8Array | null): number | null {
  if (bytes === null || bytes.length < 4) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(0, false);
}

function omfRational(container: BentoContainer, obj: number, name: string): number | null {
  const bytes = bentoGet(container, obj, name);
  if (bytes === null || bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numerator = view.getInt32(0, false);
  const denominator = view.getInt32(4, false);
  if (denominator === 0) return null;
  return numerator / denominator;
}

function omfRefArray(container: BentoContainer, obj: number, name: string): number[] {
  const bytes = bentoGet(container, obj, name);
  if (bytes === null || bytes.length < 2) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(0, false);
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = 2 + i * 4;
    if (at + 4 > bytes.length) break;
    out.push(view.getUint32(at, false));
  }
  return out;
}

function omfUid(container: BentoContainer, obj: number): string | null {
  const bytes = bentoGet(container, obj, 'OMFI:MOBJ:MobID') ?? bentoGet(container, obj, 'OMFI:SCLP:SourceID');
  if (bytes === null || bytes.length < 12) return null;
  return hexBytes(bytes.subarray(0, 12));
}

function omfFirstSourceUid(container: BentoContainer, mob: number): string | null {
  for (const slot of omfRefArray(container, mob, 'OMFI:MOBJ:Slots')) {
    const segment = bentoRef(container, slot, 'OMFI:MSLT:Segment');
    if (segment === null) continue;
    if (omfClass(container, segment) !== 'SCLP') continue;
    const uid = omfUid(container, segment);
    if (uid !== null) return uid;
  }
  return null;
}

function omfDescriptorPath(container: BentoContainer, mob: number): string | null {
  const descriptor =
    bentoRef(container, mob, 'OMFI:SMOB:MediaDescription') ??
    bentoRef(container, mob, 'OMFI:MOBJ:MediaDescription') ??
    bentoRef(container, mob, 'OMFI:MDFL:MediaDescription');
  if (descriptor === null) return null;
  for (const locator of omfRefArray(container, descriptor, 'OMFI:MDES:Locator')) {
    const cls = omfClass(container, locator);
    if (cls === 'NETL') {
      const url = omfStr(container, locator, 'OMFI:NETL:URLString');
      if (url !== '') return pathFromUrl(url);
    }
    const path =
      omfStr(container, locator, 'OMFI:DOSL:PathName') ||
      omfStr(container, locator, 'OMFI:UNXL:PathName') ||
      omfStr(container, locator, 'OMFI:NETL:URLString');
    if (path !== '') return cls === 'NETL' ? pathFromUrl(path) : path;
  }
  return null;
}

function omfResolvePath(container: BentoContainer, mobs: Map<string, number>, uid: string): string | null {
  let current: number | undefined = mobs.get(uid);
  let fallback = '';
  const seen = new Set<number>();
  for (let hop = 0; hop < 8 && current !== undefined && !seen.has(current); hop += 1) {
    seen.add(current);
    const cls = omfClass(container, current);
    const name = omfStr(container, current, 'OMFI:MOBJ:Name');
    if (cls === 'SMOB') {
      const descPath = omfDescriptorPath(container, current);
      if (name !== '') return name;
      if (descPath !== null) return descPath;
      return fallback === '' ? null : fallback;
    }
    if (name !== '') fallback = fallback === '' ? name : fallback;
    const descPath = omfDescriptorPath(container, current);
    if (descPath !== null && cls !== 'MMOB' && cls !== 'CMOB') return name !== '' ? name : descPath;
    const next = omfFirstSourceUid(container, current);
    if (next === null) break;
    current = mobs.get(next);
  }
  return fallback === '' ? null : fallback;
}

export function importOmf(bytes: Uint8Array, options: TimelineImportOptions = {}): TimelineImport {
  const container = parseBento(bytes);
  const warnings: string[] = [];
  const mobs = new Map<string, number>();
  let composition: number | null = null;
  let head: number | null = null;
  for (const id of container.objects.keys()) {
    const cls = omfClass(container, id);
    if (cls === 'HEAD') head = id;
    if (cls === 'CMOB' && composition === null) composition = id;
    if (cls === 'CMOB' || cls === 'MMOB' || cls === 'SMOB') {
      const uid = omfUid(container, id);
      if (uid !== null) mobs.set(uid, id);
    }
  }
  if (composition === null && head !== null) {
    for (const primary of omfRefArray(container, head, 'OMFI:HEAD:PrimaryMobs')) {
      if (omfClass(container, primary) === 'CMOB') {
        composition = primary;
        break;
      }
    }
  }
  if (composition === null) throw new Error('OMF: no composition mob found');
  const name = omfStr(container, composition, 'OMFI:MOBJ:Name') || 'OMF';
  let fps: number | null = null;
  const tracks: TimelineImportTrack[] = [];
  let audioCount = 0;
  for (const slot of omfRefArray(container, composition, 'OMFI:MOBJ:Slots')) {
    const segment = bentoRef(container, slot, 'OMFI:MSLT:Segment');
    if (segment === null) continue;
    const segmentClass = omfClass(container, segment);
    if (segmentClass === 'TCCP') {
      const value = omfBeU16(bentoGet(container, segment, 'OMFI:TCCP:FPS'));
      if (value !== null && value > 0 && fps === null) fps = value;
      continue;
    }
    if (segmentClass !== 'SEQU') {
      warnings.push(`OMF: skipped ${segmentClass || 'unknown'} slot`);
      continue;
    }
    const rate = omfRational(container, slot, 'OMFI:MSLT:EditRate');
    const editRate = rate !== null && rate > 0 ? rate : 48000;
    const trackDesc = bentoRef(container, slot, 'OMFI:MSLT:TrackDesc');
    const trackName = trackDesc === null ? '' : omfStr(container, trackDesc, 'OMFI:TRKD:TrackName');
    let cursor = 0;
    const clips: TimelineImportClip[] = [];
    for (const component of omfRefArray(container, segment, 'OMFI:SEQU:Components')) {
      const cls = omfClass(container, component);
      const rawLength = omfBeI32(bentoGet(container, component, 'OMFI:CPNT:Length')) ?? 0;
      const length = Math.max(0, rawLength);
      if (cls === 'FILL') {
        cursor += length;
        continue;
      }
      if (cls !== 'SCLP' && cls !== 'EFFE') {
        warnings.push(`OMF: skipped ${cls || 'unknown'} component`);
        cursor += length;
        continue;
      }
      let source = component;
      let volume = 1;
      if (cls === 'EFFE') {
        let input: number | null = null;
        let gain: number | null = null;
        for (const effectSlot of omfRefArray(container, component, 'OMFI:EFFE:EffectSlots')) {
          const argId = omfBeU32(bentoGet(container, effectSlot, 'OMFI:ESLT:ArgID'));
          const value = bentoRef(container, effectSlot, 'OMFI:ESLT:ArgValue');
          if (argId === 0xffffffff && value !== null) input = value;
          else if (argId === 1 && value !== null) gain = value;
        }
        if (input !== null) source = input;
        if (gain !== null) {
          const value = omfRational(container, gain, 'OMFI:CVAL:Value');
          if (value !== null && value >= 0) volume = value;
        }
      }
      if (omfClass(container, source) !== 'SCLP') {
        warnings.push('OMF: skipped effect without a source clip');
        cursor += length;
        continue;
      }
      const sourceUid = omfUid(container, source);
      const path = sourceUid === null ? null : omfResolvePath(container, mobs, sourceUid);
      if (path === null) {
        warnings.push(`OMF: clip at ${round(cursor / editRate, 3)}s has no source media`);
        cursor += length;
        continue;
      }
      if (!(length > 0)) continue;
      const startTime = omfBeI32(bentoGet(container, source, 'OMFI:SCLP:StartTime')) ?? 0;
      clips.push({
        name: basename(path) || `clip ${clips.length + 1}`,
        path,
        kind: 'audio',
        start: cursor / editRate,
        duration: length / editRate,
        in: Math.max(0, startTime) / editRate,
        speed: 1,
        volume: clampVolume(volume),
      });
      cursor += length;
    }
    if (clips.length > 0) {
      audioCount += 1;
      tracks.push({
        name: trackName || (audioCount === 1 ? 'Audio' : `Audio ${audioCount}`),
        kind: 'audio',
        clips,
      });
    }
  }
  return {
    format: 'omf',
    name,
    width: null,
    height: null,
    fps: fps ?? options.fps ?? 30,
    tracks,
    warnings,
  };
}

/* ------------------------------------------------------------------ dispatch and placement */

export function importTimeline(bytes: Uint8Array, format: TimelineImportFormat, options: TimelineImportOptions = {}): TimelineImport {
  if (format === 'aaf') return importAaf(bytes, options);
  if (format === 'omf') return importOmf(bytes, options);
  const text = new TextDecoder('utf-8').decode(bytes);
  if (format === 'fcpxml') return importFcpxml(text);
  if (format === 'otio') return importOtio(text);
  if (format === 'edl') return importEdl(text, options);
  throw new Error(`Unknown timeline format ${String(format)}`);
}

export async function timelineImportOps(
  imported: TimelineImport,
  options: { at?: number; resolveAsset: TimelineImportResolve },
): Promise<TimelineImportPlan> {
  const at = options.at ?? 0;
  const ops: ImportOp[] = [];
  const trackIds: string[] = [];
  const clipIds: string[] = [];
  const missing: string[] = [];
  const warnings: string[] = [];
  const missingSeen = new Set<string>();
  for (const track of imported.tracks) {
    const placed: Array<{ clip: TimelineImportClip; assetId: string; duration: number }> = [];
    for (const clip of track.clips) {
      const duration = round(clip.duration, 6);
      if (!Number.isFinite(clip.start) || !Number.isFinite(clip.in) || !(duration > 0)) {
        warnings.push(`skipped clip "${clip.name}" with invalid timing`);
        continue;
      }
      const path = clip.path?.trim() ?? '';
      if (path === '') {
        warnings.push(`clip "${clip.name}" has no media path`);
        continue;
      }
      let assetId: string | null = null;
      try {
        assetId = await options.resolveAsset(path);
      } catch {
        assetId = null;
      }
      if (assetId === null) {
        if (!missingSeen.has(path)) {
          missingSeen.add(path);
          missing.push(path);
        }
        warnings.push(`missing media: ${path}`);
        continue;
      }
      placed.push({ clip, assetId, duration });
    }
    if (placed.length === 0) continue;
    const kind: 'video' | 'audio' = track.kind === 'audio' ? 'audio' : 'video';
    const trackId = newId('trk');
    const trackName = (track.name.trim() || (kind === 'audio' ? 'Audio' : 'Video')).slice(0, 100);
    ops.push({ op: 'track.add', args: { id: trackId, kind, name: trackName } });
    for (const { clip, assetId, duration } of placed) {
      const clipId = newId('clp');
      const start = round(Math.max(0, at + clip.start), 6);
      const sourceIn = round(Math.max(0, clip.in), 6);
      ops.push({
        op: 'clip.add',
        args: {
          id: clipId,
          trackId,
          assetId,
          start,
          duration,
          in: sourceIn,
          speed: clampSpeed(clip.speed),
          volume: clampVolume(clip.volume),
        },
      });
      clipIds.push(clipId);
    }
    trackIds.push(trackId);
  }
  return { ops, trackIds, clipIds, missing, warnings };
}

