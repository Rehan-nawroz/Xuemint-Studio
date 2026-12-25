import { describe, expect, it } from 'vitest';
import {
  ClipSchema,
  ClipTextSchema,
  GLITCH_STEPS,
  TEXT_ANIMATIONS,
  TextAnimationSchema,
  curveLayout,
  parseProject,
  resolveTextStyle,
  scatterSeed,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  type TextAnimation,
} from '../src/index.js';

function clipDoc(text: unknown) {
  return {
    schemaVersion: 3,
    id: 'prj_a14',
    name: 'A14',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 2, text }] }],
  };
}

describe('text animation catalogue', () => {
  it('offers 34 distinct animations including the A14 and A19 sets', () => {
    expect(TEXT_ANIMATIONS).toHaveLength(34);
    expect(new Set(TEXT_ANIMATIONS).size).toBe(34);
    for (const id of [
      'slide-left',
      'slide-right',
      'slide-up',
      'slide-down',
      'flip',
      'spin',
      'bounce',
      'elastic',
      'wipe',
      'typewriter',
      'karaoke',
      'wave',
      'scatter',
      'glitch',
      'iris',
      'diagonal',
      'blinds',
      'clock',
      'split',
      'curtain',
    ] as const) {
      expect(TextAnimationSchema.parse(id)).toBe(id);
    }
    expect(TextAnimationSchema.safeParse('bogus').success).toBe(false);
  });

  it('gives typewriter and karaoke no whole-line fade and lets token reveals drive their own motion', () => {
    for (const id of ['typewriter', 'karaoke'] as const) {
      expect(textEntranceSeconds(id, 0)).toBe(0);
      expect(textEntranceFadeSeconds(id, 0)).toBe(0);
      expect(textEntranceSeconds(id, 1.2)).toBe(1.2);
    }
    for (const id of ['wave', 'bounce', 'elastic', 'scatter'] as const) {
      expect(textEntranceSeconds(id, 0)).toBe(0.45);
      expect(textEntranceFadeSeconds(id, 0, 'none')).toBe(0.4);
      expect(textEntranceFadeSeconds(id, 0, 'words')).toBe(0);
    }
    expect(textEntranceFadeSeconds('rise', 0, 'words')).toBe(0.4);
    expect(textEntranceFadeSeconds('fade', 0)).toBe(0.35);
  });
});

describe('highlightColor and curve fields', () => {
  it('defaults and round-trips through the schema and resolveTextStyle', () => {
    const plain = parseProject(clipDoc({ value: 'Hi' }));
    const plainStyle = resolveTextStyle(plain.tracks[0]!, plain.tracks[0]!.clips[0]!);
    expect(plainStyle).toMatchObject({ highlightColor: '#FFD166', curve: 0 });

    const curved = parseProject(clipDoc({ value: 'Hi', animation: 'karaoke', highlightColor: '#00FFAA', curve: -45 }));
    const style = resolveTextStyle(curved.tracks[0]!, curved.tracks[0]!.clips[0]!);
    expect(style).toMatchObject({ animation: 'karaoke', highlightColor: '#00FFAA', curve: -45 });

    const base = parseProject(clipDoc({ value: 'Hi' }));
    base.tracks[0]!.caption = { ...base.tracks[0]!.caption!, highlightColor: '#112233', curve: 30 };
    const overridden = resolveTextStyle(base.tracks[0]!, { text: ClipTextSchema.parse({ value: 'Hi', curve: -12 }) });
    expect(overridden).toMatchObject({ highlightColor: '#112233', curve: -12 });
  });

  it('rejects colours and curves outside their ranges', () => {
    expect(ClipTextSchema.safeParse({ value: 'Hi', highlightColor: 'red' }).success).toBe(false);
    expect(ClipTextSchema.safeParse({ value: 'Hi', curve: 181 }).success).toBe(false);
    expect(ClipSchema.safeParse({ id: 'c', start: 0, duration: 1, text: { value: 'Hi', curve: -200 } }).success).toBe(false);
    expect(ClipSchema.safeParse({ id: 'c', start: 0, duration: 1, text: { value: 'Hi', animation: 'glitch', highlightColor: '#FF00FF', curve: 180 } }).success).toBe(true);
  });

  it('accepts every animation on a full clip', () => {
    for (const animation of TEXT_ANIMATIONS as readonly TextAnimation[]) {
      const parsed = ClipSchema.safeParse({
        id: 'c',
        start: 0,
        duration: 1,
        text: { value: 'Hi', animation, highlightColor: '#FFD166', curve: 20 },
      });
      expect(parsed.success, animation).toBe(true);
    }
  });
});

describe('shared deterministic helpers', () => {
  it('scatters tokens deterministically inside [0, 1)', () => {
    const values = Array.from({ length: 12 }, (_, index) => scatterSeed(index));
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(new Set(values).size).toBeGreaterThan(6);
    expect(scatterSeed(3)).toBe(values[3]);
    expect(scatterSeed(4)).not.toBe(values[3]);
  });

  it('settles the glitch steps onto the true position', () => {
    expect(GLITCH_STEPS.length).toBeGreaterThanOrEqual(5);
    const last = GLITCH_STEPS[GLITCH_STEPS.length - 1]!;
    expect(last).toMatchObject({ dx: 0, dy: 0, alpha: 1 });
    const times = GLITCH_STEPS.map((step) => step.at);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBeLessThanOrEqual(0.9);
  });

  it('lays a straight block out on a line and an arc as a symmetric curve', () => {
    const straight = curveLayout('ABCD', 0, 100, 0);
    expect(straight.chars).toHaveLength(4);
    expect(straight.chars.map((c) => c.y)).toEqual([0, 0, 0, 0]);
    expect(straight.chars.map((c) => c.rotation)).toEqual([0, 0, 0, 0]);
    expect(straight.chars[0]!.x).toBeLessThan(straight.chars[3]!.x);
    expect(straight.width).toBeCloseTo(4 * 58, 5);
    expect(straight.height).toBeCloseTo(118, 5);

    const arch = curveLayout('ABCDE', 90, 100, 0);
    const ys = arch.chars.map((c) => c.y);
    /* Positive curve arches upward: the ends sit lower than the middle letter. */
    expect(ys[0]!).toBeGreaterThan(ys[2]!);
    expect(ys[4]!).toBeGreaterThan(ys[2]!);
    expect(ys[0]!).toBeCloseTo(ys[4]!, 5);
    expect(arch.chars[0]!.rotation).toBeLessThan(0);
    expect(arch.chars[4]!.rotation).toBeGreaterThan(0);
    expect(arch.chars[2]!.rotation).toBeCloseTo(0, 5);

    const smile = curveLayout('ABCDE', -90, 100, 0);
    expect(smile.chars[0]!.y).toBeLessThan(smile.chars[2]!.y);
    expect(smile.chars[0]!.rotation).toBeGreaterThan(0);
    expect(smile.chars[4]!.rotation).toBeLessThan(0);
  });

  it('centres each line of a curved multiline block and honours letter spacing', () => {
    const layout = curveLayout('AB\nCDEF', 60, 80, 4);
    const first = layout.chars.filter((c) => c.line === 0);
    const second = layout.chars.filter((c) => c.line === 1);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(4);
    const centre = (chars: typeof first) => chars.reduce((sum, c) => sum + c.x, 0) / chars.length;
    expect(centre(first)).toBeCloseTo(0, 5);
    expect(centre(second)).toBeCloseTo(0, 5);
    expect(layout.chars[0]!.y).toBeLessThan(layout.chars[2]!.y);
    expect(layout.width).toBeCloseTo(4 * (80 * 0.58 + 4), 5);
  });
});
