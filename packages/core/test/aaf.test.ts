import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { exportAaf } from '../src/aaf.js';
import { cfbChild, cfbFind, isCfb, readCfb, type CfbEntry } from '../src/cfb.js';

function project(): ReturnType<typeof parseProject> {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_aaf1',
    name: 'AAF Export',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_video', kind: 'video', path: 'assets/clip.mp4', duration: 6, width: 1920, height: 1080, hasAudio: true },
      { id: 'ast_audio', kind: 'audio', path: 'assets/music.wav', duration: 8, width: null, height: null, hasAudio: true },
    ],
    compositions: [],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        name: 'Video 1',
        clips: [
          { id: 'clp_1', assetId: 'ast_video', start: 0, duration: 2, in: 1, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_video', start: 3, duration: 1, in: 0, speed: 1, volume: 1, text: null },
        ],
      },
      {
        id: 'trk_a1',
        kind: 'audio',
        name: 'Audio 1',
        clips: [{ id: 'clp_3', assetId: 'ast_audio', start: 0, duration: 4, in: 0, speed: 1, volume: 1, text: null }],
      },
    ],
  });
}

function props(entry: CfbEntry): Map<number, { format: number; data: Uint8Array }> {
  const stream = cfbChild(entry, 'properties');
  if (stream === undefined) throw new Error(`no properties stream on ${entry.name}`);
  const view = new DataView(stream.data.buffer, stream.data.byteOffset, stream.data.byteLength);
  const count = view.getUint16(2, true);
  const out = new Map<number, { format: number; data: Uint8Array }>();
  let at = 4 + count * 6;
  for (let i = 0; i < count; i += 1) {
    const pid = view.getUint16(4 + i * 6, true);
    const format = view.getUint16(4 + i * 6 + 2, true);
    const size = view.getUint16(4 + i * 6 + 4, true);
    out.set(pid, { format, data: stream.data.subarray(at, at + size) });
    at += size;
  }
  return out;
}

function text(data: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < data.length; i += 2) {
    const unit = data[i]! | (data[i + 1]! << 8);
    if (unit === 0) break;
    out += String.fromCharCode(unit);
  }
  return out;
}

describe('BM4 interop: AAF Edit Protocol export', () => {
  it('writes a compound file with the AAF dictionary, header, content and mobs', () => {
    const bytes = exportAaf(project(), { now: new Date('2026-01-02T03:04:05Z') });
    expect(isCfb(bytes)).toBe(true);
    const root = readCfb(bytes);
    expect(root.children.map((child) => child.name).sort()).toEqual(['Header-2', 'MetaDictionary-1', 'properties', 'referenced properties']);
    const header = cfbFind(root, 'Header-2')!;
    const headerProps = props(header);
    expect([...headerProps.get(0x3b01)!.data]).toEqual([0x49, 0x49]);
    expect([...headerProps.get(0x3b05)!.data]).toEqual([1, 2]);
    expect(new DataView(headerProps.get(0x3b07)!.data.buffer, headerProps.get(0x3b07)!.data.byteOffset, 4).getUint32(0, true)).toBe(1);
    expect(text(headerProps.get(0x3b04)!.data)).toBe('Dictionary-3b04');
    expect(text(headerProps.get(0x3b03)!.data)).toBe('Content-3b03');
    expect(headerProps.get(0x3b04)!.format).toBe(34);
    expect(headerProps.get(0x3b06)!.format).toBe(50);
    expect(cfbFind(root, 'Header-2/Dictionary-3b04')).toBeDefined();
    expect(cfbFind(root, 'Header-2/Dictionary-3b04/DataDefinitions-2605 index')).toBeDefined();
    expect(cfbFind(root, 'Header-2/Identifi-ionList-3b06{0}')).toBeDefined();
    const ident = props(cfbFind(root, 'Header-2/Identifi-ionList-3b06{0}')!);
    expect(text(ident.get(0x3c02)!.data)).toBe('Xuemint Studio');
    expect(text(ident.get(0x3c01)!.data)).toBe('Xuemint');
    const content = cfbFind(root, 'Header-2/Content-3b03')!;
    const contentProps = props(content);
    expect(text(contentProps.get(0x1901)!.data)).toBe('Mobs-1901');
    const mobsIndex = cfbChild(content, 'Mobs-1901 index')!;
    const indexView = new DataView(mobsIndex.data.buffer, mobsIndex.data.byteOffset, mobsIndex.data.byteLength);
    expect(indexView.getUint32(0, true)).toBe(5);
    expect(indexView.getUint16(12, true)).toBe(0x4401);
    expect(mobsIndex.data[14]).toBe(32);
    const comp = cfbChild(content, 'Mobs-1901{0}')!;
    const compProps = props(comp);
    expect(text(compProps.get(0x4402)!.data)).toBe('AAF Export');
    expect(compProps.get(0x4401)!.data.length).toBe(32);
    expect(text(compProps.get(0x4403)!.data)).toBe('Slots-4403');
    const slotsIndex = cfbChild(comp, 'Slots-4403 index')!;
    expect(new DataView(slotsIndex.data.buffer, slotsIndex.data.byteOffset, 4).getUint32(0, true)).toBe(2);
    const slot = cfbChild(comp, 'Slots-4403{0}')!;
    const slotProps = props(slot);
    expect(new DataView(slotProps.get(0x4801)!.data.buffer, slotProps.get(0x4801)!.data.byteOffset, 4).getUint32(0, true)).toBe(1);
    expect(text(slotProps.get(0x4802)!.data)).toBe('Video 1');
    expect(text(slotProps.get(0x4803)!.data)).toBe('Segment-4803');
    const sequence = cfbChild(slot, 'Segment-4803')!;
    const sequenceProps = props(sequence);
    expect(sequenceProps.get(0x0201)!.format).toBe(2);
    expect(sequenceProps.get(0x0201)!.data[4]).toBe(16);
    expect(text(sequenceProps.get(0x1001)!.data)).toBe('Components-1001');
    const compsIndex = cfbChild(sequence, 'Components-1001 index')!;
    expect(new DataView(compsIndex.data.buffer, compsIndex.data.byteOffset, 4).getUint32(0, true)).toBe(3);
    const clip = cfbChild(sequence, 'Components-1001{2}')!;
    const clipProps = props(clip);
    expect(clipProps.get(0x1101)!.data.length).toBe(32);
    expect(new DataView(clipProps.get(0x1102)!.data.buffer, clipProps.get(0x1102)!.data.byteOffset, 4).getUint32(0, true)).toBe(1);
    const fileMob = cfbChild(content, 'Mobs-1901{1}')!;
    const descriptor = cfbChild(fileMob, 'EssenceDescription-4701')!;
    const descriptorProps = props(descriptor);
    expect(new DataView(descriptorProps.get(0x3203)!.data.buffer, descriptorProps.get(0x3203)!.data.byteOffset, 4).getUint32(0, true)).toBe(1920);
    const locator = cfbChild(descriptor, 'Locator-2f01{0}')!;
    expect(text(props(locator).get(0x4001)!.data)).toBe('file:///assets/clip.mp4');
  });

  it('rejects data that is not a compound file', () => {
    expect(isCfb(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))).toBe(false);
    expect(() => readCfb(Uint8Array.from(new Array(64).fill(0)))).toThrow(/compound file/);
  });
});
