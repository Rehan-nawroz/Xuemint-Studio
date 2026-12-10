import { useEffect, useState } from 'react';
import { BrandOrb } from './brand/BrandOrb.js';

/** Long enough now that the orb has done a full turn, short enough not to feel like a wait. */
const HOLD_MS = 1800;
/** Matches the fade in loading.css. */
const FADE_MS = 480;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * The boot screen: the orb is the mark and the spinner. A single arc orbits it
 * while the editor mounts behind the curtain, then the whole thing fades out.
 *
 * The arc is a timer, not a measure of work, so it stays indeterminate — no
 * percentage that would claim progress the screen cannot know about.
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
      <div className="loading-screen__stage">
        <div className="loading-screen__orb">
          <span className="loading-screen__glow" aria-hidden="true" />
          <svg className="loading-screen__ring" viewBox="0 0 176 176" aria-hidden="true">
            <defs>
              <linearGradient id="loading-screen-arc" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#d6336c" stopOpacity="0" />
                <stop offset="55%" stopColor="#d6336c" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#f06a9b" stopOpacity="1" />
              </linearGradient>
            </defs>
            <circle cx="88" cy="88" r="80" fill="none" stroke="rgba(255, 255, 255, 0.07)" strokeWidth="1.5" />
            <circle
              className="loading-screen__arc"
              cx="88"
              cy="88"
              r="80"
              fill="none"
              stroke="url(#loading-screen-arc)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="146 357"
            />
          </svg>
          <BrandOrb size={100} />
        </div>
        <p className="loading-screen__name" aria-hidden="true">
          Xuemint Studio
        </p>
        <p className="loading-screen__hint" aria-hidden="true">
          Opening the cutting room
        </p>
      </div>
      <span className="sr-only" role="status">
        Loading Xuemint Studio
      </span>
      <div className="loading-screen__bar" aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
