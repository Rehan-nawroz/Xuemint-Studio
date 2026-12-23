import { describe, expect, it } from 'vitest';
import { GLITCH_STEPS, REVEAL_FADE_SECONDS, type TextAnimation } from '@xuemint/schema';
import {
  lineAnimationAt,
  lineEntranceSeconds,
  tokenAnimationAt,
  tokenAnimationFor,
} from '../src/preview/caption-animation.js';
import { DEFAULT_CAPTION } from './project-fixtures.js';

function styleFor(animation: TextAnimation, patch: Partial<typeof DEFAULT_CAPTION> = {}) {
  return { ...DEFAULT_CAPTION, ...patch, x: null, y: null, animation };
}

function line(
  animation: TextAnimation,
  local: number,
  options: { patch?: Partial<typeof DEFAULT_CAPTION>; fadeIn?: number; align?: 'left' | 'center' | 'right' } = {},
) {
  return lineAnimationAt(
    animation,
    styleFor(animation, options.patch),
    local,
    options.fadeIn ?? 0,
    options.align ?? 'center',
  );
}

describe('caption-animation', () => {
  it('only hands per-token animations to tokens when a reveal is on', () => {
    expect(tokenAnimationFor('wave', 'words')).toBe('wave');
    expect(tokenAnimationFor('typewriter', 'letters')).toBe('typewriter');
    expect(tokenAnimationFor('karaoke', 'words')).toBe('karaoke');
    expect(tokenAnimationFor('wave', 'none')).toBeNull();
    expect(tokenAnimationFor('scatter', 'none')).toBeNull();
    expect(tokenAnimationFor('fade', 'words')).toBeNull();
    expect(tokenAnimationFor('glitch', 'words')).toBeNull();
  });

  it('gives a plain karaoke line a longer sweep than the moving looks', () => {
    expect(lineEntranceSeconds('karaoke', 0, 'none')).toBe(0.45);
    expect(lineEntranceSeconds('karaoke', 0.2, 'none')).toBe(0.2);
    expect(lineEntranceSeconds('fade', 0, 'none')).toBe(0.35);
    expect(lineEntranceSeconds('glitch', 0, 'none')).toBe(0.45);
  });

  it('slides directional entrances in from the side they name', () => {
    expect(line('slide-left', 0).shiftX).toBeCloseTo(0.6);
    expect(line('slide-left', 0.45).shiftX).toBe(0);
    expect(line('slide-right', 0).shiftX).toBeCloseTo(-0.6);
    expect(line('slide-up', 0).shiftY).toBeCloseTo(0.5);
    expect(line('slide-down', 0).shiftY).toBeCloseTo(-0.5);
    expect(line('sway', 0).shiftX).toBeCloseTo(-0.18);
    expect(line('sway', 0).rotate).toBeCloseTo(-4);
    expect(line('sway', 0.45).rotate).toBe(0);
  });

  it('turns flip and spin around the line', () => {
    const flip = line('flip', 0);
    expect(flip.rotateY).toBeCloseTo(90);
    expect(line('flip', 0.45).rotateY).toBe(0);
    const spin = line('spin', 0);
    expect(spin.rotate).toBeCloseTo(-180);
    expect(spin.scale).toBeCloseTo(0.5);
    const settled = line('spin', 0.45);
    expect(settled.rotate).toBe(0);
    expect(settled.scale).toBe(1);
  });

  it('overshoots and settles on the bounce and elastic curves', () => {
    const bounce = line('bounce', 0);
    expect(bounce.shiftY).toBeCloseTo(-0.35);
    expect(bounce.scale).toBeCloseTo(0.5);
    expect(line('bounce', 0.5 * 0.45).scale).toBeCloseTo(1.12);
    expect(line('bounce', 0.75 * 0.45).scale).toBeCloseTo(0.92);
    expect(line('bounce', 0.45).scale).toBe(1);

    expect(line('elastic', 0).scale).toBeCloseTo(0.35);
    expect(line('elastic', 0.3 * 0.45).scale).toBeCloseTo(1.28);
    expect(line('elastic', 0.52 * 0.45).scale).toBeCloseTo(0.86);
    expect(line('elastic', 0.45).scale).toBe(1);
  });

  it('swings a wave through its two peaks and back', () => {
    expect(line('wave', 0).rotate).toBeCloseTo(-10);
    expect(line('wave', 0.35 * 0.45).rotate).toBeCloseTo(7);
    expect(line('wave', 0.65 * 0.45).rotate).toBeCloseTo(-4);
    expect(line('wave', 0.45).rotate).toBe(0);
    expect(line('swing', 0).rotate).toBeCloseTo(-14);
    expect(line('swing', 0.68 * 0.45).rotate).toBeCloseTo(5);
    expect(line('swing', 0.45).rotate).toBe(0);
  });

  it('focuses a blurred, enlarged line back to sharp', () => {
    const start = line('focus', 0);
    expect(start.blur).toBeCloseTo(14);
    expect(start.scale).toBeCloseTo(1.08);
    const end = line('focus', 0.45);
    expect(end.blur).toBe(0);
    expect(end.scale).toBe(1);
  });

  it('wipes and shutters a clip path that fills the line', () => {
    const wipe = line('wipe', 0);
    expect(wipe.clip).toBe('wipe');
    expect(wipe.clipProgress).toBe(0);
    expect(line('wipe', 0.225).clipProgress).toBeCloseTo(0.5);
    expect(line('wipe', 0.45).clip).toBeNull();
    const shutter = line('shutter', 0);
    expect(shutter.clip).toBe('shutter');
    expect(shutter.clipProgress).toBe(0);
    expect(line('shutter', 0.45).clip).toBeNull();
  });

  it('steps through the shared glitch offsets and flickers through their alphas', () => {
    const first = line('glitch', 0);
    expect(first.shiftX).toBe(GLITCH_STEPS[0]!.dx);
    expect(first.shiftY).toBe(GLITCH_STEPS[0]!.dy);
    expect(first.opacity).toBe(GLITCH_STEPS[0]!.alpha);
    // Just past the 0.3 step: the next offset holds until 0.42.
    const fourth = line('glitch', 0.32 * 0.45);
    expect(fourth.shiftX).toBe(GLITCH_STEPS[3]!.dx);
    expect(fourth.opacity).toBe(1);
    const settled = line('glitch', 0.45);
    expect(settled.shiftX).toBe(0);
    expect(settled.shiftY).toBe(0);
    expect(settled.opacity).toBe(1);

    expect(line('flicker', 0).opacity).toBe(GLITCH_STEPS[0]!.alpha);
    expect(line('flicker', 0.45).opacity).toBe(1);
  });

  it('sweeps a plain karaoke line from the highlight colour back to its own', () => {
    const style = styleFor('karaoke', { highlightColor: '#FFD166', color: '#FFFFFF' });
    const start = lineAnimationAt('karaoke', style, 0, 0, 'center');
    expect(start.color?.toUpperCase()).toBe('#FFD166');
    const done = lineAnimationAt('karaoke', style, 0.35 * 0.45, 0, 'center');
    expect(done.color?.toUpperCase()).toBe('#FFFFFF');
    // A per-word karaoke reveal colours the tokens instead of the line.
    const revealed = lineAnimationAt('karaoke', { ...style, reveal: 'words' }, 0.1, 0, 'center');
    expect(revealed.color).toBeNull();
  });

  it('fades a moving line in, except the token-driven reveals', () => {
    expect(line('rise', 0).opacity).toBe(0);
    expect(line('rise', 0.2).opacity).toBeCloseTo(0.5);
    expect(line('rise', 0.45).opacity).toBe(1);
    expect(line('wave', 0.1, { patch: { reveal: 'words' } }).opacity).toBe(1);
    expect(line('typewriter', 0.1).opacity).toBe(1);
  });

  it('types tokens out one delay at a time', () => {
    expect(tokenAnimationAt('typewriter', 2, 0.1, 0.1).opacity).toBe(0);
    expect(tokenAnimationAt('typewriter', 2, 0.1, 0.1).scale).toBe(1);
    expect(tokenAnimationAt('typewriter', 2, 0.25, 0.1).opacity).toBe(1);
    expect(tokenAnimationAt('typewriter', 0, 0, 1).opacity).toBe(0);
  });

  it('switches each karaoke token to the highlight colour at its delay', () => {
    expect(tokenAnimationAt('karaoke', 1, 0.05, 0.1).karaoke).toBe(0);
    expect(tokenAnimationAt('karaoke', 1, 0.15, 0.1).karaoke).toBe(1);
    expect(tokenAnimationAt('karaoke', 2, 0.25, 0.1).karaoke).toBe(1);
    expect(tokenAnimationAt('karaoke', 2, 0.1, 0.1).karaoke).toBe(0);
  });

  it('waves, bounces and stretches each token through the shared curves', () => {
    const wave = tokenAnimationAt('wave', 1, 0.1 + 0.15, 0.1);
    expect(wave.rotation).toBeCloseTo(7);
    expect(wave.scale).toBeCloseTo(1.08);
    expect(wave.opacity).toBe(1);
    const waveRest = tokenAnimationAt('wave', 1, 0.1 + 0.54, 0.1);
    expect(waveRest.rotation).toBe(0);
    expect(waveRest.scale).toBe(1);

    const bounce = tokenAnimationAt('bounce', 0, 0.09, 0.1);
    expect(bounce.scale).toBeCloseTo(1.18);
    expect(bounce.opacity).toBe(1);
    expect(tokenAnimationAt('bounce', 0, 0.43, 0.1).scale).toBe(1);

    const elastic = tokenAnimationAt('elastic', 0, 0.12, 0.1);
    expect(elastic.scale).toBeCloseTo(1.32);
    expect(tokenAnimationAt('elastic', 0, 0.58, 0.1).scale).toBe(1);
  });

  it('scatters each token from its own deterministic angle and settles it', () => {
    const a = tokenAnimationAt('scatter', 3, 0.3, 0.05);
    const b = tokenAnimationAt('scatter', 3, 0.3, 0.05);
    expect(a).toEqual(b);
    expect(a.rotation).not.toBe(0);
    expect(a.scale).toBeLessThan(1);
    const other = tokenAnimationAt('scatter', 4, 0.25, 0.05);
    expect(other.rotation).not.toBe(a.rotation);
    const settled = tokenAnimationAt('scatter', 3, 2, 0.05);
    expect(settled).toEqual({ opacity: 1, rotation: 0, scale: 1, karaoke: 0 });
  });

  it('falls back to the short fade for other reveal animations', () => {
    expect(tokenAnimationAt(null, 1, 0.1, 0.1).opacity).toBe(0);
    expect(tokenAnimationAt('fade', 1, 0.1 + REVEAL_FADE_SECONDS / 2, 0.1).opacity).toBeCloseTo(0.5);
    expect(tokenAnimationAt('fade', 1, 0.1 + REVEAL_FADE_SECONDS, 0.1).opacity).toBe(1);
    expect(tokenAnimationAt('fade', 0, 0, 0.1).rotation).toBe(0);
  });
});
