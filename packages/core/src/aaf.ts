import { inflateSync } from 'node:zlib';
import { durationOf, type Project } from '@xuemint/schema';
import { AAF_DICTIONARY_BLOB } from './aaf-dictionary.js';
import { writeCfb, type CfbNodeInput } from './cfb.js';

/* ------------------------------------------------------------------ AAF Edit Protocol export (BM4) */

const SF_DATA = 130;
const SF_STRONG = 34;
const SF_STRONG_VECTOR = 50;
const SF_STRONG_SET = 58;
const SF_WEAK = 2;

const CLASS = {
  root: 'b3b398a5-1c90-11d4-8053-080036210804',
  header: '0d010101-0101-2f00-060e-2b3402060101',
  dictionary: '0d010101-0101-2200-060e-2b3402060101',
  identification: '0d010101-0101-3000-060e-2b3402060101',
  contentStorage: '0d010101-0101-1800-060e-2b3402060101',
  compositionMob: '0d010101-0101-3500-060e-2b3402060101',
  masterMob: '0d010101-0101-3600-060e-2b3402060101',
  sourceMob: '0d010101-0101-3700-060e-2b3402060101',
  timelineMobSlot: '0d010101-0101-3b00-060e-2b3402060101',
  sequence: '0d010101-0101-0f00-060e-2b3402060101',
  sourceClip: '0d010101-0101-1100-060e-2b3402060101',
  filler: '0d010101-0101-0900-060e-2b3402060101',
  cdciDescriptor: '0d010101-0101-2800-060e-2b3402060101',
  networkLocator: '0d010101-0101-3200-060e-2b3402060101',
} as const;

const DATA_DEF = {
  picture: '01030202-0100-0000-060e-2b3404010101',
  sound: '01030202-0200-0000-060e-2b3404010101',
  timecode: '01030201-0100-0000-060e-2b3404010101',
} as const;

const OP_EDIT_PROTOCOL = '0d011201-0100-0000-060e-2b3404010105';

const WEAK_TAG_DATA_DEFS = 2;
const PID_IDENTIFICATION = 0x1b01;

function guidBytes(guid: string): Uint8Array {
  const hex = guid.replace(/-/g, '');
  const raw = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) raw[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const out = new Uint8Array(16);
  out[0] = raw[3]!;
  out[1] = raw[2]!;
  out[2] = raw[1]!;
  out[3] = raw[0]!;
  out[4] = raw[5]!;
  out[5] = raw[4]!;
  out[6] = raw[7]!;
  out[7] = raw[6]!;
  for (let i = 8; i < 16; i += 1) out[i] = raw[i]!;
  return out;
}

function utf16z(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2 + 2);
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    out[i * 2] = unit & 255;
    out[i * 2 + 1] = (unit >> 8) & 255;
  }
  return out;
}

function u16le(value: number): Uint8Array {
  return Uint8Array.of(value & 255, (value >> 8) & 255);
}

function u32le(value: number): Uint8Array {
  return Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
}

function i64le(value: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setBigInt64(0, BigInt(Math.round(value)), true);
  return out;
}

function rational(num: number, den: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setInt32(0, Math.max(-2147483648, Math.min(2147483647, Math.round(num))), true);
  view.setInt32(4, Math.max(-2147483648, Math.min(2147483647, Math.round(den))), true);
  return out;
}

function timestamp(date: Date): Uint8Array {
  return Uint8Array.of(
    date.getUTCFullYear() & 255,
    (date.getUTCFullYear() >> 8) & 255,
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    0,
  );
}

function mix(z: bigint): bigint {
  let x = z & 0xffffffffffffffffn;
  x = ((x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  x = ((x ^ (x >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  return (x ^ (x >> 31n)) & 0xffffffffffffffffn;
}

function fnv(bytes: number[], seed: bigint): bigint {
  let hash = seed;
  for (const byte of bytes) hash = ((hash ^ BigInt(byte)) * 0x00000100000001b3n) & 0xffffffffffffffffn;
  return hash;
}

function mobId(seed: bigint, n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  out.set([0x06, 0x0a, 0x2b, 0x34, 0x01, 0x01, 0x01, 0x05, 0x01, 0x01, 0x0f, 0x20, 0x13], 0);
  const a = mix(seed ^ ((n * 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn));
  const b = mix(a ^ 0xd6e8feb86659fd93n);
  const view = new DataView(out.buffer);
  view.setBigUint64(16, a, true);
  view.setBigUint64(24, b, true);
  out[22] = (out[22]! & 0x0f) | 0x40;
  out[24] = (out[24]! & 0x3f) | 0x80;
  return out;
}

type AafProp = { pid: number; format: number; data: Uint8Array };

type AafObject = {
  name: string;
  classId: string;
  props: AafProp[];
  children: AafObject[];
  streams: Map<string, Uint8Array>;
};

function obj(name: string, classId: string): AafObject {
  return { name, classId, props: [], children: [], streams: new Map() };
}

function dataProp(target: AafObject, pid: number, data: Uint8Array): void {
  target.props.push({ pid, format: SF_DATA, data });
}

function strongProp(target: AafObject, pid: number, child: AafObject): void {
  target.children.push(child);
  target.props.push({ pid, format: SF_STRONG, data: utf16z(child.name) });
}

function vectorProp(target: AafObject, pid: number, indexName: string, items: AafObject[]): void {
  target.props.push({ pid, format: SF_STRONG_VECTOR, data: utf16z(indexName) });
  const index = new Uint8Array(12 + items.length * 4);
  const view = new DataView(index.buffer);
  view.setUint32(0, items.length, true);
  view.setUint32(4, items.length, true);
  view.setUint32(8, 0xffffffff, true);
  items.forEach((item, i) => {
    view.setUint32(12 + i * 4, i, true);
    item.name = `${indexName}{${i.toString(16)}}`;
    target.children.push(item);
  });
  target.streams.set(`${indexName} index`, index);
}

function setProp(target: AafObject, pid: number, indexName: string, keyPid: number, keySize: number, items: Array<{ key: Uint8Array; node: AafObject }>): void {
  target.props.push({ pid, format: SF_STRONG_SET, data: utf16z(indexName) });
  const index = new Uint8Array(15 + items.length * (8 + keySize));
  const view = new DataView(index.buffer);
  view.setUint32(0, items.length, true);
  view.setUint32(4, items.length, true);
  view.setUint32(8, 0xffffffff, true);
  view.setUint16(12, keyPid, true);
  index[14] = keySize;
  let at = 15;
  items.forEach((item, i) => {
    view.setUint32(at, i, true);
    view.setUint32(at + 4, 1, true);
    index.set(item.key.subarray(0, keySize), at + 8);
    at += 8 + keySize;
    item.node.name = `${indexName}{${i.toString(16)}}`;
    target.children.push(item.node);
  });
  target.streams.set(`${indexName} index`, index);
}

function weakProp(target: AafObject, pid: number, tag: number, keyPid: number, key: Uint8Array): void {
  const data = new Uint8Array(5 + key.length);
  const view = new DataView(data.buffer);
  view.setUint16(0, tag, true);
  view.setUint16(2, keyPid, true);
  data[4] = key.length;
  data.set(key, 5);
  target.props.push({ pid, format: SF_WEAK, data });
}

function propertiesStream(target: AafObject): Uint8Array {
  const header = new Uint8Array(4 + target.props.length * 6);
  header[0] = 0x4c;
  header[1] = 32;
  const view = new DataView(header.buffer);
  view.setUint16(2, target.props.length, true);
  let total = header.length;
  target.props.forEach((prop, i) => {
    view.setUint16(4 + i * 6, prop.pid, true);
    view.setUint16(4 + i * 6 + 2, prop.format, true);
    view.setUint16(4 + i * 6 + 4, prop.data.length, true);
    total += prop.data.length;
  });
  const out = new Uint8Array(total);
  out.set(header, 0);
  let at = header.length;
  for (const prop of target.props) {
    out.set(prop.data, at);
    at += prop.data.length;
  }
  return out;
}

function toCfb(target: AafObject): CfbNodeInput {
  const children: CfbNodeInput[] = [];
  for (const child of target.children) children.push(toCfb(child));
  const streams: CfbNodeInput[] = [{ name: 'properties', kind: 'stream', data: propertiesStream(target) }];
  for (const [name, data] of target.streams) streams.push({ name, kind: 'stream', data });
  return { name: target.name, kind: 'storage', clsid: guidBytes(target.classId), children: [...streams, ...children] };
}

type DictEntry = { path: string; class_id?: string; data?: string };

let templateCache: DictEntry[] | null = null;

function dictionaryTemplate(): DictEntry[] {
  if (templateCache === null) {
    const json = inflateSync(Buffer.from(AAF_DICTIONARY_BLOB, 'base64')).toString('utf8');
    templateCache = (JSON.parse(json) as { entries: DictEntry[] }).entries;
  }
  return templateCache;
}

type TemplateNode = { name: string; kind: 'storage' | 'stream'; clsid?: Uint8Array; data?: Uint8Array; children: Map<string, TemplateNode> };

function templateTree(prefix: string): TemplateNode {
  const root: TemplateNode = { name: prefix, kind: 'storage', children: new Map() };
  for (const entry of dictionaryTemplate()) {
    if (entry.path !== prefix && !entry.path.startsWith(`${prefix}/`)) continue;
    const parts = entry.path.slice(prefix.length + 1).split('/').filter((part) => part !== '');
    if (entry.path === prefix) {
      if (entry.class_id !== undefined) root.clsid = guidBytes(entry.class_id);
      continue;
    }
    let cursor = root;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      const last = i === parts.length - 1;
      let next = cursor.children.get(part);
      if (next === undefined) {
        next = last && entry.data !== undefined
          ? { name: part, kind: 'stream', data: new Uint8Array(Buffer.from(entry.data, 'base64')), children: new Map() }
          : { name: part, kind: 'storage', children: new Map() };
        cursor.children.set(part, next);
      }
      if (last && entry.class_id !== undefined) next.clsid = guidBytes(entry.class_id);
      cursor = next;
    }
  }
  return root;
}

function templateToCfb(node: TemplateNode): CfbNodeInput {
  if (node.kind === 'stream') return { name: node.name, kind: 'stream', data: node.data ?? new Uint8Array(0) };
  return {
    name: node.name,
    kind: 'storage',
    ...(node.clsid === undefined ? {} : { clsid: node.clsid }),
    children: [...node.children.values()].map(templateToCfb),
  };
}

export type AafOptions = {
  /** Composition name; defaults to the project name. */
  name?: string;
  /** Timestamp written to the header and mobs; defaults to the current time. */
  now?: Date;
};

/**
 * Export the project as an AAF Edit Protocol file: a compound file holding the AAF dictionary,
 * header, identification, content storage, a composition mob with one timeline slot per track
 * (sequences of source clips and fillers), a master mob and a file source mob with a CDCI
 * descriptor and locator per asset.
 */
export function exportAaf(project: Project, options: AafOptions = {}): Uint8Array {
  const now = options.now ?? new Date();
  const fps = project.fps;
  const rate = rational(Math.round(fps * 1000), 1000);
  const totalFrames = Math.max(1, Math.round(durationOf(project) * fps));
  const toFrames = (seconds: number): number => Math.round(seconds * fps);
  const name = options.name ?? project.name;

  let seed = fnv([...name].map((c) => c.charCodeAt(0)), 0xcbf29ce484222325n);
  for (const asset of project.assets) seed = fnv([...asset.path].map((c) => c.charCodeAt(0)), seed);
  let nextId = 0n;
  const newId = (): Uint8Array => {
    nextId += 1n;
    return mobId(seed, nextId);
  };

  const mobs: Array<{ key: Uint8Array; node: AafObject }> = [];
  const masterRef = new Map<string, { id: Uint8Array; slot: number }>();
  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));

  for (const asset of project.assets) {
    const kind = asset.kind === 'audio' ? 'sound' : 'picture';
    const dataDef = kind === 'sound' ? DATA_DEF.sound : DATA_DEF.picture;
    const frames = Math.max(1, Math.round((asset.duration ?? durationOf(project)) * fps));
    const fileId = newId();
    const fileSequence = obj('Segment-4803', CLASS.sequence);
    weakProp(fileSequence, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
    dataProp(fileSequence, 0x0202, i64le(frames));
    vectorProp(fileSequence, 0x1001, 'Components-1001', []);
    const fileSlot = obj('Slots-4403{0}', CLASS.timelineMobSlot);
    dataProp(fileSlot, 0x4801, u32le(1));
    dataProp(fileSlot, 0x4802, utf16z('A1'));
    dataProp(fileSlot, 0x4b01, rate);
    dataProp(fileSlot, 0x4b02, i64le(0));
    strongProp(fileSlot, 0x4803, fileSequence);
    const fileMob = obj('Mobs-1901{0}', CLASS.sourceMob);
    dataProp(fileMob, 0x4402, utf16z(asset.path));
    dataProp(fileMob, 0x4401, fileId);
    dataProp(fileMob, 0x4405, timestamp(now));
    dataProp(fileMob, 0x4404, timestamp(now));
    vectorProp(fileMob, 0x4403, 'Slots-4403', [fileSlot]);
    if (kind === 'picture') {
      const descriptor = obj('EssenceDescription-4701', CLASS.cdciDescriptor);
      const width = asset.width ?? project.width;
      const height = asset.height ?? project.height;
      dataProp(descriptor, 0x3203, u32le(width));
      dataProp(descriptor, 0x3202, u32le(height));
      dataProp(descriptor, 0x3001, rate);
      dataProp(descriptor, 0x3002, i64le(frames));
      dataProp(descriptor, 0x3301, u32le(8));
      dataProp(descriptor, 0x3302, u32le(4));
      dataProp(descriptor, 0x320c, Uint8Array.of(0));
      const lineMap = new Uint8Array(8);
      new DataView(lineMap.buffer).setInt32(0, 42, true);
      new DataView(lineMap.buffer).setInt32(4, 0, true);
      dataProp(descriptor, 0x320d, lineMap);
      dataProp(descriptor, 0x320e, rational(width, height));
      const locator = obj('Locator-2f01{0}', CLASS.networkLocator);
      const url = `file:///${asset.path.replace(/\\/g, '/').replace(/^\/+/, '')}`;
      dataProp(locator, 0x4001, utf16z(url));
      vectorProp(descriptor, 0x2f01, 'Locator-2f01', [locator]);
      strongProp(fileMob, 0x4701, descriptor);
    }
    mobs.push({ key: fileId, node: fileMob });

    const masterId = newId();
    const masterClip = obj('Components-1001{0}', CLASS.sourceClip);
    weakProp(masterClip, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
    dataProp(masterClip, 0x0202, i64le(frames));
    dataProp(masterClip, 0x1201, i64le(0));
    dataProp(masterClip, 0x1101, fileId);
    dataProp(masterClip, 0x1102, u32le(1));
    const masterSequence = obj('Segment-4803', CLASS.sequence);
    weakProp(masterSequence, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
    dataProp(masterSequence, 0x0202, i64le(frames));
    vectorProp(masterSequence, 0x1001, 'Components-1001', [masterClip]);
    const masterSlot = obj('Slots-4403{0}', CLASS.timelineMobSlot);
    dataProp(masterSlot, 0x4801, u32le(1));
    dataProp(masterSlot, 0x4802, utf16z('A1'));
    dataProp(masterSlot, 0x4b01, rate);
    dataProp(masterSlot, 0x4b02, i64le(0));
    strongProp(masterSlot, 0x4803, masterSequence);
    const masterMob = obj('Mobs-1901{0}', CLASS.masterMob);
    dataProp(masterMob, 0x4402, utf16z(asset.path));
    dataProp(masterMob, 0x4401, masterId);
    dataProp(masterMob, 0x4405, timestamp(now));
    dataProp(masterMob, 0x4404, timestamp(now));
    vectorProp(masterMob, 0x4403, 'Slots-4403', [masterSlot]);
    mobs.push({ key: masterId, node: masterMob });
    masterRef.set(asset.id, { id: masterId, slot: 1 });
  }

  const compSlots: AafObject[] = [];
  let slotId = 1;
  for (const track of project.tracks) {
    if (track.kind === 'caption') continue;
    const kind = track.kind === 'audio' ? 'sound' : 'picture';
    const dataDef = kind === 'sound' ? DATA_DEF.sound : DATA_DEF.picture;
    const components: AafObject[] = [];
    let cursor = 0;
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    for (const clip of clips) {
      const startFrame = toFrames(clip.start);
      if (startFrame > cursor) {
        const filler = obj('Components-1001{0}', CLASS.filler);
        weakProp(filler, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
        dataProp(filler, 0x0202, i64le(startFrame - cursor));
        components.push(filler);
        cursor = startFrame;
      }
      const clipFrames = Math.max(1, toFrames(clip.duration));
      const asset = clip.assetId === null ? undefined : assetById.get(clip.assetId);
      const ref = clip.assetId === null ? undefined : masterRef.get(clip.assetId);
      if (asset !== undefined && ref !== undefined) {
        const sourceClip = obj('Components-1001{0}', CLASS.sourceClip);
        weakProp(sourceClip, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
        dataProp(sourceClip, 0x0202, i64le(clipFrames));
        dataProp(sourceClip, 0x1201, i64le(toFrames(clip.in)));
        dataProp(sourceClip, 0x1101, ref.id);
        dataProp(sourceClip, 0x1102, u32le(ref.slot));
        components.push(sourceClip);
      } else {
        const filler = obj('Components-1001{0}', CLASS.filler);
        weakProp(filler, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
        dataProp(filler, 0x0202, i64le(clipFrames));
        components.push(filler);
      }
      cursor += clipFrames;
    }
    if (cursor < totalFrames) {
      const filler = obj('Components-1001{0}', CLASS.filler);
      weakProp(filler, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
      dataProp(filler, 0x0202, i64le(totalFrames - cursor));
      components.push(filler);
    }
    const sequence = obj('Segment-4803', CLASS.sequence);
    weakProp(sequence, 0x0201, WEAK_TAG_DATA_DEFS, PID_IDENTIFICATION, guidBytes(dataDef));
    dataProp(sequence, 0x0202, i64le(totalFrames));
    vectorProp(sequence, 0x1001, 'Components-1001', components);
    const slot = obj(`Slots-4403{${(slotId - 1).toString(16)}}`, CLASS.timelineMobSlot);
    dataProp(slot, 0x4801, u32le(slotId));
    dataProp(slot, 0x4802, utf16z(track.name));
    dataProp(slot, 0x4b01, rate);
    dataProp(slot, 0x4b02, i64le(0));
    strongProp(slot, 0x4803, sequence);
    compSlots.push(slot);
    slotId += 1;
  }
  const compMob = obj('Mobs-1901{0}', CLASS.compositionMob);
  dataProp(compMob, 0x4402, utf16z(name));
  dataProp(compMob, 0x4401, newId());
  dataProp(compMob, 0x4405, timestamp(now));
  dataProp(compMob, 0x4404, timestamp(now));
  vectorProp(compMob, 0x4403, 'Slots-4403', compSlots);
  mobs.unshift({ key: compMob.props.find((prop) => prop.pid === 0x4401)!.data, node: compMob });

  const content = obj('Content-3b03', CLASS.contentStorage);
  setProp(content, 0x1901, 'Mobs-1901', 0x4401, 32, mobs);

  const identification = obj('Identifi-ionList-3b06{0}', CLASS.identification);
  dataProp(identification, 0x3c02, utf16z('Xuemint Studio'));
  dataProp(identification, 0x3c01, utf16z('Xuemint'));
  dataProp(identification, 0x3c04, utf16z('1.0.0'));
  dataProp(identification, 0x3c05, guidBytes('97e04c67-dbe6-4d11-bcd7-3a3a4253a2ef'));
  dataProp(identification, 0x3c06, timestamp(now));
  dataProp(identification, 0x3c08, utf16z(process.platform));
  dataProp(identification, 0x3c09, guidBytes('3f2504e0-4f89-41d3-9a0c-0305e82c3301'));

  const dictionary = templateToCfb(templateTree('Header-2/Dictionary-3b04'));
  dictionary.name = 'Dictionary-3b04';

  const header = obj('Header-2', CLASS.header);
  header.props.push({ pid: 0x3b04, format: SF_STRONG, data: utf16z('Dictionary-3b04') });
  strongProp(header, 0x3b03, content);
  dataProp(header, 0x3b09, guidBytes(OP_EDIT_PROTOCOL));
  dataProp(header, 0x3b07, u32le(1));
  dataProp(header, 0x3b05, Uint8Array.of(1, 2));
  vectorProp(header, 0x3b06, 'Identifi-ionList-3b06', [identification]);
  dataProp(header, 0x3b02, timestamp(now));
  dataProp(header, 0x3b01, Uint8Array.of(0x49, 0x49));

  const metaDictionary = templateToCfb(templateTree('MetaDictionary-1'));
  metaDictionary.name = 'MetaDictionary-1';

  const root = obj('Root Entry', CLASS.root);
  root.props.push({ pid: 0x0001, format: SF_STRONG, data: utf16z('MetaDictionary-1') });
  root.props.push({ pid: 0x0002, format: SF_STRONG, data: utf16z('Header-2') });

  const headerCfb = toCfb(header);
  headerCfb.children = [...(headerCfb.children ?? []), dictionary];

  const referenced = new Uint8Array(7 + 10 * 2);
  referenced[0] = 0x4c;
  const refView = new DataView(referenced.buffer);
  refView.setUint16(1, 3, true);
  refView.setUint32(3, 10, true);
  const pids = [0x0001, 0x0003, 0, 0x0001, 0x0004, 0, 0x0002, 0x3b04, 0x2605, 0];
  pids.forEach((pid, i) => refView.setUint16(7 + i * 2, pid, true));

  const rootCfb: CfbNodeInput = {
    name: 'Root Entry',
    kind: 'root',
    clsid: guidBytes(CLASS.root),
    children: [
      { name: 'properties', kind: 'stream', data: propertiesStream(root) },
      { name: 'referenced properties', kind: 'stream', data: referenced },
      metaDictionary,
      headerCfb,
    ],
  };
  return writeCfb(rootCfb, 4);
}
