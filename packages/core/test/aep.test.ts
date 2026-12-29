import { describe, expect, it } from 'vitest';
import { importAep, parseAep, parseRifx } from '../src/aep.js';

function bytesOf(text: string): Uint8Array {
  return Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u32(value: number): Uint8Array {
  return Uint8Array.from([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 === 1 ? Uint8Array.of(0) : new Uint8Array(0);
  return concat(bytesOf(type), u32(data.length), data, pad);
}

function list(listType: string, children: Uint8Array[]): Uint8Array {
  const body = concat(bytesOf(listType), ...children);
  return concat(bytesOf('LIST'), u32(body.length), body);
}

function sized(size: number, fill: (data: Uint8Array, view: DataView) => void): Uint8Array {
  const data = new Uint8Array(size);
  fill(data, new DataView(data.buffer));
  return data;
}

function tdb4(dimensions: number, animated = false): Uint8Array {
  return sized(120, (data, view) => {
    view.setUint16(2, dimensions);
    data[68] = animated ? 1 : 0;
    data[119] = 0;
  });
}

function cdat(values: number[]): Uint8Array {
  const data = new Uint8Array(values.length * 8);
  const view = new DataView(data.buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value));
  return data;
}

function tdmn(name: string): Uint8Array {
  return chunk('tdmn', bytesOf(name));
}

function makeAep(): Uint8Array {
  const transform = list('tdgp', [
    tdmn('ADBE Position'),
    chunk('tdb4', tdb4(3)),
    chunk('cdat', cdat([960, 540, 0])),
    tdmn('ADBE Scale'),
    chunk('tdb4', tdb4(3)),
    chunk('cdat', cdat([100, 100, 100])),
    tdmn('ADBE Rotate Z'),
    chunk('tdb4', tdb4(1)),
    chunk('cdat', cdat([15])),
    tdmn('ADBE Opacity'),
    chunk('tdb4', tdb4(1)),
    chunk('cdat', cdat([80])),
    tdmn('ADBE Group End'),
  ]);
  const text = list('tdgp', [tdmn('ADBE Text Document'), chunk('Utf8', bytesOf('Hello AE')), tdmn('ADBE Group End')]);
  const effects = list('tdgp', [tdmn('ADBE Gaussian Blur 2'), tdmn('ADBE Group End')]);
  const tdgp = list('tdgp', [
    tdmn('ADBE Transform Group'),
    transform,
    tdmn('ADBE Text Properties'),
    text,
    tdmn('ADBE Effect Parade'),
    effects,
    tdmn('ADBE Group End'),
  ]);
  const ldta = sized(100, (data, view) => {
    view.setUint32(0, 1);
    view.setUint16(4, 2);
    view.setInt32(8, 16384);
    view.setInt32(12, 0);
    view.setUint32(16, 1);
    view.setInt32(20, 0);
    view.setUint32(24, 1);
    view.setInt32(28, 5);
    view.setUint32(32, 1);
    data[38] = 0x04;
    data[39] = 0x01;
    view.setUint32(40, 7);
    data[61] = 8;
    data.set(bytesOf('Title'), 64);
    data[99] = 4;
  });
  const layer = list('Layr', [chunk('ldta', ldta), chunk('Utf8', bytesOf('Title Layer')), tdgp]);
  const cdta = sized(160, (data, view) => {
    view.setUint32(44, 10);
    view.setUint32(48, 1);
    data[52] = 16;
    data[53] = 32;
    data[54] = 48;
    view.setUint16(140, 1920);
    view.setUint16(142, 1080);
    view.setUint16(156, 30);
    view.setUint16(158, 0);
  });
  const idta = sized(20, (data, view) => {
    view.setUint16(0, 4);
    view.setUint32(16, 7);
  });
  const comp = list('Item', [chunk('Utf8', bytesOf('Main Comp')), chunk('idta', idta), chunk('cdta', cdta), layer]);
  const sspc = sized(62, (data, view) => {
    view.setUint32(30, 1280);
    view.setUint32(34, 720);
    view.setUint32(38, 12);
    view.setUint32(42, 1);
    view.setUint32(56, 24);
    view.setUint16(60, 0);
  });
  const opti = sized(40, (data, view) => {
    view.setUint16(4, 0x02);
    data.set(bytesOf('clip.mp4'), 10);
  });
  const footageIdta = sized(20, (data, view) => {
    view.setUint16(0, 7);
    view.setUint32(16, 9);
  });
  const footage = list('Item', [chunk('Utf8', bytesOf('clip.mp4')), chunk('idta', footageIdta), list('Pin ', [chunk('sspc', sspc), chunk('opti', opti)])]);
  const fold = list('Fold', [comp, footage]);
  const nhed = sized(16, (data) => {
    data[15] = 1;
  });
  const exen = list('ExEn', [chunk('Utf8', bytesOf('javascript-1.0'))]);
  const body = concat(bytesOf('Egg!'), chunk('nhed', nhed), exen, fold);
  return concat(bytesOf('RIFX'), u32(body.length + 4), body);
}

describe('BM4 interop: After Effects AEP import', () => {
  it('parses the RIFX container and project settings', () => {
    const chunks = parseRifx(makeAep());
    expect(chunks.map((chunk) => chunk.type)).toEqual(['nhed', 'LIST', 'LIST']);
    expect(() => parseRifx(bytesOf('not an aep file'))).toThrow(/RIFX/);
    expect(() => parseRifx(concat(bytesOf('RIFX'), u32(12), bytesOf('WAVE')))).toThrow(/Egg!/);
  });

  it('reads compositions, layers, transforms, text and effects', () => {
    const project = parseAep(makeAep());
    expect(project.depth).toBe(1);
    expect(project.expressionEngine).toBe('javascript-1.0');
    expect(project.compositions).toHaveLength(1);
    const comp = project.compositions[0]!;
    expect(comp).toMatchObject({ id: 7, name: 'Main Comp', width: 1920, height: 1080, fps: 30, duration: 10, background: '#102030' });
    expect(comp.layers).toHaveLength(1);
    const layer = comp.layers[0]!;
    expect(layer).toMatchObject({
      id: 1,
      name: 'Title Layer',
      sourceId: 7,
      kind: 'text',
      threeD: true,
      enabled: true,
      blend: 'multiply',
      inPoint: 0,
      outPoint: 5,
      stretch: 100,
    });
    expect(layer.transform.position).toEqual([960, 540, 0]);
    expect(layer.transform.scale).toEqual([100, 100, 100]);
    expect(layer.transform.rotation).toBe(15);
    expect(layer.transform.opacity).toBe(80);
    expect(layer.text).toEqual({ value: 'Hello AE' });
    expect(layer.effects).toEqual(['ADBE Gaussian Blur 2']);
    expect(project.items.map((item) => [item.name, item.type])).toEqual([
      ['Main Comp', 'composition'],
      ['clip.mp4', 'footage'],
      ['root', 'folder'],
    ]);
  });

  it('imports compositions with normalised layer positions and footage metadata', () => {
    const imported = importAep(makeAep());
    expect(imported.depth).toBe(1);
    expect(imported.compositions).toHaveLength(1);
    const comp = imported.compositions[0]!;
    expect(comp.name).toBe('Main Comp');
    const layer = comp.layers[0]!;
    expect(layer.x).toBeCloseTo(0.5, 6);
    expect(layer.y).toBeCloseTo(0.5, 6);
    expect(layer.opacity).toBeCloseTo(0.8, 6);
    expect(layer.rotation).toBe(15);
    expect(layer.scale).toEqual([100, 100]);
    expect(layer.blend).toBe('multiply');
    expect(layer.visible).toBe(true);
    expect(layer.threeD).toBe(true);
    expect(layer.text?.value).toBe('Hello AE');
    expect(layer.effects).toEqual(['ADBE Gaussian Blur 2']);
    expect(imported.footage).toEqual([{ name: 'clip.mp4', width: 1280, height: 720, fps: 24, duration: 12 }]);
  });
});
