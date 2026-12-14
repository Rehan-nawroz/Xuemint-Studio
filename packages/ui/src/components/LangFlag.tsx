import type { ReactNode } from 'react';
import type { Locale } from '../i18n/index.js';

/**
 * A five-point star, drawn as a path because SVG has no star primitive.
 * `r` is the outer radius.
 */
function star(cx: number, cy: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.42;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join('L')}Z`;
}

const US_STRIPES = [0, 2, 4, 6].map((index) => (
  <rect key={index} x={0} y={(index * 16) / 7} width={24} height={16 / 7} fill="#b22234" />
));

const US_STARS = [0, 1, 2].flatMap((row) =>
  [0, 1, 2].map((column) => (
    <circle key={`${row}-${column}`} cx={1.9 + column * 2.9} cy={1.6 + row * 2.7} r={0.62} fill="#ffffff" />
  )),
);

/**
 * Flags as vectors rather than emoji: Windows ships no glyphs for regional
 * indicator pairs, so an emoji flag renders there as "US" or "JP" letter boxes.
 * Every flag is 24×16 and gets its rounded corners from the wrapper.
 */
const FLAGS: Record<Locale, ReactNode> = {
  en: (
    <>
      <rect width={24} height={16} fill="#ffffff" />
      {US_STRIPES}
      <rect width={9.6} height={8.57} fill="#3c3b6e" />
      {US_STARS}
    </>
  ),
  zh: (
    <>
      <rect width={24} height={16} fill="#de2910" />
      <path d={star(5, 4.6, 3.1)} fill="#ffde00" />
      <circle cx={10.4} cy={1.9} r={0.72} fill="#ffde00" />
      <circle cx={11.7} cy={3.6} r={0.72} fill="#ffde00" />
      <circle cx={11.7} cy={5.6} r={0.72} fill="#ffde00" />
      <circle cx={10.4} cy={7.3} r={0.72} fill="#ffde00" />
    </>
  ),
  es: (
    <>
      <rect width={24} height={16} fill="#aa151b" />
      <rect y={4} width={24} height={8} fill="#f1bf00" />
    </>
  ),
  ru: (
    <>
      <rect width={24} height={16} fill="#ffffff" />
      <rect y={5.33} width={24} height={5.34} fill="#0039a6" />
      <rect y={10.67} width={24} height={5.33} fill="#d52b1e" />
    </>
  ),
  ar: (
    <>
      <rect width={24} height={16} fill="#006c35" />
      <rect x={5} y={4.3} width={13.4} height={1.6} rx={0.8} fill="#ffffff" />
      <rect x={6.6} y={6.8} width={9.4} height={1.3} rx={0.65} fill="#ffffff" />
      <path d="M4.6 10.1 1.8 11.35l2.8 1.25Z" fill="#ffffff" />
      <rect x={4.9} y={10.55} width={13.6} height={1.6} rx={0.8} fill="#ffffff" />
    </>
  ),
  hi: (
    <>
      <rect width={24} height={16} fill="#ffffff" />
      <rect width={24} height={5.33} fill="#ff9933" />
      <rect y={10.67} width={24} height={5.33} fill="#138808" />
      <circle cx={12} cy={8} r={2.15} fill="none" stroke="#000080" strokeWidth={0.85} />
      <circle cx={12} cy={8} r={0.5} fill="#000080" />
    </>
  ),
  pt: (
    <>
      <rect width={24} height={16} fill="#da291c" />
      <rect width={9.6} height={16} fill="#046a38" />
      <circle cx={9.6} cy={8} r={3.4} fill="none" stroke="#ffe900" strokeWidth={1.2} />
      <rect x={8.85} y={5.5} width={1.5} height={5} rx={0.4} fill="#ffffff" />
    </>
  ),
  fr: (
    <>
      <rect width={24} height={16} fill="#ffffff" />
      <rect width={8} height={16} fill="#0055a4" />
      <rect x={16} width={8} height={16} fill="#ef4135" />
    </>
  ),
  de: (
    <>
      <rect width={24} height={16} fill="#000000" />
      <rect y={5.33} width={24} height={5.34} fill="#dd0000" />
      <rect y={10.67} width={24} height={5.33} fill="#ffce00" />
    </>
  ),
  ja: (
    <>
      <rect width={24} height={16} fill="#ffffff" />
      <circle cx={12} cy={8} r={4.6} fill="#bc002d" />
    </>
  ),
};

/** Decorative flag for a locale. The language name next to it carries the meaning. */
export function LangFlag({ locale, className }: { locale: Locale; className?: string }) {
  return (
    <span className={`lang-flag${className === undefined ? '' : ` ${className}`}`} aria-hidden="true">
      <svg viewBox="0 0 24 16" focusable="false" role="presentation">
        {FLAGS[locale]}
      </svg>
    </span>
  );
}
