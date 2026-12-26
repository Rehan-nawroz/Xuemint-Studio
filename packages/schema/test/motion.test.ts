import { describe, expect, it } from 'vitest';
import {
  evaluateMotion,
  MOTION_EDGES,
  MOTIONS,
  motionEdgeLabelKey,
  motionEdgePad,
  motionExpressions,
  motionExposesEdges,
  motionMaxAngle,
  MotionEdgeSchema,
  MotionSchema,
  motionTravel,
  motionUsesRotate,
  motionUsesZoom,
  rotationCoverExpr,
  rotationCoverScale,
  rotationCoverZoom,
  rotationCoverZoomExpr,
  type Motion,
} from '../src/index.js';

/** Evaluate an ffmpeg-style math expression in JS to verify exact parity. */
function evalExpr(expr: string, t: number): number {
  const code = expr.replace(/\bif\(/g, 'iff(');
  const fn = new Function(
    't',
    'sin',
    'cos',
    'exp',
    'pow',
    'min',
    'max',
    'abs',
    'iff',
    'gte',
    'PI',
    `return (${code});`,
  );
  return fn(
    t,
    Math.sin,
    Math.cos,
    Math.exp,
    Math.pow,
    Math.min,
    Math.max,
    Math.abs,
    (condition: number, onTrue: number, onFalse: number) => (condition ? onTrue : onFalse),
    (a: number, b: number) => a >= b,
    Math.PI,
  ) as number;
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

  it('computes the uniform scale that keeps a rotated and shifted frame covered', () => {
    expect(rotationCoverScale(0, 360, 400)).toBe(1);
    expect(rotationCoverScale(180, 360, 400)).toBeCloseTo(1, 10);
    expect(rotationCoverScale(90, 360, 400)).toBeCloseTo(400 / 360, 10);
    const twelve = (12 * Math.PI) / 180;
    expect(rotationCoverScale(12, 360, 400)).toBeCloseTo(
      Math.cos(twelve) + (400 / 360) * Math.sin(twelve),
      10,
    );
    /* 9:10 and 16:9 need more scale than a square canvas at the same tilt. */
    const square = rotationCoverScale(30, 100, 100);
    expect(square).toBeCloseTo(Math.cos(Math.PI / 6) + Math.sin(Math.PI / 6), 10);
    expect(rotationCoverScale(30, 360, 400)).toBeGreaterThan(square);
    expect(rotationCoverScale(30, 640, 360)).toBeGreaterThan(rotationCoverScale(30, 360, 400));
    /* A pure translation at zero rotation needs the far edge covered on both axes. */
    expect(rotationCoverScale(0, 360, 400, 0.05, 0)).toBeCloseTo(1.1, 10);
    expect(rotationCoverScale(0, 360, 400, 0.02, 0.03)).toBeCloseTo(1.06, 10);
    /* The closed form is exactly the smallest scale that puts all four canvas corners once
       rotated into the local axes of the source rectangle. */
    for (const [w, h] of [[360, 400], [640, 360], [100, 100]] as const) {
      for (const angle of [-135, -45, -12, 0, 10, 90, 180]) {
        for (const [dx, dy] of [[0, 0], [0.05, -0.03], [-0.02, 0.04]] as const) {
          const cover = rotationCoverScale(angle, w, h, dx, dy);
          const rad = (angle * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          let required = 1;
          for (const [x, y] of [[-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2]] as const) {
            const localX = (x - dx * w) * cos + (y - dy * h) * sin;
            const localY = -(x - dx * w) * sin + (y - dy * h) * cos;
            required = Math.max(required, Math.abs(localX) / (w / 2), Math.abs(localY) / (h / 2));
          }
          expect(cover, `${w}x${h} ${angle} ${dx},${dy}`).toBeCloseTo(required, 9);
        }
      }
    }
  });

  it('adds only the missing cover zoom for full-frame clips, translation and PIPs', () => {
    const cover = rotationCoverScale(12, 360, 400);
    const swirlEnd = rotationCoverZoom(12, 360, 400, 1.16, 1);
    expect(swirlEnd).toBeGreaterThan(1);
    expect(swirlEnd * 1.16).toBeCloseTo(cover, 10);
    /* The documented 1.06 workaround already has enough zoom, so it is not enlarged again. */
    expect(rotationCoverZoom(12, 360, 400, 1.16, 1.06)).toBe(1);
    /* A smaller PIP keeps its own footprint instead of jumping to full canvas. */
    const pip = rotationCoverZoom(12, 360, 400, 1, 0.45);
    expect(pip).toBeCloseTo(cover, 10);
    expect(0.45 * pip).toBeLessThan(1);
    /* Translation is part of frame coverage for a full canvas clip. */
    expect(rotationCoverZoom(0, 360, 400, 1, 1, 0.05, 0)).toBeCloseTo(1.1, 10);
    expect(rotationCoverZoom(0, 360, 400, 1.1, 1, 0.05, 0)).toBe(1);
    expect(rotationCoverZoom(12, 360, 400, 1, 0)).toBe(1);
  });

  it('matches the ffmpeg cover zoom expressions for every motion on tall and wide canvases', () => {
    const start = 1.25;
    const span = 1.5;
    const strength = 1.35;
    const times = [start, start + 0.4, start + 0.8, start + span];
    for (const [width, height] of [[360, 400], [640, 360]] as const) {
      for (const motion of MOTIONS as readonly Motion[]) {
        const exprs = motionExpressions(motion, strength, start, span);
        const angle = exprs.rotateDeg ?? '0';
        const zoom = exprs.zoom === null ? '1' : `(1+${exprs.zoom})`;
        const coverExpr = rotationCoverExpr(angle, width, height, exprs.dx, exprs.dy);
        for (const scale of [0.45, 1, 1.3]) {
          const coverZoomExpr = rotationCoverZoomExpr(
            angle,
            width,
            height,
            zoom,
            String(scale),
            exprs.dx,
            exprs.dy,
          );
          for (const t of times) {
            const progress = Math.min(1, Math.max(0, (t - start) / span));
            const pose = evaluateMotion(motion, strength, progress, t);
            expect(evalExpr(coverExpr, t), `${motion} cover at t=${t}`).toBeCloseTo(
              rotationCoverScale(pose.rotateDeg, width, height, pose.dx, pose.dy),
              4,
            );
            expect(evalExpr(coverZoomExpr, t), `${motion} zoom at t=${t} scale=${scale}`).toBeCloseTo(
              rotationCoverZoom(pose.rotateDeg, width, height, pose.zoom, scale, pose.dx, pose.dy),
              4,
            );
          }
        }
      }
    }
  });
});

describe('motion edge fill (A49)', () => {
  it('accepts only the four edge modes, with none as the default', () => {
    expect(MOTION_EDGES).toEqual(['none', 'mirror', 'tile', 'stretch']);
    for (const edge of MOTION_EDGES) expect(MotionEdgeSchema.parse(edge)).toBe(edge);
    expect(() => MotionEdgeSchema.parse('reflect')).toThrow();
  });

  it('bounds every motion in the catalogue with a dense sweep', () => {
    for (const motion of MOTIONS as readonly Motion[]) {
      for (const strength of [0.4, 1, 1.7]) {
        const travel = motionTravel(motion, strength);
        expect(travel.dx).toBeGreaterThanOrEqual(0);
        expect(travel.dy).toBeGreaterThanOrEqual(0);
        expect(travel.minZoom).toBeLessThanOrEqual(1);
        let maxDx = 0;
        let maxDy = 0;
        let minZoom = 1;
        for (let step = 0; step <= 400; step += 1) {
          const time = step * 0.031;
          const pose = evaluateMotion(motion, strength, Math.min(1, step / 400), time);
          maxDx = Math.max(maxDx, Math.abs(pose.dx));
          maxDy = Math.max(maxDy, Math.abs(pose.dy));
          minZoom = Math.min(minZoom, pose.zoom);
        }
        expect(maxDx, `${motion} dx @${strength}`).toBeLessThanOrEqual(travel.dx + 1e-9);
        expect(maxDy, `${motion} dy @${strength}`).toBeLessThanOrEqual(travel.dy + 1e-9);
        expect(minZoom, `${motion} zoom @${strength}`).toBeGreaterThanOrEqual(travel.minZoom - 1e-9);
      }
    }
  });

  it('measures the pad a move needs and skips clips that cannot uncover the frame', () => {
    expect(motionEdgePad('none', 1)).toEqual({ x: 0, y: 0 });
    expect(motionEdgePad('zoom-in', 2)).toEqual({ x: 0, y: 0 });
    expect(motionEdgePad('pan-right', 2, 0.5)).toEqual({ x: 0, y: 0 });
    expect(motionEdgePad('pan-right', 1).x).toBeCloseTo(0.06, 9);
    expect(motionEdgePad('pan-right', 1).y).toBe(0);
    expect(motionEdgePad('pan-up', 2).x).toBe(0);
    expect(motionEdgePad('pan-up', 2).y).toBeCloseTo(0.12, 9);
    expect(motionEdgePad('whip-left', 2).x).toBeCloseTo(0.36, 9);
    expect(motionEdgePad('whip-left', 2).y).toBe(0);
    expect(motionEdgePad('earthquake', 1).x).toBeCloseTo(0.024 * 2, 6);
    expect(motionEdgePad('earthquake', 1).y).toBeCloseTo(0.024 * 2, 6);
    /* A zoom-out grows the pad so the shrunk plate still covers the frame. */
    expect(motionEdgePad('wobble', 2).x).toBeCloseTo(0.5 / 0.9 - 0.5, 6);
    /* A zoomed-in clip already covers the canvas, so no fill is needed. */
    expect(motionEdgePad('pan-right', 2, 2).x).toBe(0);
    expect(motionEdgePad('pan-right', 2, 2).y).toBe(0);
    expect(motionEdgePad('wobble', 2, 1.5).x).toBe(0);
    expect(motionEdgePad('wobble', 2, 1.5).y).toBe(0);
    /* An off-centre clip needs more fill on the side it sits away from. */
    expect(motionEdgePad('pan-right', 1, 1, 0.25).x).toBeCloseTo(0.31, 6);
  });

  it('flags exposing motions and maps edge modes to inspector labels', () => {
    expect(motionExposesEdges('pan-right', 1)).toBe(true);
    expect(motionExposesEdges('shake', 1)).toBe(true);
    expect(motionExposesEdges('wobble', 1)).toBe(true);
    expect(motionExposesEdges('zoom-in', 1)).toBe(false);
    expect(motionExposesEdges('pan-right', 0)).toBe(false);
    expect(motionEdgeLabelKey('none')).toBe('inspector.motionEdgeNone');
    expect(motionEdgeLabelKey('mirror')).toBe('inspector.motionEdgeMirror');
    expect(motionEdgeLabelKey('tile')).toBe('inspector.motionEdgeTile');
    expect(motionEdgeLabelKey('stretch')).toBe('inspector.motionEdgeStretch');
  });
});
