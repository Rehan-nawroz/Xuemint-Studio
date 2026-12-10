import { useEffect, useState } from 'react';
import { BrandOrb } from './brand/BrandOrb.js';
import { KineticType } from './KineticType.js';

/** Long enough for the knot to make its point, short enough not to feel like a wait. */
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
 * The boot screen: the Xuemint wordmark dragged around a knot in the brand
 * rose, fading away once the editor behind it has had time to settle.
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
    <div className={`loading-screen${leaving ? ' loading-screen--leaving' : ''}`}>
      <div className="loading-screen__mark">
        <BrandOrb size={96} />
      </div>
      <KineticType
        word="Xuemint Studio"
        color="#d6336c"
        fill="#08090a"
        density={11}
        speed={6}
        distort={8}
        sizePercent={102}
        hoverBoost={0}
        still={still}
      />
      <span className="sr-only" role="status">
        Loading Xuemint Studio
      </span>
      <div className="loading-screen__bar" aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
