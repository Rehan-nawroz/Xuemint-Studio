import { describe, expect, it } from 'vitest';
import {
  CounterSourceSchema,
  DATA_SERIES_MAX,
  DATA_VALUES_MAX,
  DataSourceSchema,
  DataSeriesSchema,
  LinkSourceSchema,
  counterValue,
  dataSeriesFor,
  dataTableProblem,
  dataValue,
  describeLink,
  linkTableProblem,
  linkValueAt,
  parseProject,
  type Project,
} from '../src/index.js';

const base = {
  schemaVersion: 4,
  id: 'prj_a30',
  name: 'A30',
  width: 320,
  height: 180,
  fps: 30,
  background: '#000000',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
};

function projectWith(extra: Record<string, unknown>): Project {
  return parseProject({
    ...base,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 4, in: 0 }],
      },
    ],
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 4, width: 320, height: 180 }],
    ...extra,
  });
}

describe('counter generator', () => {
  it('defaults its fields and refuses bad ranges', () => {
    expect(CounterSourceSchema.parse({ kind: 'counter' })).toEqual({
      kind: 'counter',
      from: 0,
      to: 100,
      start: 0,
      end: 1,
      step: 1,
      ease: 'linear',
    });
    expect(CounterSourceSchema.safeParse({ kind: 'counter', step: 0 }).success).toBe(false);
    expect(CounterSourceSchema.safeParse({ kind: 'counter', ease: 'bounce' }).success).toBe(false);
    expect(CounterSourceSchema.safeParse({ kind: 'counter', extra: 1 }).success).toBe(false);
  });

  it('counts in steps toward the target and lands exactly on it', () => {
    /* 0 -> 100 over 0..2 s in steps of 10. */
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 0)).toBe(0);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 0.1)).toBe(0);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 0.2)).toBe(10);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 0.5)).toBe(20);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 1)).toBe(50);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 1.9)).toBe(90);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 2)).toBe(100);
    expect(counterValue(0, 100, 0, 2, 10, 'linear', 5)).toBe(100);
  });

  it('counts down and honours ease and hold', () => {
    expect(counterValue(100, 0, 0, 1, 25, 'linear', 0.1)).toBe(100);
    expect(counterValue(100, 0, 0, 1, 25, 'linear', 0.3)).toBe(75);
    expect(counterValue(100, 0, 0, 1, 25, 'linear', 0.5)).toBe(50);
    expect(counterValue(100, 0, 0, 1, 25, 'linear', 1)).toBe(0);
    /* ease-in: at half time the ramp is at 25 -> 25. */
    expect(counterValue(0, 100, 0, 1, 1, 'ease-in', 0.5)).toBe(25);
    /* hold: stays at from until the end, then jumps to to. */
    expect(counterValue(0, 100, 0, 1, 1, 'hold', 0.5)).toBe(0);
    expect(counterValue(0, 100, 0, 1, 1, 'hold', 1)).toBe(100);
    /* A step that does not divide the travel still lands on to at the end. */
    expect(counterValue(0, 10, 0, 1, 3, 'linear', 0.5)).toBe(3);
    expect(counterValue(0, 10, 0, 1, 3, 'linear', 1)).toBe(10);
    expect(counterValue(5, 5, 0, 1, 1, 'linear', 0.5)).toBe(5);
  });
});

describe('data-driven generator', () => {
  it('defaults its fields and refuses bad ranges', () => {
    expect(DataSourceSchema.parse({ kind: 'data', key: 'levels' })).toEqual({ kind: 'data', key: 'levels', hold: 0.5, loop: true });
    expect(DataSourceSchema.safeParse({ kind: 'data', key: '' }).success).toBe(false);
    expect(DataSourceSchema.safeParse({ kind: 'data', key: 'levels', hold: 0 }).success).toBe(false);
    expect(DataSourceSchema.safeParse({ kind: 'data', key: 'levels', extra: 1 }).success).toBe(false);
  });

  it('steps through the series every hold and wraps or holds the last value', () => {
    const values = [0.2, 0.8, 0.5, 1];
    expect(dataValue(values, 0.5, true, 0)).toBe(0.2);
    expect(dataValue(values, 0.5, true, 0.49)).toBe(0.2);
    expect(dataValue(values, 0.5, true, 0.5)).toBe(0.8);
    expect(dataValue(values, 0.5, true, 1)).toBe(0.5);
    expect(dataValue(values, 0.5, true, 1.5)).toBe(1);
    expect(dataValue(values, 0.5, true, 2)).toBe(0.2);
    expect(dataValue(values, 0.5, true, -1)).toBe(0.2);
    expect(dataValue(values, 0.5, false, 2)).toBe(1);
    expect(dataValue(values, 0.5, false, 10)).toBe(1);
    expect(dataValue([], 0.5, true, 0)).toBe(0);
  });
});

describe('data table', () => {
  it('defaults to an empty list and round-trips through parseProject', () => {
    const plain = parseProject({ ...base, tracks: [] });
    expect(plain.data).toEqual([]);
    const project = projectWith({ data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }] });
    expect(dataSeriesFor(project, 'levels')?.values).toEqual([0.2, 0.8, 0.5, 1]);
    expect(dataSeriesFor(project, 'missing')).toBeUndefined();
  });

  it('refuses duplicate keys, empty values and oversized tables', () => {
    expect(dataTableProblem({ data: [{ key: 'a', values: [1] }, { key: 'a', values: [2] }] })).toMatch(/more than once/);
    expect(dataTableProblem({ data: [{ key: 'a', values: [] }] })).toMatch(/no values/);
    const many = Array.from({ length: DATA_SERIES_MAX + 1 }, (_unused, index) => ({ key: `k${index}`, values: [1] }));
    expect(dataTableProblem({ data: many })).toMatch(/at most 32/);
    expect(DataSeriesSchema.safeParse({ key: 'a', values: Array.from({ length: DATA_VALUES_MAX + 1 }, () => 1) }).success).toBe(false);
    expect(() => parseProject({ ...base, tracks: [], data: [{ key: 'a', values: [] }] })).toThrow();
  });
});

describe('counter and data links', () => {
  it('accepts both sources in the link union and describes them', () => {
    expect(LinkSourceSchema.parse({ kind: 'counter', from: 0, to: 10, start: 0, end: 2, step: 2 })).toMatchObject({ kind: 'counter', step: 2 });
    expect(LinkSourceSchema.parse({ kind: 'data', key: 'levels', hold: 0.25, loop: false })).toMatchObject({ kind: 'data', key: 'levels', loop: false });
    expect(
      describeLink({
        id: 'lnk_c',
        target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
        source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'linear' },
        map: { scale: 1, offset: 0, clamp: true },
        enabled: true,
      }),
    ).toBe('clp_a.scale ← counter 0→100 0→2s step 10');
    expect(
      describeLink({
        id: 'lnk_d',
        target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
        source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
        map: { scale: 1, offset: 0, clamp: true },
        enabled: true,
      }),
    ).toBe('clp_a.opacity ← data levels hold 0.5s loop');
    expect(
      describeLink({
        id: 'lnk_e',
        target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
        source: { kind: 'data', key: 'levels', hold: 0.5, loop: false },
        map: { scale: 1, offset: 0, clamp: true },
        enabled: true,
      }),
    ).toBe('clp_a.opacity ← data levels hold 0.5s');
  });

  it('requires a data source key to exist in the project data table', () => {
    const link = {
      id: 'lnk_d',
      target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
      source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
      map: { scale: 1, offset: 0, clamp: true },
      enabled: true,
    };
    expect(linkTableProblem({ tracks: [{ kind: 'video', clips: [{ id: 'clp_a', start: 0, duration: 4, in: 0, speed: 1, x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, volume: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0, invert: 0, lookStrength: 1, motionStrength: 1, motion: 'none', keyframes: {} }] }], links: [link] } as never)).toMatch(/not in the project data table/);
    expect(() => projectWith({ links: [link] })).toThrow(/not in the project data table/);
    expect(linkTableProblem(projectWith({ data: [{ key: 'levels', values: [0.2, 0.8] }], links: [link] }))).toBeNull();
  });

  it('evaluates counter and data sources through linkValueAt with the map', () => {
    const project = projectWith({
      data: [{ key: 'levels', values: [0.2, 0.8, 0.5, 1] }],
      links: [
        {
          id: 'lnk_c',
          target: { kind: 'clip', clipId: 'clp_a', property: 'scale' },
          source: { kind: 'counter', from: 0, to: 100, start: 0, end: 2, step: 10, ease: 'linear' },
          map: { scale: 0.01, offset: 0.5, clamp: true },
          enabled: true,
        },
        {
          id: 'lnk_d',
          target: { kind: 'clip', clipId: 'clp_a', property: 'opacity' },
          source: { kind: 'data', key: 'levels', hold: 0.5, loop: true },
          map: { scale: 1, offset: 0, clamp: true },
          enabled: true,
        },
      ],
    });
    const scale = { kind: 'clip' as const, clipId: 'clp_a', property: 'scale' as const };
    const opacity = { kind: 'clip' as const, clipId: 'clp_a', property: 'opacity' as const };
    expect(linkValueAt(project, scale, 0.5)).toBeCloseTo(0.7, 6);
    expect(linkValueAt(project, scale, 2)).toBeCloseTo(1.5, 6);
    expect(linkValueAt(project, opacity, 0.25)).toBeCloseTo(0.2, 6);
    expect(linkValueAt(project, opacity, 0.75)).toBeCloseTo(0.8, 6);
    expect(linkValueAt(project, opacity, 1.25)).toBeCloseTo(0.5, 6);
    expect(linkValueAt(project, opacity, 1.75)).toBeCloseTo(1, 6);
    expect(linkValueAt(project, opacity, 2.25)).toBeCloseTo(0.2, 6);
  });
});
