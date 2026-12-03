export type Point = { x: number; y: number };

const MIN_SCALE = 0.05;
const MAX_SCALE = 10;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Rotation stays inside (-180, 180] so the inspector never shows 720deg. */
export function wrapDegrees(degrees: number): number {
  const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * The point a text box turns around. A centred line turns on its centre; a left- or right-aligned
 * line turns on that edge, and a running-position line turns on its top or bottom edge.
 */
export function turnOrigin(
  centre: Point,
  size: { width: number; height: number },
  originX: number,
  originY: number,
  rotation: number,
): Point {
  const radians = (rotation * Math.PI) / 180;
  const localX = (0.5 - originX) * size.width;
  const localY = (0.5 - originY) * size.height;
  return {
    x: centre.x - (localX * Math.cos(radians) - localY * Math.sin(radians)),
    y: centre.y - (localX * Math.sin(radians) + localY * Math.cos(radians)),
  };
}

/** Uniform resize from the distance between pointer and turn origin. */
export function scaleFrom(startScale: number, startDistance: number, distance: number): number {
  if (startDistance < 1 || !Number.isFinite(distance)) return startScale;
  return clamp(Math.round(startScale * (distance / startDistance) * 100) / 100, MIN_SCALE, MAX_SCALE);
}

/** Rotate by the change in pointer angle; holding Shift snaps to 15 degree steps. */
export function rotationFrom(startRotation: number, startAngle: number, angle: number, snap: boolean): number {
  const degrees = startRotation + ((angle - startAngle) * 180) / Math.PI;
  if (!Number.isFinite(degrees)) return startRotation;
  const stepped = snap ? Math.round(degrees / 15) * 15 : Math.round(degrees * 10) / 10;
  return wrapDegrees(stepped);
}