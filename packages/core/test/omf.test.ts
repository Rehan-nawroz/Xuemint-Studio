import { describe, expect, it } from 'vitest';
import { parseProject } from '@xuemint/schema';
import { bentoGet, bentoRef, exportOmf, isBento, parseBento, type BentoContainer } from '../src/omf.js';

function project(): ReturnType<typeof parseProject> {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_omf1',
    name: 'Audio Post',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_audio', kind: 'audio', path: 'assets/voice.wav', duration: 4, width: null, height: null, hasAudio: true }],
    compositions: [],
    tracks: [
      {
        id: 'trk_a1',
        kind: 'audio',
        name: 'Dialogue',
        clips: [
          { id: 'clp_1', assetId: 'ast_audio', start: 0, duration: 2, in: 0.5, speed: 1, volume: 1, text: null },
          { id: 'clp_2', assetId: 'ast_audio', start: 3, duration: 1, in: 0, speed: 1, volume: 0.5, text: null },
        ],
      },
    ],
  });
}

function objectsOfClass(container: BentoContainer, className: string): number[] {
  const prop = container.byName.get('OMFI:OOBJ:ObjClass');
  if (prop === undefined) return [];
  const out: number[] = [];
  for (const [id, values] of container.objects) {
    const value = values.find((v) => v.prop === prop);
    if (value === undefined) continue;
    const text = String.fromCharCode(...value.value);
    if (text === className) out.push(id);
  }
  return out;
}

function u32(value: Uint8Array, at = 0): number {
  return new DataView(value.buffer, value.byteOffset, value.byteLength).getUint32(at);
}

describe('BM4 interop: OMF Interchange 2.0 export', () => {
  it('writes a Bento container with a header, composition, master and file mobs', () => {
    const bytes = exportOmf(project());
    expect(isBento(bytes)).toBe(true);
    const container = parseBento(bytes);
    expect(objectsOfClass(container, 'HEAD')).toHaveLength(1);
    expect(objectsOfClass(container, 'CMOB')).toHaveLength(1);
    expect(objectsOfClass(container, 'MMOB')).toHaveLength(1);
    expect(objectsOfClass(container, 'SMOB')).toHaveLength(1);
    expect(objectsOfClass(container, 'WAVD')).toHaveLength(1);
    expect(objectsOfClass(container, 'IDNT')).toHaveLength(1);
    expect(objectsOfClass(container, 'DDEF').length).toBeGreaterThanOrEqual(2);
    expect(objectsOfClass(container, 'EDEF')).toHaveLength(1);
    const head = objectsOfClass(container, 'HEAD')[0]!;
    expect(String.fromCharCode(...(bentoGet(container, head, 'OMFI:HEAD:ByteOrder') ?? []))).toBe('MM');
    expect([...(bentoGet(container, head, 'OMFI:HEAD:Version') ?? [])]).toEqual([2, 0]);
    const cmob = objectsOfClass(container, 'CMOB')[0]!;
    const primary = bentoGet(container, head, 'OMFI:HEAD:PrimaryMobs') ?? new Uint8Array(0);
    const primaryView = new DataView(primary.buffer, primary.byteOffset, primary.byteLength);
    expect(primaryView.getUint16(0)).toBe(1);
    expect(primaryView.getUint32(2)).toBe(cmob);
    const mobs = bentoGet(container, head, 'OMFI:HEAD:Mobs') ?? new Uint8Array(0);
    expect(new DataView(mobs.buffer, mobs.byteOffset, 2).getUint16(0)).toBe(3);
    const name = bentoGet(container, cmob, 'OMFI:MOBJ:Name') ?? new Uint8Array(0);
    expect(Buffer.from(name.subarray(0, name.length - 1)).toString('utf8')).toBe('Audio Post');
    const slots = bentoGet(container, cmob, 'OMFI:MOBJ:Slots') ?? new Uint8Array(0);
    expect(new DataView(slots.buffer, slots.byteOffset, 2).getUint16(0)).toBe(2);
  });

  it('writes the timecode slot, sound slot sequence, gain effect and source clips', () => {
    const container = parseBento(exportOmf(project()));
    const cmob = objectsOfClass(container, 'CMOB')[0]!;
    const slots = bentoGet(container, cmob, 'OMFI:MOBJ:Slots') ?? new Uint8Array(0);
    const view = new DataView(slots.buffer, slots.byteOffset, slots.byteLength);
    const slotIds = [view.getUint32(2), view.getUint32(6)];
    expect(objectsOfClass(container, 'TCCP')).toHaveLength(1);
    expect(objectsOfClass(container, 'SEQU')).toHaveLength(1);
    expect(objectsOfClass(container, 'FILL')).toHaveLength(1);
    expect(objectsOfClass(container, 'SCLP')).toHaveLength(4);
    expect(objectsOfClass(container, 'EFFE')).toHaveLength(1);
    expect(objectsOfClass(container, 'CVAL')).toHaveLength(1);
    expect(objectsOfClass(container, 'ESLT')).toHaveLength(2);
    const sequence = objectsOfClass(container, 'SEQU').find((id) => bentoGet(container, id, 'OMFI:SEQU:Components') !== null)!;
    const comps = bentoGet(container, sequence, 'OMFI:SEQU:Components') ?? new Uint8Array(0);
    const compView = new DataView(comps.buffer, comps.byteOffset, comps.byteLength);
    expect(compView.getUint16(0)).toBe(3);
    const master = objectsOfClass(container, 'MMOB')[0]!;
    const masterId = bentoGet(container, master, 'OMFI:MOBJ:MobID') ?? new Uint8Array(0);
    const clips = objectsOfClass(container, 'SCLP');
    const referencing = clips.filter((id) => [...(bentoGet(container, id, 'OMFI:SCLP:SourceID') ?? [])].join(',') === [...masterId].join(','));
    expect(referencing).toHaveLength(2);
    const wavd = objectsOfClass(container, 'WAVD')[0]!;
    const summary = bentoGet(container, wavd, 'OMFI:WAVD:Summary') ?? new Uint8Array(0);
    expect(String.fromCharCode(...summary.subarray(0, 4))).toBe('RIFF');
    const locator = bentoRef(container, wavd, 'OMFI:MDES:Locator');
    expect(locator).not.toBeNull();
    expect(slotIds.every((id) => container.objects.has(id))).toBe(true);
    expect(objectsOfClass(container, 'TRKD')).toHaveLength(4);
    expect(objectsOfClass(container, 'MSLT')).toHaveLength(4);
  });

  it('rejects data that is not a Bento container', () => {
    expect(isBento(Uint8Array.from([1, 2, 3]))).toBe(false);
    expect(() => parseBento(Uint8Array.from(new Array(40).fill(0)))).toThrow(/Bento/);
  });
});
