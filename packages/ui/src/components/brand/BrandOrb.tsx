import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import MarbleSprite, { type MarbleSpriteProps } from './MarbleSprite.js';
import { BRAND_SPRITE } from './brand.js';

const STATIC_MARK = '/assets/brand/xuemint-sprite-badge-256.png';

/**
 * The Xuemint mark: the animated robot orb wherever WebGL can carry it, and a
 * captured still of the same render where it cannot (tests, reduced motion,
 * machines without WebGL). The circle crop is what turns the orb's dark studio
 * into a self-contained badge on either theme.
 */
export function BrandOrb({
  size = 32,
  animated = true,
  className,
  style,
  label,
  sprite,
}: {
  size?: number;
  animated?: boolean;
  className?: string;
  style?: CSSProperties;
  label?: string;
  /** Per-instance motion, for the companion that turns toward the cursor. */
  sprite?: Partial<Omit<MarbleSpriteProps, 'advanced'>> & { advanced?: Partial<MarbleSpriteProps['advanced']> };
}) {
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!animated) return;
    let reduced = false;
    try {
      reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      reduced = false;
    }
    if (reduced) return;

    // jsdom and text-only browsers do not implement WebGL; keep the still.
    if (typeof WebGLRenderingContext === 'undefined') return;

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = document.createElement('canvas').getContext('webgl');
    } catch {
      gl = null;
    }
    if (gl === null) return;

    // The probe context is temporary; release it before the real orb opens one.
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    setLive(true);
  }, [animated]);

  return (
    <span
      className={`brand-orb${className === undefined ? '' : ` ${className}`}`}
      style={{ width: size, height: size, ...style }}
      role={label === undefined ? undefined : 'img'}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
    >
      <img className="brand-orb__still" src={STATIC_MARK} alt="" width={size} height={size} draggable={false} />
      {live ? (
        <span className="brand-orb__live" aria-hidden="true">
          <MarbleSprite
            {...BRAND_SPRITE}
            {...sprite}
            advanced={{ ...BRAND_SPRITE.advanced, ...sprite?.advanced }}
            style={{ width: '100%', height: '100%' }}
          />
        </span>
      ) : null}
    </span>
  );
}
