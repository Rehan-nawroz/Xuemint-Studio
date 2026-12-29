import { durationOf, type Project } from '@xuemint/schema';

/* ------------------------------------------------------------------ OMF Interchange 2.0 export (BM4) */

const MAGIC = [0xa4, 0x43, 0x4d, 0xa5, 0x48, 0x64, 0x72, 0xd7];
const LABEL_SIZE = 24;
const TOC_OBJECT = 1;
const TOC_SEED = 2;
const TOC_MIN_SEED = 3;
const TOC_TYPE = 19;
const TYPE_7BIT_ASCII = 21;
const OBJ_REFERENCES = 22;
const GLOBAL_TYPE_NAME = 23;
const GLOBAL_PROP_NAME = 24;
const MIN_USER_ID = 100;
const OP_NEW_OBJECT = 1;
const OP_NEW_PROPERTY = 2;
const OP_NEW_TYPE = 3;
const OP_EXPLICIT_GEN = 4;
const OP_OFFSET4_LEN4 = 5;
const OP_CONTD_OFFSET4_LEN4 = 6;
const OP_OFFSET8_LEN4 = 7;
const OP_CONTD_OFFSET8_LEN4 = 8;
const OP_IMMEDIATE0 = 9;
const OP_IMMEDIATE4 = 13;
const OP_CONTD_IMMEDIATE4 = 14;
const OP_REFERENCE_LIST_ID = 15;
const OP_END_OF_BUFFER = 24;
const OP_PADDING = 0xff;
const TOC_BUFFER_KIB = 8;

type Seg = { imm: number[] } | { at: number; len: number };

function be32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

function be16(value: number): number[] {
  return [(value >> 8) & 255, value & 255];
}

function le32(value: number): number[] {
  return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255];
}

function le16(value: number): number[] {
  return [value & 255, (value >> 8) & 255];
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0) & 255);
}

function cstr(text: string): number[] {
  return [...ascii(text), 0];
}

function rational(n: number, d: number): number[] {
  const clamp = (v: number) => Math.max(-2147483648, Math.min(2147483647, Math.round(v)));
  return [...be32(clamp(n) >>> 0), ...be32(clamp(d) >>> 0)];
}

function amp(value: number): number[] {
  return rational(Math.min(2147483647, Math.round(Math.max(0, value) * 65536)), 65536);
}

class BentoWriter {
  data: number[] = [];
  names = new Map<string, number>();
  next = MIN_USER_ID;
  entries: Array<{ obj: number; prop: number; ty: number; segs: Seg[] }> = [];

  newObject(): number {
    const id = this.next;
    this.next += 1;
    return id;
  }

  private store(value: number[]): Seg {
    if (value.length <= 4) return { imm: value };
    const at = this.data.length;
    this.data.push(...value);
    return { at, len: value.length };
  }

  private named(kind: number, name: string): number {
    const key = `${kind}:${name}`;
    const existing = this.names.get(key);
    if (existing !== undefined) return existing;
    const id = this.newObject();
    const seg = this.store(cstr(name));
    this.entries.push({ obj: id, prop: kind, ty: TYPE_7BIT_ASCII, segs: [seg] });
    this.names.set(key, id);
    return id;
  }

  property(name: string): number {
    return this.named(GLOBAL_PROP_NAME, name);
  }

  typeId(name: string): number {
    return this.named(GLOBAL_TYPE_NAME, name);
  }

  set(obj: number, property: string, ty: string, value: number[]): void {
    const p = this.property(property);
    const t = this.typeId(ty);
    const seg = this.store(value);
    this.entries.push({ obj, prop: p, ty: t, segs: [seg] });
  }

  setReferences(obj: number, targets: number[]): void {
    const value: number[] = [];
    for (const target of targets) value.push(...be32(target), ...be32(target));
    const seg = this.store(value);
    this.entries.push({ obj, prop: OBJ_REFERENCES, ty: TYPE_7BIT_ASCII, segs: [seg] });
  }

  finish(): Uint8Array {
    const seed = this.next;
    this.entries.push({ obj: TOC_OBJECT, prop: TOC_SEED, ty: TOC_TYPE, segs: [{ imm: be32(seed) }] });
    this.entries.push({ obj: TOC_OBJECT, prop: TOC_MIN_SEED, ty: TOC_TYPE, segs: [{ imm: be32(MIN_USER_ID) }] });
    this.entries.sort((a, b) => a.obj - b.obj || a.prop - b.prop || a.ty - b.ty);
    const toc: number[] = [];
    let curObj = -1;
    let curProp = -1;
    for (const entry of this.entries) {
      if (entry.obj !== curObj) {
        toc.push(OP_NEW_OBJECT, ...be32(entry.obj));
        curObj = entry.obj;
        curProp = -1;
      }
      if (entry.prop !== curProp) {
        toc.push(OP_NEW_PROPERTY, ...be32(entry.prop));
        curProp = entry.prop;
      }
      toc.push(OP_NEW_TYPE, ...be32(entry.ty));
      entry.segs.forEach((seg, index) => {
        if ('imm' in seg) {
          toc.push(index > 0 ? OP_CONTD_IMMEDIATE4 : OP_IMMEDIATE0 + seg.imm.length);
          const word = [0, 0, 0, 0];
          for (let i = 0; i < seg.imm.length; i += 1) word[i] = seg.imm[i]!;
          toc.push(...word);
        } else if (seg.at <= 0xffffffff) {
          toc.push(index > 0 ? OP_CONTD_OFFSET4_LEN4 : OP_OFFSET4_LEN4, ...be32(seg.at), ...be32(seg.len));
        } else {
          const high = Math.floor(seg.at / 0x100000000);
          const low = seg.at >>> 0;
          toc.push(index > 0 ? OP_CONTD_OFFSET8_LEN4 : OP_OFFSET8_LEN4, ...be32(high), ...be32(low), ...be32(seg.len));
        }
      });
    }
    const out = [...this.data];
    const tocAt = out.length;
    out.push(...toc);
    out.push(
      ...MAGIC,
      ...be16(0),
      ...be16(TOC_BUFFER_KIB),
      ...be16(1),
      ...be16(0),
      ...be32(tocAt),
      ...be32(toc.length),
    );
    return Uint8Array.from(out);
  }
}

export type BentoValue = { prop: number; ty: number; value: Uint8Array };

export type BentoContainer = {
  objects: Map<number, BentoValue[]>;
  names: Map<number, string>;
  byName: Map<string, number>;
};

/** Whether the bytes end with a Bento container label (OMF 2.0 files do). */
export function isBento(bytes: Uint8Array): boolean {
  if (bytes.length < LABEL_SIZE) return false;
  const at = bytes.length - LABEL_SIZE;
  for (let i = 0; i < 8; i += 1) if (bytes[at + i] !== MAGIC[i]) return false;
  return true;
}

/** Parse a Bento container (the storage layer of OMF 2.0 files) into its objects and values. */
export function parseBento(bytes: Uint8Array): BentoContainer {
  if (!isBento(bytes)) throw new Error('OMF: no Bento label at the end of the file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const label = bytes.length - LABEL_SIZE;
  const tocAt = view.getUint32(label + 16);
  const tocLen = view.getUint32(label + 20);
  if (tocAt + tocLen > bytes.length) throw new Error('OMF: the TOC lies outside the file');
  const objects = new Map<number, BentoValue[]>();
  const segs = new Map<number, Array<{ prop: number; ty: number; parts: Array<{ imm?: Uint8Array; at?: number; len?: number }> }>>();
  let obj = 0;
  let prop = 0;
  let i = tocAt;
  const end = tocAt + tocLen;
  const pushSeg = (part: { imm?: Uint8Array; at?: number; len?: number }) => {
    const list = segs.get(obj);
    const last = list?.at(-1);
    if (last === undefined) throw new Error('OMF: a value without a type in the TOC');
    last.parts.push(part);
  };
  while (i < end) {
    const op = bytes[i++]!;
    if (op === OP_NEW_OBJECT) {
      obj = view.getUint32(i);
      i += 4;
    } else if (op === OP_NEW_PROPERTY) {
      prop = view.getUint32(i);
      i += 4;
    } else if (op === OP_NEW_TYPE) {
      const ty = view.getUint32(i);
      i += 4;
      const list = segs.get(obj) ?? [];
      list.push({ prop, ty, parts: [] });
      segs.set(obj, list);
    } else if (op === OP_EXPLICIT_GEN || op === OP_REFERENCE_LIST_ID) {
      i += 4;
    } else if (op === OP_OFFSET4_LEN4 || op === OP_CONTD_OFFSET4_LEN4) {
      const at = view.getUint32(i);
      const len = view.getUint32(i + 4);
      i += 8;
      pushSeg({ at, len });
    } else if (op === OP_OFFSET8_LEN4 || op === OP_CONTD_OFFSET8_LEN4) {
      const high = view.getUint32(i);
      const low = view.getUint32(i + 4);
      const len = view.getUint32(i + 8);
      i += 12;
      pushSeg({ at: high * 0x100000000 + low, len });
    } else if (op >= OP_IMMEDIATE0 && op <= OP_IMMEDIATE4) {
      const n = op - OP_IMMEDIATE0;
      pushSeg({ imm: bytes.subarray(i, i + n) });
      i += 4;
    } else if (op === OP_CONTD_IMMEDIATE4) {
      pushSeg({ imm: bytes.subarray(i, i + 4) });
      i += 4;
    } else if (op === OP_END_OF_BUFFER) {
      const buf = 8 * 1024;
      i = Math.floor((i - 1) / buf) * buf + buf;
    } else if (op === OP_PADDING || op === 0) {
      // padding
    } else {
      throw new Error(`OMF: unknown TOC operation ${op}`);
    }
  }
  for (const [id, list] of segs) {
    const values: BentoValue[] = [];
    for (const entry of list) {
      const chunks: Uint8Array[] = [];
      for (const part of entry.parts) {
        if (part.imm !== undefined) chunks.push(part.imm);
        else if (part.at !== undefined && part.len !== undefined) {
          if (part.at + part.len > bytes.length) throw new Error('OMF: a value lies outside the file');
          chunks.push(bytes.subarray(part.at, part.at + part.len));
        }
      }
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const value = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        value.set(chunk, offset);
        offset += chunk.length;
      }
      values.push({ prop: entry.prop, ty: entry.ty, value });
    }
    objects.set(id, values);
  }
  const names = new Map<number, string>();
  const byName = new Map<string, number>();
  for (const [id, values] of objects) {
    const named = values.find((v) => v.prop === GLOBAL_PROP_NAME || v.prop === GLOBAL_TYPE_NAME);
    if (named === undefined) continue;
    let endAt = named.value.length;
    while (endAt > 0 && named.value[endAt - 1] === 0) endAt -= 1;
    const name = Buffer.from(named.value.subarray(0, endAt)).toString('utf8');
    names.set(id, name);
    byName.set(name, id);
  }
  return { objects, names, byName };
}

/** The first value of property `name` on object `obj`, or null. */
export function bentoGet(container: BentoContainer, obj: number, name: string): Uint8Array | null {
  const pid = container.byName.get(name);
  if (pid === undefined) return null;
  const values = container.objects.get(obj);
  const found = values?.find((v) => v.prop === pid);
  return found === undefined ? null : found.value;
}

/** The object id of the first value of property `name` on object `obj` (an `omfi:ObjRef`). */
export function bentoRef(container: BentoContainer, obj: number, name: string): number | null {
  const value = bentoGet(container, obj, name);
  if (value === null || value.length < 4) return null;
  return new DataView(value.buffer, value.byteOffset, 4).getUint32(0);
}

/* ------------------------------------------------------------------ OMF 2.0 writer */

export type OmfOptions = {
  /** Composition name; defaults to the project name. */
  name?: string;
  /** Audio sample rate used for sound edit rates and lengths; defaults to 48000. */
  sampleRate?: number;
  /** Bits per sample written in the WAV descriptor summary; defaults to 16. */
  bits?: number;
  /** Channels per file written in the WAV descriptor summary; defaults to 2. */
  channels?: number;
};

type Uid = number[];

function uid(prefix: number, major: number, minor: number): Uid {
  return [...be32(prefix), ...be32(major), ...be32(minor)];
}

function fnv(bytes: number[], seed: bigint): bigint {
  let hash = seed;
  for (const byte of bytes) {
    hash = ((hash ^ BigInt(byte)) * 0x00000100000001b3n) & 0xffffffffffffffffn;
  }
  return hash;
}

function wavHeader(dataLen: number, channels: number, sampleRate: number, bits: number): number[] {
  const block = Math.max(1, channels) * Math.ceil(bits / 8);
  const riffSize = Math.min(0xffffffff, 36 + dataLen + (dataLen & 1));
  return [
    ...ascii('RIFF'),
    ...le32(riffSize),
    ...ascii('WAVEfmt '),
    ...le32(16),
    ...le16(1),
    ...le16(Math.max(1, channels)),
    ...le32(sampleRate),
    ...le32(Math.min(0xffffffff, sampleRate * block)),
    ...le16(block),
    ...le16(bits),
    ...ascii('data'),
    ...le32(Math.min(0xffffffff, dataLen)),
  ];
}

class OmfWriter {
  b = new BentoWriter();
  refs = new Map<number, number[]>();
  ddefs = new Map<string, number>();
  edefs = new Map<string, number>();
  defs: number[] = [];

  obj(className: string): number {
    const id = this.b.newObject();
    this.b.set(id, 'OMFI:OOBJ:ObjClass', 'omfi:ClassID', ascii(className));
    return id;
  }

  str(o: number, property: string, value: string): void {
    this.b.set(o, property, 'omfi:String', cstr(value));
  }

  i32(o: number, property: string, ty: string, value: number): void {
    const clamped = Math.max(-2147483648, Math.min(2147483647, Math.round(value)));
    this.b.set(o, property, ty, be32(clamped >>> 0));
  }

  ref(o: number, property: string, target: number): void {
    this.b.set(o, property, 'omfi:ObjRef', be32(target));
    const list = this.refs.get(o) ?? [];
    list.push(target);
    this.refs.set(o, list);
  }

  refsOf(o: number, property: string, targets: number[]): void {
    const value = [...be16(targets.length), ...targets.flatMap((t) => be32(t))];
    this.b.set(o, property, 'omfi:ObjRefArray', value);
    const list = this.refs.get(o) ?? [];
    list.push(...targets);
    this.refs.set(o, list);
  }

  ddef(kind: string): number {
    const existing = this.ddefs.get(kind);
    if (existing !== undefined) return existing;
    const d = this.obj('DDEF');
    this.b.set(d, 'OMFI:DDEF:DataKindID', 'omfi:UniqueName', cstr(kind));
    this.ddefs.set(kind, d);
    this.defs.push(d);
    return d;
  }

  edef(id: string, name: string): number {
    const existing = this.edefs.get(id);
    if (existing !== undefined) return existing;
    const d = this.obj('EDEF');
    this.b.set(d, 'OMFI:EDEF:EffectID', 'omfi:UniqueName', cstr(id));
    this.str(d, 'OMFI:EDEF:EffectName', name);
    this.b.set(d, 'OMFI:EDEF:Bypass', 'omfi:ArgIDType', be32(0xffffffff));
    this.edefs.set(id, d);
    this.defs.push(d);
    return d;
  }

  cpnt(o: number, kind: string, len: number): void {
    const d = this.ddef(kind);
    this.ref(o, 'OMFI:CPNT:DataKind', d);
    this.i32(o, 'OMFI:CPNT:Length', 'omfi:Length32', len);
  }

  mob(className: string, id: Uid, name: string, slots: number[]): number {
    const m = this.obj(className);
    this.b.set(m, 'OMFI:MOBJ:MobID', 'omfi:UID', id);
    this.str(m, 'OMFI:MOBJ:Name', name);
    this.refsOf(m, 'OMFI:MOBJ:Slots', slots);
    this.b.set(m, 'OMFI:MOBJ:LastModified', 'omfi:TimeStamp', [0, 0, 0, 0, 1]);
    this.b.set(m, 'OMFI:MOBJ:CreationTime', 'omfi:TimeStamp', [0, 0, 0, 0, 1]);
    return m;
  }

  slot(rate: [number, number], segment: number, trackId: number, name: string, physical: number): number {
    const t = this.obj('TRKD');
    this.i32(t, 'OMFI:TRKD:Origin', 'omfi:Position32', 0);
    this.b.set(t, 'OMFI:TRKD:TrackID', 'omfi:UInt32', be32(trackId));
    this.str(t, 'OMFI:TRKD:TrackName', name);
    if (physical > 0) this.b.set(t, 'OMFI:TRKD:PhysicalTrack', 'omfi:UInt32', be32(physical));
    const s = this.obj('MSLT');
    this.b.set(s, 'OMFI:MSLT:EditRate', 'omfi:Rational', rational(rate[0], rate[1]));
    this.ref(s, 'OMFI:MSLT:Segment', segment);
    this.ref(s, 'OMFI:MSLT:TrackDesc', t);
    return s;
  }

  sclp(kind: string, len: number, source: Uid, track: number, start: number): number {
    const c = this.obj('SCLP');
    this.cpnt(c, kind, len);
    this.b.set(c, 'OMFI:SCLP:SourceID', 'omfi:UID', source);
    this.b.set(c, 'OMFI:SCLP:SourceTrackID', 'omfi:UInt32', be32(track));
    this.i32(c, 'OMFI:SCLP:StartTime', 'omfi:Position32', start);
    return c;
  }

  tccp(len: number, start: number, fps: number, drop: boolean): number {
    const t = this.obj('TCCP');
    this.cpnt(t, 'omfi:data:Timecode', len);
    this.i32(t, 'OMFI:TCCP:Start', 'omfi:Position32', start);
    this.b.set(t, 'OMFI:TCCP:FPS', 'omfi:UInt16', be16(Math.max(1, Math.min(65535, Math.round(fps)))));
    this.b.set(t, 'OMFI:TCCP:Drop', 'omfi:Boolean', [drop ? 1 : 0]);
    return t;
  }

  gainValue(len: number, volume: number): number {
    const v = this.obj('CVAL');
    this.cpnt(v, 'omfi:data:Rational', len);
    this.b.set(v, 'OMFI:CVAL:Value', 'omfi:DataValue', amp(volume));
    return v;
  }

  descriptor(name: string, path: string | null, len: number, sampleRate: number, bits: number, channels: number): number {
    const d = this.obj('WAVD');
    this.b.set(d, 'OMFI:MDFL:IsOMFI', 'omfi:Boolean', [0]);
    this.b.set(d, 'OMFI:MDFL:SampleRate', 'omfi:Rational', rational(sampleRate, 1));
    this.i32(d, 'OMFI:MDFL:Length', 'omfi:Length32', len);
    const frames = Math.max(0, len);
    const bytesPerFrame = Math.max(1, channels) * Math.ceil(bits / 8);
    this.b.set(d, 'OMFI:WAVD:Summary', 'omfi:DataValue', wavHeader(Math.min(0xffffffff, frames * bytesPerFrame), channels, sampleRate, bits));
    if (path !== null && path !== '') {
      const locs: number[] = [];
      const dos = path.length > 2 && path[1] === ':';
      const l = this.obj(dos ? 'DOSL' : 'UNXL');
      this.str(l, dos ? 'OMFI:DOSL:PathName' : 'OMFI:UNXL:PathName', path);
      locs.push(l);
      if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) {
        const n = this.obj('NETL');
        this.str(n, 'OMFI:NETL:URLString', `file://${path.startsWith('/') ? '' : '/'}${path.replace(/\\/g, '/')}`);
        locs.push(n);
      }
      this.refsOf(d, 'OMFI:MDES:Locator', locs);
    }
    return d;
  }
}

/**
 * Export the project's audio tracks as an OMF Interchange 2.0 file in a Bento container: a
 * composition mob with a timecode slot and one sound slot per audio track (sequences of fillers
 * and source clips with a Mono Audio Gain effect for clip volume), a master mob and a file source
 * mob with a WAV descriptor and locator per audio asset, and the header with its indexes.
 */
export function exportOmf(project: Project, options: OmfOptions = {}): Uint8Array {
  const sampleRate = Math.max(1, Math.round(options.sampleRate ?? 48000));
  const bits = Math.max(8, Math.round(options.bits ?? 16));
  const channels = Math.max(1, Math.round(options.channels ?? 2));
  const w = new OmfWriter();
  const name = options.name ?? project.name;
  const duration = durationOf(project);
  const toSamples = (seconds: number): number => Math.round(seconds * sampleRate);

  let seed = fnv(ascii(name), 0xcbf29ce484222325n);
  for (const asset of project.assets) seed = fnv(ascii(asset.path), seed);
  const major = Number((seed >> 32n) & 0xffffffffn) ^ Number(seed & 0xffffffffn);
  let minor = 0;
  const newUid = (): Uid => {
    minor += 1;
    return uid(0x464c4d43, major >>> 0, minor);
  };

  const mobs: number[] = [];
  const masterRef = new Map<string, { uid: Uid; track: number }>();
  for (const asset of project.assets) {
    if (asset.kind !== 'audio') continue;
    const master = newUid();
    const file = newUid();
    const len = toSamples(asset.duration ?? 0);
    const toTape = w.sclp('omfi:data:Sound', len, uid(0, 0, 0), 0, 0);
    const fileSlot = w.slot([sampleRate, 1], toTape, 1, 'A1', 1);
    const desc = w.descriptor(asset.path, asset.path, len, sampleRate, bits, channels);
    const fileMob = w.mob('SMOB', file, asset.path, [fileSlot]);
    w.ref(fileMob, 'OMFI:SMOB:MediaDescription', desc);
    mobs.push(fileMob);
    const masterClip = w.sclp('omfi:data:Sound', len, file, 1, 0);
    const masterSlot = w.slot([sampleRate, 1], masterClip, 1, 'A1', 1);
    mobs.push(w.mob('MMOB', master, asset.path, [masterSlot]));
    masterRef.set(asset.id, { uid: master, track: 1 });
  }

  const slots: number[] = [];
  const totalSamples = toSamples(duration);
  const tcc = w.tccp(totalSamples, 0, project.fps, false);
  slots.push(w.slot([sampleRate, 1], tcc, 1, 'TC1', 0));
  const audioTracks = project.tracks.filter((track) => track.kind === 'audio');
  let trackId = 2;
  for (const track of audioTracks) {
    const comps: number[] = [];
    let cursor = 0;
    const clips = [...track.clips].sort((a, b) => a.start - b.start);
    for (const clip of clips) {
      const startSample = toSamples(clip.start);
      if (startSample > cursor) {
        const gap = startSample - cursor;
        const filler = w.obj('FILL');
        w.cpnt(filler, 'omfi:data:Sound', gap);
        comps.push(filler);
        cursor = startSample;
      }
      const clipLen = Math.max(1, toSamples(clip.duration));
      const ref = clip.assetId === null ? undefined : masterRef.get(clip.assetId);
      const sourceUid = ref?.uid ?? uid(0, 0, 0);
      const sourceTrack = ref?.track ?? 0;
      const sc = w.sclp('omfi:data:Sound', clipLen, sourceUid, sourceTrack, toSamples(clip.in));
      const gain = clip.volume;
      let segment = sc;
      if (Math.abs(gain - 1) > 1e-6) {
        const value = w.gainValue(clipLen, gain);
        const input = w.obj('ESLT');
        w.b.set(input, 'OMFI:ESLT:ArgID', 'omfi:ArgIDType', be32(0xffffffff));
        w.ref(input, 'OMFI:ESLT:ArgValue', sc);
        const level = w.obj('ESLT');
        w.b.set(level, 'OMFI:ESLT:ArgID', 'omfi:ArgIDType', be32(1));
        w.ref(level, 'OMFI:ESLT:ArgValue', value);
        const kind = w.edef('omfi:effect:MonoAudioGain', 'Mono Audio Gain');
        const effect = w.obj('EFFE');
        w.cpnt(effect, 'omfi:data:Sound', clipLen);
        w.ref(effect, 'OMFI:EFFE:EffectKind', kind);
        w.refsOf(effect, 'OMFI:EFFE:EffectSlots', [input, level]);
        segment = effect;
      }
      comps.push(segment);
      cursor += clipLen;
    }
    const len = Math.max(cursor, 0);
    const seq = w.obj('SEQU');
    w.cpnt(seq, 'omfi:data:Sound', len);
    w.refsOf(seq, 'OMFI:SEQU:Components', comps);
    slots.push(w.slot([sampleRate, 1], seq, trackId, track.name, trackId - 1));
    trackId += 1;
  }
  const cmob = w.mob('CMOB', newUid(), name, slots);
  mobs.unshift(cmob);

  const ident = w.obj('IDNT');
  w.str(ident, 'OMFI:IDNT:CompanyName', 'Xuemint');
  w.str(ident, 'OMFI:IDNT:ProductName', 'Xuemint Studio');
  w.str(ident, 'OMFI:IDNT:ProductVersionString', '1.0.0');
  w.str(ident, 'OMFI:IDNT:Platform', process.platform);
  w.b.set(ident, 'OMFI:IDNT:Date', 'omfi:TimeStamp', [0, 0, 0, 0, 1]);
  const head = w.obj('HEAD');
  w.b.set(head, 'OMFI:HEAD:ByteOrder', 'omfi:Int16', [0x4d, 0x4d]);
  w.b.set(head, 'OMFI:HEAD:LastModified', 'omfi:TimeStamp', [0, 0, 0, 0, 1]);
  w.b.set(head, 'OMFI:HEAD:Version', 'omfi:VersionType', [2, 0]);
  w.refsOf(head, 'OMFI:HEAD:Mobs', mobs);
  w.refsOf(head, 'OMFI:HEAD:MediaData', []);
  w.refsOf(head, 'OMFI:HEAD:PrimaryMobs', [cmob]);
  w.refsOf(head, 'OMFI:HEAD:DefinitionObjects', [...w.defs]);
  w.refsOf(head, 'OMFI:HEAD:IdentificationList', [ident]);
  const keys = [...w.refs.keys()].sort((a, b) => a - b);
  for (const key of keys) {
    const targets = [...new Set(w.refs.get(key) ?? [])].sort((a, b) => a - b);
    w.b.setReferences(key, targets);
  }
  return w.b.finish();
}
