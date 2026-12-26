import { z } from 'zod';

/**
 * The complete catalogue of camera-motion primitives supported by both the
 * DOM stage preview and the ffmpeg renderer. Every primitive has an exact
 * closed-form definition shared by `evaluateMotion` (JS) and
 * `motionExpressions` (ffmpeg expr) so preview and export stay frame-for-frame.
 *
 * The 8 legacy IDs (`none`, `zoom-in`, `zoom-out`, `pan-left`, `pan-right`,
 * `pan-up`, `pan-down`, `shake`) keep their original names and semantics.
 */
export const MOTIONS = [
  // Legacy / core 8
  'none',
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
  'pan-up',
  'pan-down',
  'shake',
  // Eased, snap, punch, crash, dolly & rhythmic zooms (13)
  'zoom-in-ease',
  'zoom-out-ease',
  'snap-zoom-in',
  'snap-zoom-out',
  'punch-in',
  'punch-out',
  'crash-zoom',
  'dolly-zoom-in',
  'dolly-zoom-out',
  'breathe',
  'pulse',
  'heartbeat',
  'zoom-bounce',
  // Eased pans & diagonal drifts (8)
  'pan-left-ease',
  'pan-right-ease',
  'pan-up-ease',
  'pan-down-ease',
  'drift-diag-tl',
  'drift-diag-tr',
  'drift-diag-bl',
  'drift-diag-br',
  // Whip pans (4)
  'whip-left',
  'whip-right',
  'whip-up',
  'whip-down',
  // Shakes & impacts (9)
  'handheld',
  'handheld-heavy',
  'camera-bump',
  'bass-hit',
  'impact-slam',
  'earthquake',
  'jitter',
  'shiver',
  'glitch-shake',
  // Tilts, rolls, swings, orbits & swirl (10)
  'dutch-left',
  'dutch-right',
  'roll-cw',
  'roll-ccw',
  'pendulum',
  'sway',
  'wobble',
  'orbit-left',
  'orbit-right',
  'swirl-in',
] as const;

export const MotionSchema = z.enum(MOTIONS);
export type Motion = (typeof MOTIONS)[number];

/**
 * What a moving layer shows when its own picture no longer reaches the edge of the canvas.
 * A camera move that pans, whips or shakes slides the picture off the frame, and a zoom-out
 * pulls it away from every side, so the frame would show the background (black) through the
 * gap. `none` leaves that gap alone; `mirror` reflects the nearest edge back into it, `tile`
 * repeats the picture into it, and `stretch` smears the edge pixels outward. The fill is built
 * from the clip's own picture *before* the move is applied, so the move reveals real picture
 * instead of a colour — the way a compositor pads its plate.
 */
export const MOTION_EDGES = ['none', 'mirror', 'tile', 'stretch'] as const;

export const MotionEdgeSchema = z.enum(MOTION_EDGES);
export type MotionEdge = (typeof MOTION_EDGES)[number];

/** Evaluated camera pose at a single frame. */
export interface MotionPose {
  /** Multiplier on top of the clip's own scale (1 = unchanged). */
  zoom: number;
  /** Horizontal shift in canvas-width fractions. */
  dx: number;
  /** Vertical shift in canvas-height fractions. */
  dy: number;
  /** Additive rotation in degrees (clockwise positive). */
  rotateDeg: number;
}

/** ffmpeg expressions for one clip's camera motion. */
export interface MotionExpressions {
  /** Additive delta on zoom (`scale = iw*(1 + zoom)`), or null if always 0. */
  zoom: string | null;
  /** Canvas-width fraction shift expression, or `'0'`. */
  dx: string;
  /** Canvas-height fraction shift expression, or `'0'`. */
  dy: string;
  /** Additive rotation in degrees expression, or null if always 0. */
  rotateDeg: string | null;
}

const ZERO_POSE: MotionPose = { zoom: 1, dx: 0, dy: 0, rotateDeg: 0 };

function fmt(n: number): string {
  const fixed = Number(n.toFixed(6));
  return Object.is(fixed, -0) ? '0' : String(fixed);
}

/** Safe non-negative clamp for progress in JS. */
function clamp01(p: number): number {
  return Math.min(1, Math.max(0, p));
}

/** Smoothstep ease in/out: `p^2 * (3 - 2p)`. */
function easeInOut(p: number): number {
  return p * p * (3 - 2 * p);
}

/** Cubic ease out: `1 - (1 - p)^3`. */
function easeOut(p: number): number {
  const q = 1 - p;
  return 1 - q * q * q;
}

/** Cubic ease in: `p^3`. */
function easeIn(p: number): number {
  return p * p * p;
}

/** Whether the given motion ever changes rotation. */
export function motionUsesRotate(motion: Motion): boolean {
  switch (motion) {
    case 'handheld':
    case 'handheld-heavy':
    case 'camera-bump':
    case 'impact-slam':
    case 'earthquake':
    case 'glitch-shake':
    case 'dutch-left':
    case 'dutch-right':
    case 'roll-cw':
    case 'roll-ccw':
    case 'pendulum':
    case 'sway':
    case 'wobble':
    case 'swirl-in':
      return true;
    default:
      return false;
  }
}

/** Whether the given motion ever changes zoom. */
export function motionUsesZoom(motion: Motion): boolean {
  switch (motion) {
    case 'zoom-in':
    case 'zoom-out':
    case 'zoom-in-ease':
    case 'zoom-out-ease':
    case 'snap-zoom-in':
    case 'snap-zoom-out':
    case 'punch-in':
    case 'punch-out':
    case 'crash-zoom':
    case 'dolly-zoom-in':
    case 'dolly-zoom-out':
    case 'breathe':
    case 'pulse':
    case 'heartbeat':
    case 'zoom-bounce':
    case 'bass-hit':
    case 'impact-slam':
    case 'glitch-shake':
    case 'wobble':
    case 'orbit-left':
    case 'orbit-right':
    case 'swirl-in':
      return true;
    default:
      return false;
  }
}

/**
 * Static bounds on how far a motion can carry the picture: the largest absolute horizontal and
 * vertical shift (canvas fractions) and the smallest zoom multiplier it ever reaches. The bounds
 * are analytic maxima of the closed forms in `evaluateMotion`, so they hold for every frame
 * without sampling; `packages/schema/test/motion.test.ts` checks them against a dense sweep.
 */
export interface MotionTravel {
  /** Upper bound on `|dx|` as a fraction of the canvas width. */
  dx: number;
  /** Upper bound on `|dy|` as a fraction of the canvas height. */
  dy: number;
  /** Lower bound on the zoom multiplier (1 or below). */
  minZoom: number;
}

const NO_TRAVEL: MotionTravel = { dx: 0, dy: 0, minZoom: 1 };

export function motionTravel(motion: Motion, strength: number): MotionTravel {
  const s = Math.max(0, Number.isFinite(strength) ? strength : 0);
  if (motion === 'none' || s === 0) return NO_TRAVEL;
  /* Sum of the absolute amplitudes on each axis: the oscillations never align perfectly, but a
     bound has to assume they might, or a peak frame would leave a sliver of background. */
  const both = (amount: number): MotionTravel => ({ dx: amount * s, dy: amount * s, minZoom: 1 });
  const across = (amount: number): MotionTravel => ({ dx: amount * s, dy: 0, minZoom: 1 });
  const down = (amount: number): MotionTravel => ({ dx: 0, dy: amount * s, minZoom: 1 });
  switch (motion) {
    case 'pan-left':
    case 'pan-right':
      return across(0.06);
    case 'pan-up':
    case 'pan-down':
      return down(0.06);
    case 'shake':
      return both(0.008 * (1 + 0.6));
    case 'punch-in':
      return { dx: 0, dy: 0, minZoom: 1 - 0.08 * s };
    case 'punch-out':
      return { dx: 0, dy: 0, minZoom: 1 - 0.03 * s };
    case 'crash-zoom':
      return { dx: 0, dy: 0, minZoom: 1 - 0.06 * s };
    case 'zoom-bounce':
      return { dx: 0, dy: 0, minZoom: 1 - 0.07 * s };
    case 'wobble':
      return { dx: 0, dy: 0, minZoom: 1 - 0.05 * s };
    case 'pan-left-ease':
    case 'pan-right-ease':
      return across(0.08);
    case 'pan-up-ease':
    case 'pan-down-ease':
      return down(0.08);
    case 'drift-diag-tl':
    case 'drift-diag-tr':
    case 'drift-diag-bl':
    case 'drift-diag-br':
      return { dx: 0.06 * s, dy: 0.045 * s, minZoom: 1 };
    case 'whip-left':
    case 'whip-right':
      return across(0.18);
    case 'whip-up':
    case 'whip-down':
      return down(0.18);
    case 'handheld':
      return both(0.008 * (1 + 0.55 + 0.25));
    case 'handheld-heavy':
      return both(0.016 * (1 + 0.6 + 0.35));
    case 'camera-bump':
      return { dx: 0.028 * s, dy: 0.032 * s, minZoom: 1 };
    case 'bass-hit':
      return both(0.022);
    case 'impact-slam':
      return { dx: 0.018 * s, dy: 0.042 * s, minZoom: 1 };
    case 'earthquake':
      return both(0.024 * (1 + 0.65 + 0.35));
    case 'jitter':
      return both(0.014 * (1 + 0.5));
    case 'shiver':
      return { dx: 0.016 * s, dy: 0.004 * s, minZoom: 1 };
    case 'glitch-shake':
      return { dx: 0.03 * s, dy: 0.016 * s, minZoom: 1 };
    case 'sway':
      return { dx: 0.025 * s, dy: 0.008 * s, minZoom: 1 };
    case 'orbit-left':
    case 'orbit-right':
      return { dx: 0.032 * s, dy: 0.024 * s, minZoom: 1 };
    default:
      /* Zooms, rolls, tilts and swirls only grow the picture and turn it on its centre; the
         renderer already auto-covers the corners of a rotating frame. */
      return NO_TRAVEL;
  }
}

/**
 * How far a clip's edges have to be extended, as fractions of the canvas, so that the motion
 * never uncovers the frame. Returned per axis because a shift and a zoom-out pull different
 * amounts from each side; both are symmetric around the picture's own centre.
 *
 * A picture smaller than the canvas (`scale < 1`) sits inside the frame on purpose — a moving
 * picture-in-picture card is meant to reveal whatever is behind it — so it asks for no fill.
 */
export function motionEdgePad(
  motion: Motion,
  strength: number,
  scale = 1,
  x = 0.5,
  y = 0.5,
): { x: number; y: number } {
  if (!Number.isFinite(scale) || scale < 1 - 1e-6) return { x: 0, y: 0 };
  const travel = motionTravel(motion, strength);
  if (travel.dx === 0 && travel.dy === 0 && travel.minZoom >= 1) return { x: 0, y: 0 };
  /* The per-frame zoom shrinks the plate too, so a pad of `p` canvas fractions only reaches
     `p*f` once the zoom is applied: the axis needs `p >= reach/f - scale/2`. */
  const zoom = Math.min(1, Math.max(0.2, travel.minZoom));
  const cap = (value: number): number => Math.min(0.5, Math.max(0, value));
  const axis = (shift: number, centre: number): number => {
    const middle = Number.isFinite(centre) ? Math.min(1, Math.max(0, centre)) : 0.5;
    const reach = Math.max(middle, 1 - middle) + Math.max(0, shift);
    return cap(reach / zoom - scale / 2);
  };
  return { x: axis(travel.dx, x), y: axis(travel.dy, y) };
}

/** Whether this motion can uncover the canvas edge at all, so the inspector can hint at it. */
export function motionExposesEdges(motion: Motion, strength: number): boolean {
  const travel = motionTravel(motion, strength);
  return travel.dx > 0 || travel.dy > 0 || travel.minZoom < 1;
}

/** Names of the edge fill modes, for the renderer and the inspector's select. */
export function motionEdgeLabelKey(edge: MotionEdge): string {
  switch (edge) {
    case 'mirror':
      return 'inspector.motionEdgeMirror';
    case 'tile':
      return 'inspector.motionEdgeTile';
    case 'stretch':
      return 'inspector.motionEdgeStretch';
    default:
      return 'inspector.motionEdgeNone';
  }
}

/** Upper bound on absolute rotation angle (degrees) for bounding-box sizing. */
export function motionMaxAngle(motion: Motion, strength: number): number {
  const s = Math.max(0, strength);
  if (s === 0) return 0;
  switch (motion) {
    case 'handheld':
      return 1.2 * s;
    case 'handheld-heavy':
      return 2.6 * s;
    case 'camera-bump':
      return 2.0 * s;
    case 'impact-slam':
      return 2.5 * s;
    case 'earthquake':
      return 1.6 * s;
    case 'glitch-shake':
      return 2.4 * s;
    case 'dutch-left':
    case 'dutch-right':
      return 6 * s;
    case 'roll-cw':
    case 'roll-ccw':
      return 18 * s;
    case 'pendulum':
      return 5 * s;
    case 'sway':
      return 2.8 * s;
    case 'wobble':
      return 5.5 * s;
    case 'swirl-in':
      return 12 * s;
    default:
      return 0;
  }
}

/**
 * Uniform scale that keeps a `width`×`height` frame covered when it is rotated by `angleDeg`
 * and shifted by `dx`/`dy` (fractions of the canvas width/height). A rotated rectangle no longer
 * reaches the corners of its original box, so a centred frame needs
 * `|cos a| + max(w/h, h/w)·|sin a|`; a shifted frame needs extra scale to reach the far edge on
 * the side it moved away from. The value is 1 at multiples of 180° with no shift.
 */
export function rotationCoverScale(
  angleDeg: number,
  width: number,
  height: number,
  dx = 0,
  dy = 0,
): number {
  if (
    !Number.isFinite(angleDeg) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    width <= 0 ||
    height <= 0
  ) {
    return 1;
  }
  const radians = ((((angleDeg % 360) + 360) % 360) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const absCos = Math.abs(cos);
  const absSin = Math.abs(sin);
  const ratio = height / width;
  const inverse = width / height;
  /* Canvas corners in the rotated frame's local axes; translation shifts the canvas centre
     relative to the rotating source centre. */
  const acrossX = absCos + ratio * absSin + 2 * Math.abs(dx * cos + dy * ratio * sin);
  const acrossY = absCos + inverse * absSin + 2 * Math.abs(dx * inverse * sin - dy * cos);
  const cover = Math.max(acrossX, acrossY);
  return Number.isFinite(cover) && cover > 1 ? cover : 1;
}

/** ffmpeg expression for `rotationCoverScale`; `angleDegExpr` is an angle in degrees. */
export function rotationCoverExpr(
  angleDegExpr: string,
  width: number,
  height: number,
  dxExpr = '0',
  dyExpr = '0',
): string {
  const ratio = width > 0 && height > 0 ? height / width : 1;
  const inverse = width > 0 && height > 0 ? width / height : 1;
  const radians = `((${angleDegExpr})*PI/180)`;
  const cos = `cos(${radians})`;
  const sin = `sin(${radians})`;
  const absCos = `abs(${cos})`;
  const absSin = `abs(${sin})`;
  /* Most rotation motions (swirl/roll/dutch/swing) do not translate; keep their graph short. */
  if (dxExpr === '0' && dyExpr === '0') {
    const aspect = Math.max(ratio, inverse);
    return `(${absCos}+${fmt(aspect)}*${absSin})`;
  }
  const acrossX = `${absCos}+${fmt(ratio)}*${absSin}+2*abs((${dxExpr})*${cos}+(${dyExpr})*${fmt(ratio)}*${sin})`;
  const acrossY = `${absCos}+${fmt(inverse)}*${absSin}+2*abs((${dxExpr})*${fmt(inverse)}*${sin}-(${dyExpr})*${cos})`;
  return `max(${acrossX},${acrossY})`;
}

/**
 * Extra zoom a rotation motion needs so its rotated, shifted frame still covers what it did
 * before rotating. `zoom` is the motion zoom multiplier (1 = no zoom), `scale` is the clip's
 * live scale relative to the canvas (keyframed scale or base `clip.scale`) and `dx`/`dy` are the
 * motion shifts. A full-canvas clip (`scale >= 1`) grows just enough to keep the whole canvas
 * covered; a smaller picture-in-picture clip keeps its footprint and never jumps to full canvas.
 * Returns 1 when the existing zoom/scale already covers the motion.
 */
export function rotationCoverZoom(
  angleDeg: number,
  width: number,
  height: number,
  zoom: number,
  scale: number,
  dx = 0,
  dy = 0,
): number {
  const own = rotationCoverScale(angleDeg, width, height);
  const target = scale >= 1 ? rotationCoverScale(angleDeg, width, height, dx, dy) : scale * own;
  const current = Math.max(1e-9, scale) * Math.max(1e-9, zoom);
  const factor = target / current;
  return Number.isFinite(factor) && factor > 1 ? factor : 1;
}

/** ffmpeg expression for `rotationCoverZoom`; `zoomExpr` is the multiplier, not the delta. */
export function rotationCoverZoomExpr(
  angleDegExpr: string,
  width: number,
  height: number,
  zoomExpr: string,
  scaleExpr: string,
  dxExpr = '0',
  dyExpr = '0',
): string {
  const own = rotationCoverExpr(angleDegExpr, width, height);
  const canvas = rotationCoverExpr(angleDegExpr, width, height, dxExpr, dyExpr);
  return `max(1,if(gte((${scaleExpr}),1),${canvas}/((${zoomExpr})*(${scaleExpr})),${own}/(${zoomExpr})))`;
}

/**
 * Evaluate a camera motion in JS at normalised clip progress `p` (0..1) and
 * film timestamp `time` (seconds). Always matches `motionExpressions`.
 */
export function evaluateMotion(
  motion: Motion,
  strength: number,
  rawProgress: number,
  time: number,
): MotionPose {
  const s = strength;
  if (motion === 'none' || s === 0) return ZERO_POSE;
  const p = clamp01(rawProgress);
  const t = time;
  const eio = easeInOut(p);
  const eo = easeOut(p);
  const ei = easeIn(p);

  switch (motion) {
    // --- Legacy 8 ---
    case 'zoom-in':
      return { zoom: 1 + 0.1 * s * p, dx: 0, dy: 0, rotateDeg: 0 };
    case 'zoom-out':
      return { zoom: 1 + 0.1 * s * (1 - p), dx: 0, dy: 0, rotateDeg: 0 };
    case 'pan-left':
      return { zoom: 1, dx: -0.06 * s * p, dy: 0, rotateDeg: 0 };
    case 'pan-right':
      return { zoom: 1, dx: 0.06 * s * p, dy: 0, rotateDeg: 0 };
    case 'pan-up':
      return { zoom: 1, dx: 0, dy: -0.06 * s * p, rotateDeg: 0 };
    case 'pan-down':
      return { zoom: 1, dx: 0, dy: 0.06 * s * p, rotateDeg: 0 };
    case 'shake': {
      const a = 0.008 * s;
      return {
        zoom: 1,
        dx: a * (Math.sin(t * 7.3) + 0.6 * Math.sin(t * 13.7)),
        dy: a * (Math.cos(t * 8.1) + 0.6 * Math.sin(t * 11.3)),
        rotateDeg: 0,
      };
    }

    // --- Zooms ---
    case 'zoom-in-ease':
      return { zoom: 1 + 0.12 * s * eio, dx: 0, dy: 0, rotateDeg: 0 };
    case 'zoom-out-ease':
      return { zoom: 1 + 0.12 * s * (1 - eio), dx: 0, dy: 0, rotateDeg: 0 };
    case 'snap-zoom-in':
      return { zoom: 1 + 0.16 * s * (1 - Math.exp(-8 * p)), dx: 0, dy: 0, rotateDeg: 0 };
    case 'snap-zoom-out':
      return { zoom: 1 + 0.16 * s * Math.exp(-8 * p), dx: 0, dy: 0, rotateDeg: 0 };
    case 'punch-in':
      return {
        zoom: 1 + s * (0.14 * (1 - Math.exp(-9 * p)) + 0.08 * Math.exp(-5 * p) * Math.sin(p * 10)),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };
    case 'punch-out':
      return {
        zoom: 1 + s * (0.2 * Math.exp(-7 * p) - 0.03 * Math.exp(-4 * p) * Math.sin(p * 10)),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };
    case 'crash-zoom':
      return {
        zoom: 1 + s * (0.26 * (1 - Math.exp(-12 * p)) + 0.06 * Math.exp(-6 * p) * Math.sin(p * 16)),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };
    case 'dolly-zoom-in':
      return { zoom: 1 + 0.18 * s * ei, dx: 0, dy: 0, rotateDeg: 0 };
    case 'dolly-zoom-out':
      return { zoom: 1 + 0.18 * s * (1 - ei), dx: 0, dy: 0, rotateDeg: 0 };
    case 'breathe':
      return { zoom: 1 + 0.055 * s * (0.5 - 0.5 * Math.cos(t * 1.4)), dx: 0, dy: 0, rotateDeg: 0 };
    case 'pulse':
      return {
        zoom: 1 + 0.075 * s * Math.pow(0.5 + 0.5 * Math.sin(t * 6.283185), 2),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };
    case 'heartbeat':
      return {
        zoom:
          1 +
          0.07 *
            s *
            (Math.pow(0.5 + 0.5 * Math.sin(t * 6.283185), 6) +
              0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 6.283185 - 0.9), 8)),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };
    case 'zoom-bounce':
      return {
        zoom: 1 + s * (0.14 * eo + 0.07 * Math.exp(-4.5 * p) * Math.sin(p * 14)),
        dx: 0,
        dy: 0,
        rotateDeg: 0,
      };

    // --- Eased pans & diagonals ---
    case 'pan-left-ease':
      return { zoom: 1, dx: -0.08 * s * eio, dy: 0, rotateDeg: 0 };
    case 'pan-right-ease':
      return { zoom: 1, dx: 0.08 * s * eio, dy: 0, rotateDeg: 0 };
    case 'pan-up-ease':
      return { zoom: 1, dx: 0, dy: -0.08 * s * eio, rotateDeg: 0 };
    case 'pan-down-ease':
      return { zoom: 1, dx: 0, dy: 0.08 * s * eio, rotateDeg: 0 };
    case 'drift-diag-tl':
      return { zoom: 1, dx: -0.06 * s * eio, dy: -0.045 * s * eio, rotateDeg: 0 };
    case 'drift-diag-tr':
      return { zoom: 1, dx: 0.06 * s * eio, dy: -0.045 * s * eio, rotateDeg: 0 };
    case 'drift-diag-bl':
      return { zoom: 1, dx: -0.06 * s * eio, dy: 0.045 * s * eio, rotateDeg: 0 };
    case 'drift-diag-br':
      return { zoom: 1, dx: 0.06 * s * eio, dy: 0.045 * s * eio, rotateDeg: 0 };

    // --- Whip pans ---
    case 'whip-left':
      return { zoom: 1, dx: -0.18 * s * Math.exp(-7 * p), dy: 0, rotateDeg: 0 };
    case 'whip-right':
      return { zoom: 1, dx: 0.18 * s * Math.exp(-7 * p), dy: 0, rotateDeg: 0 };
    case 'whip-up':
      return { zoom: 1, dx: 0, dy: -0.18 * s * Math.exp(-7 * p), rotateDeg: 0 };
    case 'whip-down':
      return { zoom: 1, dx: 0, dy: 0.18 * s * Math.exp(-7 * p), rotateDeg: 0 };

    // --- Shakes & impacts ---
    case 'handheld':
      return {
        zoom: 1,
        dx: 0.008 * s * (Math.sin(t * 2.1) + 0.55 * Math.sin(t * 4.7) + 0.25 * Math.sin(t * 9.3)),
        dy: 0.008 * s * (Math.cos(t * 1.9) + 0.55 * Math.sin(t * 5.3) + 0.25 * Math.cos(t * 8.9)),
        rotateDeg: 0.6 * s * (Math.sin(t * 1.7) + 0.4 * Math.sin(t * 3.9)),
      };
    case 'handheld-heavy':
      return {
        zoom: 1,
        dx: 0.016 * s * (Math.sin(t * 2.8) + 0.6 * Math.sin(t * 6.3) + 0.35 * Math.sin(t * 12.1)),
        dy: 0.016 * s * (Math.cos(t * 2.5) + 0.6 * Math.sin(t * 5.9) + 0.35 * Math.cos(t * 11.7)),
        rotateDeg: 1.4 * s * (Math.sin(t * 2.2) + 0.45 * Math.sin(t * 4.8)),
      };
    case 'camera-bump': {
      const env = Math.exp(-8 * p);
      return {
        zoom: 1,
        dx: 0.028 * s * env * Math.sin(t * 28),
        dy: 0.032 * s * env * Math.cos(t * 23),
        rotateDeg: 1.8 * s * env * Math.sin(t * 19),
      };
    }
    case 'bass-hit': {
      const env = Math.exp(-7 * p);
      return {
        zoom: 1 + 0.14 * s * env,
        dx: 0.022 * s * env * Math.sin(t * 37),
        dy: 0.022 * s * env * Math.cos(t * 31),
        rotateDeg: 0,
      };
    }
    case 'impact-slam': {
      const env = Math.exp(-9 * p);
      return {
        zoom: 1 + 0.24 * s * env,
        dx: 0.018 * s * env * Math.sin(t * 43),
        dy: 0.042 * s * env * Math.cos(t * 35),
        rotateDeg: 2.2 * s * env * Math.sin(t * 29),
      };
    }
    case 'earthquake':
      return {
        zoom: 1,
        dx: 0.024 * s * (Math.sin(t * 23) + 0.65 * Math.sin(t * 41) + 0.35 * Math.cos(t * 67)),
        dy: 0.024 * s * (Math.cos(t * 29) + 0.65 * Math.sin(t * 47) + 0.35 * Math.sin(t * 71)),
        rotateDeg: 1.1 * s * Math.sin(t * 17),
      };
    case 'jitter':
      return {
        zoom: 1,
        dx: 0.014 * s * (Math.sin(t * 43) + 0.5 * Math.cos(t * 79)),
        dy: 0.014 * s * (Math.cos(t * 47) + 0.5 * Math.sin(t * 83)),
        rotateDeg: 0,
      };
    case 'shiver':
      return {
        zoom: 1,
        dx: 0.016 * s * Math.sin(t * 58),
        dy: 0.004 * s * Math.cos(t * 49),
        rotateDeg: 0,
      };
    case 'glitch-shake':
      return {
        zoom: 1 + 0.06 * s * Math.abs(Math.sin(t * 31)),
        dx: 0.03 * s * Math.sin(t * 53) * Math.cos(t * 17),
        dy: 0.016 * s * Math.cos(t * 61) * Math.sin(t * 19),
        rotateDeg: 2.0 * s * Math.sin(t * 41) * Math.cos(t * 13),
      };

    // --- Tilts, rolls, swings, orbits & swirl ---
    case 'dutch-left':
      return { zoom: 1, dx: 0, dy: 0, rotateDeg: -6 * s * eio };
    case 'dutch-right':
      return { zoom: 1, dx: 0, dy: 0, rotateDeg: 6 * s * eio };
    case 'roll-cw':
      return { zoom: 1, dx: 0, dy: 0, rotateDeg: 18 * s * p };
    case 'roll-ccw':
      return { zoom: 1, dx: 0, dy: 0, rotateDeg: -18 * s * p };
    case 'pendulum':
      return { zoom: 1, dx: 0, dy: 0, rotateDeg: 5 * s * Math.sin(t * 2.2) };
    case 'sway':
      return {
        zoom: 1,
        dx: 0.025 * s * Math.sin(t * 1.6),
        dy: 0.008 * s * Math.cos(t * 3.2),
        rotateDeg: 2.5 * s * Math.sin(t * 1.6),
      };
    case 'wobble': {
      const env = Math.exp(-3.5 * p);
      return {
        zoom: 1 + 0.05 * s * env * Math.cos(p * 16),
        dx: 0,
        dy: 0,
        rotateDeg: 5.5 * s * env * Math.sin(p * 16),
      };
    }
    case 'orbit-left':
      return {
        zoom: 1 + 0.06 * s,
        dx: 0.032 * s * Math.cos(t * 1.8),
        dy: 0.024 * s * Math.sin(t * 1.8),
        rotateDeg: 0,
      };
    case 'orbit-right':
      return {
        zoom: 1 + 0.06 * s,
        dx: 0.032 * s * Math.cos(-t * 1.8),
        dy: 0.024 * s * Math.sin(-t * 1.8),
        rotateDeg: 0,
      };
    case 'swirl-in':
      return {
        zoom: 1 + 0.16 * s * eio,
        dx: 0,
        dy: 0,
        rotateDeg: 12 * s * eio,
      };
  }
}

/**
 * Produce ffmpeg expressions matching `evaluateMotion` for a clip starting at
 * `start` seconds with timeline span `span` seconds. Uses only basic math and
 * `pow/sin/cos/exp/min/max/abs` so ffmpeg's expression evaluator handles every
 * primitive identically.
 */
export function motionExpressions(
  motion: Motion,
  strength: number,
  start: number,
  span: number,
  timeOffset = 0,
): MotionExpressions {
  const s = strength;
  if (motion === 'none' || s === 0) {
    return { zoom: null, dx: '0', dy: '0', rotateDeg: null };
  }
  const safeSpan = Math.max(span, 0.01);
  /* `t` in the graph is window-relative; absolute motions (shake, pulse) read film time instead. */
  const T = timeOffset === 0 ? 't' : `(t+${fmt(timeOffset)})`;
  const p = `min(max((${T}-${fmt(start)})/${fmt(safeSpan)},0),1)`;
  const eio = `((${p})*(${p})*(3-2*(${p})))`;
  const eo = `(1-pow(1-(${p}),3))`;
  const ei = `pow(${p},3)`;

  switch (motion) {
    // --- Legacy 8 ---
    case 'zoom-in':
      return { zoom: `${fmt(0.1 * s)}*${p}`, dx: '0', dy: '0', rotateDeg: null };
    case 'zoom-out':
      return { zoom: `${fmt(0.1 * s)}*(1-${p})`, dx: '0', dy: '0', rotateDeg: null };
    case 'pan-left':
      return { zoom: null, dx: `-${fmt(0.06 * s)}*${p}`, dy: '0', rotateDeg: null };
    case 'pan-right':
      return { zoom: null, dx: `${fmt(0.06 * s)}*${p}`, dy: '0', rotateDeg: null };
    case 'pan-up':
      return { zoom: null, dx: '0', dy: `-${fmt(0.06 * s)}*${p}`, rotateDeg: null };
    case 'pan-down':
      return { zoom: null, dx: '0', dy: `${fmt(0.06 * s)}*${p}`, rotateDeg: null };
    case 'shake': {
      const a = fmt(0.008 * s);
      return {
        zoom: null,
        dx: `${a}*(sin(${T}*7.3)+0.6*sin(${T}*13.7))`,
        dy: `${a}*(cos(${T}*8.1)+0.6*sin(${T}*11.3))`,
        rotateDeg: null,
      };
    }

    // --- Zooms ---
    case 'zoom-in-ease':
      return { zoom: `${fmt(0.12 * s)}*${eio}`, dx: '0', dy: '0', rotateDeg: null };
    case 'zoom-out-ease':
      return { zoom: `${fmt(0.12 * s)}*(1-${eio})`, dx: '0', dy: '0', rotateDeg: null };
    case 'snap-zoom-in':
      return { zoom: `${fmt(0.16 * s)}*(1-exp(-8*${p}))`, dx: '0', dy: '0', rotateDeg: null };
    case 'snap-zoom-out':
      return { zoom: `${fmt(0.16 * s)}*exp(-8*${p})`, dx: '0', dy: '0', rotateDeg: null };
    case 'punch-in':
      return {
        zoom: `${fmt(s)}*(0.14*(1-exp(-9*${p}))+0.08*exp(-5*${p})*sin(${p}*10))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'punch-out':
      return {
        zoom: `${fmt(s)}*(0.2*exp(-7*${p})-0.03*exp(-4*${p})*sin(${p}*10))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'crash-zoom':
      return {
        zoom: `${fmt(s)}*(0.26*(1-exp(-12*${p}))+0.06*exp(-6*${p})*sin(${p}*16))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'dolly-zoom-in':
      return { zoom: `${fmt(0.18 * s)}*${ei}`, dx: '0', dy: '0', rotateDeg: null };
    case 'dolly-zoom-out':
      return { zoom: `${fmt(0.18 * s)}*(1-${ei})`, dx: '0', dy: '0', rotateDeg: null };
    case 'breathe':
      return {
        zoom: `${fmt(0.055 * s)}*(0.5-0.5*cos(${T}*1.4))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'pulse':
      return {
        zoom: `${fmt(0.075 * s)}*pow(0.5+0.5*sin(${T}*6.283185),2)`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'heartbeat':
      return {
        zoom: `${fmt(0.07 * s)}*(pow(0.5+0.5*sin(${T}*6.283185),6)+0.65*pow(0.5+0.5*sin(${T}*6.283185-0.9),8))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };
    case 'zoom-bounce':
      return {
        zoom: `${fmt(s)}*(0.14*${eo}+0.07*exp(-4.5*${p})*sin(${p}*14))`,
        dx: '0',
        dy: '0',
        rotateDeg: null,
      };

    // --- Eased pans & diagonals ---
    case 'pan-left-ease':
      return { zoom: null, dx: `-${fmt(0.08 * s)}*${eio}`, dy: '0', rotateDeg: null };
    case 'pan-right-ease':
      return { zoom: null, dx: `${fmt(0.08 * s)}*${eio}`, dy: '0', rotateDeg: null };
    case 'pan-up-ease':
      return { zoom: null, dx: '0', dy: `-${fmt(0.08 * s)}*${eio}`, rotateDeg: null };
    case 'pan-down-ease':
      return { zoom: null, dx: '0', dy: `${fmt(0.08 * s)}*${eio}`, rotateDeg: null };
    case 'drift-diag-tl':
      return { zoom: null, dx: `-${fmt(0.06 * s)}*${eio}`, dy: `-${fmt(0.045 * s)}*${eio}`, rotateDeg: null };
    case 'drift-diag-tr':
      return { zoom: null, dx: `${fmt(0.06 * s)}*${eio}`, dy: `-${fmt(0.045 * s)}*${eio}`, rotateDeg: null };
    case 'drift-diag-bl':
      return { zoom: null, dx: `-${fmt(0.06 * s)}*${eio}`, dy: `${fmt(0.045 * s)}*${eio}`, rotateDeg: null };
    case 'drift-diag-br':
      return { zoom: null, dx: `${fmt(0.06 * s)}*${eio}`, dy: `${fmt(0.045 * s)}*${eio}`, rotateDeg: null };

    // --- Whip pans ---
    case 'whip-left':
      return { zoom: null, dx: `-${fmt(0.18 * s)}*exp(-7*${p})`, dy: '0', rotateDeg: null };
    case 'whip-right':
      return { zoom: null, dx: `${fmt(0.18 * s)}*exp(-7*${p})`, dy: '0', rotateDeg: null };
    case 'whip-up':
      return { zoom: null, dx: '0', dy: `-${fmt(0.18 * s)}*exp(-7*${p})`, rotateDeg: null };
    case 'whip-down':
      return { zoom: null, dx: '0', dy: `${fmt(0.18 * s)}*exp(-7*${p})`, rotateDeg: null };

    // --- Shakes & impacts ---
    case 'handheld':
      return {
        zoom: null,
        dx: `${fmt(0.008 * s)}*(sin(${T}*2.1)+0.55*sin(${T}*4.7)+0.25*sin(${T}*9.3))`,
        dy: `${fmt(0.008 * s)}*(cos(${T}*1.9)+0.55*sin(${T}*5.3)+0.25*cos(${T}*8.9))`,
        rotateDeg: `${fmt(0.6 * s)}*(sin(${T}*1.7)+0.4*sin(${T}*3.9))`,
      };
    case 'handheld-heavy':
      return {
        zoom: null,
        dx: `${fmt(0.016 * s)}*(sin(${T}*2.8)+0.6*sin(${T}*6.3)+0.35*sin(${T}*12.1))`,
        dy: `${fmt(0.016 * s)}*(cos(${T}*2.5)+0.6*sin(${T}*5.9)+0.35*cos(${T}*11.7))`,
        rotateDeg: `${fmt(1.4 * s)}*(sin(${T}*2.2)+0.45*sin(${T}*4.8))`,
      };
    case 'camera-bump':
      return {
        zoom: null,
        dx: `${fmt(0.028 * s)}*exp(-8*${p})*sin(${T}*28)`,
        dy: `${fmt(0.032 * s)}*exp(-8*${p})*cos(${T}*23)`,
        rotateDeg: `${fmt(1.8 * s)}*exp(-8*${p})*sin(${T}*19)`,
      };
    case 'bass-hit':
      return {
        zoom: `${fmt(0.14 * s)}*exp(-7*${p})`,
        dx: `${fmt(0.022 * s)}*exp(-7*${p})*sin(${T}*37)`,
        dy: `${fmt(0.022 * s)}*exp(-7*${p})*cos(${T}*31)`,
        rotateDeg: null,
      };
    case 'impact-slam':
      return {
        zoom: `${fmt(0.24 * s)}*exp(-9*${p})`,
        dx: `${fmt(0.018 * s)}*exp(-9*${p})*sin(${T}*43)`,
        dy: `${fmt(0.042 * s)}*exp(-9*${p})*cos(${T}*35)`,
        rotateDeg: `${fmt(2.2 * s)}*exp(-9*${p})*sin(${T}*29)`,
      };
    case 'earthquake':
      return {
        zoom: null,
        dx: `${fmt(0.024 * s)}*(sin(${T}*23)+0.65*sin(${T}*41)+0.35*cos(${T}*67))`,
        dy: `${fmt(0.024 * s)}*(cos(${T}*29)+0.65*sin(${T}*47)+0.35*sin(${T}*71))`,
        rotateDeg: `${fmt(1.1 * s)}*sin(${T}*17)`,
      };
    case 'jitter':
      return {
        zoom: null,
        dx: `${fmt(0.014 * s)}*(sin(${T}*43)+0.5*cos(${T}*79))`,
        dy: `${fmt(0.014 * s)}*(cos(${T}*47)+0.5*sin(${T}*83))`,
        rotateDeg: null,
      };
    case 'shiver':
      return {
        zoom: null,
        dx: `${fmt(0.016 * s)}*sin(${T}*58)`,
        dy: `${fmt(0.004 * s)}*cos(${T}*49)`,
        rotateDeg: null,
      };
    case 'glitch-shake':
      return {
        zoom: `${fmt(0.06 * s)}*abs(sin(${T}*31))`,
        dx: `${fmt(0.03 * s)}*sin(${T}*53)*cos(${T}*17)`,
        dy: `${fmt(0.016 * s)}*cos(${T}*61)*sin(${T}*19)`,
        rotateDeg: `${fmt(2.0 * s)}*sin(${T}*41)*cos(${T}*13)`,
      };

    // --- Tilts, rolls, swings, orbits & swirl ---
    case 'dutch-left':
      return { zoom: null, dx: '0', dy: '0', rotateDeg: `-${fmt(6 * s)}*${eio}` };
    case 'dutch-right':
      return { zoom: null, dx: '0', dy: '0', rotateDeg: `${fmt(6 * s)}*${eio}` };
    case 'roll-cw':
      return { zoom: null, dx: '0', dy: '0', rotateDeg: `${fmt(18 * s)}*${p}` };
    case 'roll-ccw':
      return { zoom: null, dx: '0', dy: '0', rotateDeg: `-${fmt(18 * s)}*${p}` };
    case 'pendulum':
      return { zoom: null, dx: '0', dy: '0', rotateDeg: `${fmt(5 * s)}*sin(${T}*2.2)` };
    case 'sway':
      return {
        zoom: null,
        dx: `${fmt(0.025 * s)}*sin(${T}*1.6)`,
        dy: `${fmt(0.008 * s)}*cos(${T}*3.2)`,
        rotateDeg: `${fmt(2.5 * s)}*sin(${T}*1.6)`,
      };
    case 'wobble':
      return {
        zoom: `${fmt(0.05 * s)}*exp(-3.5*${p})*cos(${p}*16)`,
        dx: '0',
        dy: '0',
        rotateDeg: `${fmt(5.5 * s)}*exp(-3.5*${p})*sin(${p}*16)`,
      };
    case 'orbit-left':
      return {
        zoom: fmt(0.06 * s),
        dx: `${fmt(0.032 * s)}*cos(${T}*1.8)`,
        dy: `${fmt(0.024 * s)}*sin(${T}*1.8)`,
        rotateDeg: null,
      };
    case 'orbit-right':
      return {
        zoom: fmt(0.06 * s),
        dx: `${fmt(0.032 * s)}*cos(-${T}*1.8)`,
        dy: `${fmt(0.024 * s)}*sin(-${T}*1.8)`,
        rotateDeg: null,
      };
    case 'swirl-in':
      return {
        zoom: `${fmt(0.16 * s)}*${eio}`,
        dx: '0',
        dy: '0',
        rotateDeg: `${fmt(12 * s)}*${eio}`,
      };
  }
}
