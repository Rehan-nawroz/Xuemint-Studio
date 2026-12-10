// Text Morph — Originkit

import { useId, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

// Same presets the Originkit component accepts from Framer, mapped onto CSS
// timing functions. A four-number array is treated as a cubic-bezier.
const EASES: Record<string, string> = {
  linear: 'linear',
  easeIn: 'ease-in',
  easeOut: 'ease-out',
  easeInOut: 'ease-in-out',
  circIn: 'cubic-bezier(0.6, 0.04, 0.98, 0.335)',
  circOut: 'cubic-bezier(0.075, 0.82, 0.165, 1)',
  circInOut: 'cubic-bezier(0.785, 0.135, 0.15, 0.86)',
  backIn: 'cubic-bezier(0.6, -0.28, 0.735, 0.045)',
  backOut: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)',
  backInOut: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
};

function easeToCss(ease: string | [number, number, number, number]): string {
  if (Array.isArray(ease)) return `cubic-bezier(${ease.join(',')})`;
  return EASES[ease] ?? 'ease-in-out';
}

/**
 * A word that melts from one value to the next in place. Each word blurs out and
 * scales away while the next blurs in, and the overlaps are run through a goo
 * filter so the two silhouettes merge instead of cross-fading.
 *
 * The sentence around it never moves: a hidden copy of the longest word holds
 * the slot open, and every word is absolutely centred over it. Only one word is
 * announced, since the rest are visual duplicates of the same slot; the first
 * word is the one readers hear.
 *
 * Based on Text Morph by Originkit.
 */
export function MorphText({
  words,
  morph = 0.9,
  hold = 1.7,
  ease = 'easeInOut',
}: {
  /** The words to cycle through. The first one is the readable default. */
  words: string[];
  /** Seconds one word takes to morph into the next. */
  morph?: number;
  /** Seconds a word rests fully visible before it starts to morph. */
  hold?: number;
  /** Timing function preset, or a cubic-bezier control-point array. */
  ease?: string | [number, number, number, number];
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const filterId = `morph-goo-${uid}`;
  const animName = `morph-rot-${uid}`;

  const morphSeconds = Math.max(0.1, morph);
  const holdSeconds = Math.max(0, hold);

  // Each word owns a slot of morph + hold. A word's animation spans the whole
  // loop but starts one slot later than the word before it, so its exit
  // overlaps the next word's entrance.
  const slot = morphSeconds + holdSeconds;
  const cycle = slot * Math.max(1, words.length);
  const pct = (seconds: number) => Math.min(100, (seconds / cycle) * 100).toFixed(4);
  const morphIn = pct(morphSeconds);
  const holdEnd = pct(morphSeconds + holdSeconds);
  const morphOut = pct(2 * morphSeconds + holdSeconds);

  const longest = words.reduce((acc, word) => (word.length > acc.length ? word : acc), '');
  const timing = easeToCss(ease);

  return (
    <span
      className="morph-text"
      style={{ '--morph-filter': `url(#${filterId})` } as CSSProperties}
    >
      {/* The keyframes go to <head>: a <style> inside the heading would leak
          its rules into the heading's text and accessible name. */}
      {typeof document === 'undefined'
        ? null
        : createPortal(
            <style>{`
@keyframes ${animName} {
  0% {
    opacity: 0;
    filter: blur(var(--morph-blur));
    transform: translate(-50%, -50%) scale(0.8);
  }
  ${morphIn}% {
    opacity: 1;
    filter: blur(0px);
    transform: translate(-50%, -50%) scale(1);
  }
  ${holdEnd}% {
    opacity: 1;
    filter: blur(0px);
    transform: translate(-50%, -50%) scale(1);
  }
  ${morphOut}%, 100% {
    opacity: 0;
    filter: blur(var(--morph-blur));
    transform: translate(-50%, -50%) scale(1.2);
  }
}
`}</style>,
            document.head,
          )}

      <svg className="morph-text__defs" aria-hidden="true" focusable="false">
        <defs>
          {/* Wide filter region: the blur and the 1.2× scale both reach past
              the slot, and the default 110% crop would cut a hard edge there. */}
          <filter id={filterId} x="-50%" y="-50%" width="200%" height="200%">
            <feColorMatrix
              in="SourceGraphic"
              type="matrix"
              values="1 0 0 0 0
                      0 1 0 0 0
                      0 0 1 0 0
                      0 0 0 25 -9"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      <span className="morph-text__anchor" aria-hidden="true">{longest || ' '}</span>

      {words.map((word, index) => (
        <span
          key={`${word}-${index}`}
          className={`morph-text__word${index === 0 ? ' morph-text__word--lead' : ''}`}
          aria-hidden={index === 0 ? undefined : true}
          style={{
            animation: `${animName} ${cycle.toFixed(3)}s ${(slot * index).toFixed(3)}s infinite ${timing}`,
          }}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
