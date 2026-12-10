import { useEffect, useState, type CSSProperties } from 'react';
import { BrandOrb } from './brand/BrandOrb.js';

/** Long enough for the mark to assemble and settle, short enough not to feel like a wait. */
const HOLD_MS = 2900;
/** Matches the fade in loading.css. */
const FADE_MS = 480;

const BADGE = '/assets/brand/xuemint-sprite-badge-256.png';
const WORD = 'XUEMINT STUDIO';

/**
 * The orb's glass disc cut into nine petals. Each petal is the full badge
 * clipped to its own slice and opens from a hairline at its bisector out to
 * the full slice, one after another around the circle: the mark blooms open
 * like a lens aperture rather than arriving as debris, so no frame of it ever
 * looks torn. Geometry is fixed at module load so every run opens the same way.
 */
const SHARDS = Array.from({ length: 9 }, (_, index) => {
  const step = 360 / 9;
  const start = index * step - 90;
  const end = start + step;
  const mid = start + step / 2;
  const point = (angle: number, radius: number): string =>
    `${(50 + radius * Math.cos((angle * Math.PI) / 180)).toFixed(1)}% ${(
      50 +
      radius * Math.sin((angle * Math.PI) / 180)
    ).toFixed(1)}%`;
  // Reach past the slice so neighbours overlap and no seam opens at rest.
  const edge = (angle: number): string => point(angle, 86);
  const tip = point(mid, 124);
  // Each blade starts as a hairline on the previous bisector and sweeps open,
  // so the petals read as an aperture turning, not slices appearing.
  const sliver = mid - step;
  return {
    closed: `polygon(50% 50%, ${edge(sliver)}, ${tip}, ${edge(sliver)})`,
    open: `polygon(50% 50%, ${edge(start - 8)}, ${tip}, ${edge(end + 8)})`,
    delay: 570 + index * 32,
  };
});

const LETTERS = Array.from(WORD);

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * The boot screen, cut like a trailer.
 *
 * 01  The finished lockup flashes at a tilt and is gone.
 * 02  Hard cut to paper: one dark sphere lands, a hairline arc trails from it.
 * 03  Back to black, and the disc shatters inward into place.
 * 04  A rose arc snaps around it and starts orbiting.
 * 05  The wordmark rises out of its mask, letter by letter.
 *
 * Beats 01–05 are CSS animations on fixed delays, driven from one timeline in
 * loading.css; the component only holds the screen and then fades it. Reduced
 * motion composes the last frame and skips the theatre.
 */
export function LoadingScreen() {
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);
  const [still, setStill] = useState(prefersReducedMotion);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = (): void => setStill(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    const fade = window.setTimeout(() => setLeaving(true), HOLD_MS);
    const finish = window.setTimeout(() => setDone(true), HOLD_MS + FADE_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(finish);
    };
  }, []);

  if (done) return null;

  return (
    <div
      className={`loading-screen${leaving ? ' loading-screen--leaving' : ''}${still ? ' loading-screen--still' : ''}`}
    >
      {/* 01 — the lockup, tilted, held for a blink. */}
      <div className="loading-screen__intro" aria-hidden="true">
        <div className="loading-screen__intro-lockup">
          <span className="loading-screen__intro-orb" />
          <span className="loading-screen__intro-word">XUEMINT</span>
        </div>
      </div>

      {/* 02 — the inverted beat: one sphere lands on paper. */}
      <div className="loading-screen__paper" aria-hidden="true">
        <div className="loading-screen__paper-stage">
          <span className="loading-screen__paper-ball" />
        </div>
      </div>

      {/* 03–05 — the real mark, assembling under a live canvas. */}
      <div className="loading-screen__stage">
        <div className="loading-screen__orb">
          <span className="loading-screen__glow" aria-hidden="true" />
          <span className="loading-screen__shards" aria-hidden="true">
            {SHARDS.map((shard, index) => (
              <img
                key={index}
                className="loading-screen__shard"
                src={BADGE}
                alt=""
                draggable={false}
                style={
                  {
                    '--petal-closed': shard.closed,
                    '--petal-open': shard.open,
                    animationDelay: `${shard.delay}ms`,
                  } as CSSProperties
                }
              />
            ))}
          </span>
          <BrandOrb size={200} />
          <svg className="loading-screen__ring" viewBox="0 0 176 176" aria-hidden="true">
            <defs>
              <linearGradient id="loading-screen-arc" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#d6336c" stopOpacity="0" />
                <stop offset="55%" stopColor="#d6336c" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#f06a9b" stopOpacity="1" />
              </linearGradient>
            </defs>
            <circle className="loading-screen__track" cx="88" cy="88" r="80" />
            <g className="loading-screen__orbit">
              <circle
                className="loading-screen__arc"
                cx="88"
                cy="88"
                r="80"
                stroke="url(#loading-screen-arc)"
                strokeDasharray="150 353"
              />
            </g>
            <circle className="loading-screen__streak" cx="88" cy="88" r="86" />
            <circle className="loading-screen__streak loading-screen__streak--late" cx="88" cy="88" r="92" />
          </svg>
        </div>
        <p className="loading-screen__name" aria-hidden="true">
          {LETTERS.map((letter, index) =>
            letter === ' ' ? (
              <span key={index} className="loading-screen__space" aria-hidden="true">
                {' '}
              </span>
            ) : (
              <span key={index} className="loading-screen__letter">
                <span style={{ animationDelay: `${1520 + index * 32}ms` }}>{letter}</span>
              </span>
            ),
          )}
        </p>
        <p className="loading-screen__hint" aria-hidden="true">
          Opening the cutting room
        </p>
      </div>

      <span className="sr-only" role="status">
        Loading Xuemint Studio
      </span>
    </div>
  );
}
