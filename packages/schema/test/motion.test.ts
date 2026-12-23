import { describe, expect, it } from 'vitest';
import {
  evaluateMotion,
  MOTIONS,
  motionExpressions,
  motionMaxAngle,
  MotionSchema,
  motionUsesRotate,
  motionUsesZoom,
  type Motion,
} from '../src/index.js';

/** Evaluate an ffmpeg-style math expression in JS to verify exact parity. */
function evalExpr(expr: string, t: number): number {
  const fn = new Function('t', 'sin', 'cos', 'exp', 'pow', 'min', 'max', 'abs', `return (${expr});`);
  return fn(t, Math.sin, Math.cos, Math.exp, Math.pow, Math.min, Math.max, Math.abs) as number;
}

describe('motion primitive engine', () => {
  it('defines 52 unique motion primitives including all 8 legacy IDs', () => {
    expect(MOTIONS).toHaveLength(52);
    expect(new Set(MOTIONS).size).toBe(52);
    for (const legacy of [
      'none',
      'zoom-in',
      'zoom-out',
      'pan-left',
      'pan-right',
      'pan-up',
      'pan-down',
      'shake',
    ]) {
      expect(MOTIONS).toContain(legacy);
      expect(MotionSchema.parse(legacy)).toBe(legacy);
    }
  });

  it('rejects unknown motion names', () => {
    expect(() => MotionSchema.parse('hyper-warp')).toThrow();
  });

  it('keeps JS evaluateMotion and ffmpeg motionExpressions mathematically identical for all 52 primitives', () => {
    const start = 2.5;
    const span = 4;
    const strength = 1.25;
    const times = [start, start + 0.35, start + 1.1, start + 2.0, start + 3.4, start + span];

    for (const motion of MOTIONS as readonly Motion[]) {
      const exprs = motionExpressions(motion, strength, start, span);
      for (const t of times) {
        const progress = Math.min(1, Math.max(0, (t - start) / span));
        const pose = evaluateMotion(motion, strength, progress, t);
        const z = exprs.zoom === null ? 1 : 1 + evalExpr(exprs.zoom, t);
        const dx = evalExpr(exprs.dx, t);
        const dy = evalExpr(exprs.dy, t);
        const rot = exprs.rotateDeg === null ? 0 : evalExpr(exprs.rotateDeg, t);

        expect(Number.isFinite(pose.zoom), `${motion} zoom finite`).toBe(true);
        expect(Number.isFinite(pose.dx), `${motion} dx finite`).toBe(true);
        expect(Number.isFinite(pose.dy), `${motion} dy finite`).toBe(true);
        expect(Number.isFinite(pose.rotateDeg), `${motion} rotate finite`).toBe(true);

        expect(z, `${motion} zoom at t=${t}`).toBeCloseTo(pose.zoom, 4);
        expect(dx, `${motion} dx at t=${t}`).toBeCloseTo(pose.dx, 4);
        expect(dy, `${motion} dy at t=${t}`).toBeCloseTo(pose.dy, 4);
        expect(rot, `${motion} rotate at t=${t}`).toBeCloseTo(pose.rotateDeg, 3);
      }
    }
  });

  it('respects strength 0 and none as exact neutral pose', () => {
    for (const motion of MOTIONS as readonly Motion[]) {
      expect(evaluateMotion(motion, 0, 0.5, 3)).toEqual({ zoom: 1, dx: 0, dy: 0, rotateDeg: 0 });
      expect(motionExpressions(motion, 0, 1, 2)).toEqual({ zoom: null, dx: '0', dy: '0', rotateDeg: null });
      expect(motionMaxAngle(motion, 0)).toBe(0);
    }
    expect(evaluateMotion('none', 2, 0.5, 3)).toEqual({ zoom: 1, dx: 0, dy: 0, rotateDeg: 0 });
  });

  it('reports motionUsesRotate, motionUsesZoom and motionMaxAngle accurately', () => {
    for (const motion of MOTIONS as readonly Motion[]) {
      const maxAngle = motionMaxAngle(motion, 1);
      expect(motionUsesRotate(motion)).toBe(maxAngle > 0);
      const exprs = motionExpressions(motion, 1, 0, 2);
      expect(motionUsesRotate(motion)).toBe(exprs.rotateDeg !== null);
      expect(motionUsesZoom(motion)).toBe(exprs.zoom !== null);
      if (maxAngle > 0) {
        for (let i = 0; i <= 40; i += 1) {
          const t = i * 0.1;
          const pose = evaluateMotion(motion, 1, Math.min(1, t / 2), t);
          expect(Math.abs(pose.rotateDeg), `${motion} angle bound at t=${t}`).toBeLessThanOrEqual(maxAngle + 0.05);
        }
      }
    }
  });
});
