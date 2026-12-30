import type { ReactNode } from 'react';

const ICONS = {
  sun: (
    <>
      <circle cx="8" cy="8" r="2.7" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
    </>
  ),
  moon: <path d="M13.1 9.9A5.4 5.4 0 0 1 6.1 2.9a5.4 5.4 0 1 0 7 7Z" />,
  /* Gear from Lucide (lucide.dev, ISC license), scaled from 24 to 16. */
  settings: (
    <g transform="scale(0.6667)" strokeWidth="2">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  library: (
    <>
      <rect x="2" y="2.5" width="4" height="11" />
      <rect x="8" y="2.5" width="3" height="11" />
      <path d="m12.4 3.2 2.3 9.9" />
    </>
  ),
  plus: <path d="M8 2.5v11M2.5 8h11" />,
  open: <path d="M1.8 5.2h4.3l1.4 1.7h6.7v6.4H1.8zM1.8 5.2V2.7h4.1l1.5 1.7h4.3" />,
  undo: <path d="M5.4 3.6 2.3 6.7l3.1 3.1M2.6 6.7h5.5a4.5 4.5 0 0 1 0 9H5.4" />,
  redo: <path d="m10.6 3.6 3.1 3.1-3.1 3.1M13.4 6.7H7.9a4.5 4.5 0 0 0 0 9h2.7" />,
  split: (
    <>
      <path d="M2 5.5h12M2 10.5h12" />
      <path d="M8 1.8v3M8 11.2v3" />
    </>
  ),
  trash: (
    <>
      <path d="M2.5 4.2h11M6 4.2V2.5h4v1.7M3.6 4.2l.7 9.3h7.4l.7-9.3M6.4 6.8v4.3M9.6 6.8v4.3" />
    </>
  ),
  import: <path d="M8 1.8v7.4M5.2 6.5 8 9.3l2.8-2.8M2 12.3v1.7h12v-1.7" />,
  export: <path d="M8 9.2V1.8M5.2 4.6 8 1.8l2.8 2.8M2 12.3v1.7h12v-1.7" />,
  skipBack: (
    <>
      <path d="M3 2.4v11.2" />
      <path d="m13 2.9-7 5.1 7 5.1Z" fill="currentColor" stroke="none" />
    </>
  ),
  skipForward: (
    <>
      <path d="M13 2.4v11.2" />
      <path d="m3 2.9 7 5.1-7 5.1Z" fill="currentColor" stroke="none" />
    </>
  ),
  play: <path d="m5 2.4 8 5.6-8 5.6Z" fill="currentColor" stroke="none" />,
  pause: <path d="M5 2.6h2.1v10.8H5zM8.9 2.6H11v10.8H8.9z" fill="currentColor" stroke="none" />,
  volume: (
    <>
      <path d="M2 6h2.5L8 3v10L4.5 10H2zM10.4 5.2a4 4 0 0 1 0 5.6M12.4 3.3a7 7 0 0 1 0 9.4" />
    </>
  ),
  fullscreen: <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />,
  minus: <path d="M2.5 8h11" />,
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" />
    </>
  ),
  unlock: (
    <>
      <rect x="3" y="7" width="10" height="7" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.3-1.3" />
    </>
  ),
  eye: (
    <>
      <path d="M1.5 8s2.3-4.2 6.5-4.2S14.5 8 14.5 8s-2.3 4.2-6.5 4.2S1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  eyeOff: <path d="m2 2 12 12M6.3 4.2A7.7 7.7 0 0 1 8 3.8c4.2 0 6.5 4.2 6.5 4.2a12 12 0 0 1-2.1 2.5M9.9 11.7A7.7 7.7 0 0 1 8 12.2C3.8 12.2 1.5 8 1.5 8a12 12 0 0 1 2.3-2.7" />,
  volumeOff: <path d="M2 6h2.5L8 3v10L4.5 10H2zM10.5 6.5l4 3M14.5 6.5l-4 3" />,
  close: <path d="m3 3 10 10M13 3 3 13" />,
  chevron: <path d="m4 6 4 4 4-4" />,
  alignLeft: <path d="M2.4 3.4h11.2M2.4 6.8h7.4M2.4 10.2h11.2M2.4 13.6h6.2" />,
  alignCenter: <path d="M2.4 3.4h11.2M4.3 6.8h7.4M2.4 10.2h11.2M4.9 13.6h6.2" />,
  alignRight: <path d="M2.4 3.4h11.2M6.2 6.8h7.4M2.4 10.2h11.2M7.4 13.6h6.2" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.4" />
      <path d="m10.4 10.4 3.2 3.2" />
    </>
  ),
  film: (
    <>
      <rect x="1.8" y="3" width="12.4" height="10" />
      <path d="M4.8 3v10M11.2 3v10M1.8 8h12.4M1.8 5.5h3M1.8 10.5h3M11.2 5.5h3M11.2 10.5h3" />
    </>
  ),
  captions: (
    <>
      <rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1" />
      <path d="M7.4 6.3a2 2 0 1 0 0 3.4M12 6.3a2 2 0 1 0 0 3.4" />
    </>
  ),
  history: <path d="M2.2 8a5.8 5.8 0 1 0 1.7-4.1L2.2 5.6M2.2 2.4v3.2h3.2M8 4.8V8l2.2 1.5" />,
  chat: <path d="M2 2.8h12v8.4H7.2L3.6 14v-2.8H2z" />,
  dots: (
    <>
      <circle cx="3.2" cy="8" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="12.8" cy="8" r="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  folder: <path d="M1.8 4h4.2l1.4 1.7h6.8v7.5H1.8zM1.8 4V2.8h4l1.4 1.2" />,
  arrowLeft: <path d="M13 8H3M7 3.5 2.5 8 7 12.5" />,
  check: <path d="m2.4 8.4 3.4 3.3 7.8-8" />,
  keyboard: (
    <>
      <rect x="1.6" y="4" width="12.8" height="8" rx="1" />
      <path d="M4 6.6h.01M6.4 6.6h.01M8.8 6.6h.01M11.2 6.6h.01M4 9.1h.01M6.4 9.1h.01M8.8 9.1h.01M11.2 9.1h.01M5.4 11h5.2" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 7.2v4M8 4.9h.01" />
    </>
  ),
  clock: <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM8 4.4V8l2.8 1.9" />,
  cursor: <path d="M3.2 2.2 12.4 8l-4.1 1.1-1.7 4Z" />,
  text: (
    <>
      <path d="M3 4V2.6h10V4M8 2.8v10.4M6.1 13.4h3.8" />
    </>
  ),
  music: (
    <>
      <path d="M6.2 11.5V4.2l6.2-1.4v7.1" />
      <circle cx="4.4" cy="12" r="1.8" />
      <circle cx="10.6" cy="10.4" r="1.8" />
    </>
  ),
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  fit: <path d="M2.2 5.7V2.2h3.5M10.3 2.2h3.5v3.5M13.8 10.3v3.5h-3.5M5.7 13.8H2.2v-3.5" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M2.4 8h11.2M8 2.2c1.7 1.7 2.5 3.7 2.5 5.8S9.7 12.1 8 13.8C6.3 12.1 5.5 10.1 5.5 8S6.3 3.9 8 2.2Z" />
    </>
  ),
  snapshot: (
    <>
      <path d="M2 5.2h2.5L6 3.4h4l1.5 1.8H14v7.6H2z" />
      <circle cx="8" cy="8.7" r="2.1" />
    </>
  ),
  puzzle: <path d="M2.5 3h3a1.4 1.4 0 1 1 2.8 0h5.2v3a1.4 1.4 0 1 1 0 2.8v4.7H2.5V3Z" />,
  canvas: (
    <>
      <rect x="1.8" y="2.2" width="12.4" height="11.6" rx="1" />
      <circle cx="5.4" cy="5.8" r="1.3" />
      <circle cx="10.8" cy="10.2" r="1.3" />
      <path d="M6.5 6.7 9.7 9.3" />
    </>
  ),
  refresh: <path d="M13.4 8a5.4 5.4 0 1 1-1.6-3.8M13.4 2.7v3.2h-3.2" />,
  list: (
    <>
      <path d="M5.2 3.6h8.4M5.2 8h8.4M5.2 12.4h8.4" />
      <path d="M2.4 3.6h.01M2.4 8h.01M2.4 12.4h.01" />
    </>
  ),
  /* Image and spline from Lucide (lucide.dev, ISC license), scaled from 24 to 16. */
  image: (
    <g transform="scale(0.6667)" strokeWidth="2">
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </g>
  ),
  wire: (
    <g transform="scale(0.6667)" strokeWidth="2">
      <circle cx="19" cy="5" r="2" />
      <circle cx="5" cy="19" r="2" />
      <path d="M5 17A12 12 0 0 1 17 5" />
    </g>
  ),
  star: <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6 4.2 13.6l.7-4.3-3.1-3 4.3-.6z" />,
  sliders: (
    <>
      <path d="M2 4.5h12M2 11.5h12" />
      <circle cx="5.5" cy="4.5" r="1.6" />
      <circle cx="10.5" cy="11.5" r="1.6" />
    </>
  ),
  shape: (
    <>
      <rect x="2" y="2.5" width="7" height="7" rx="1.2" />
      <circle cx="10.8" cy="10.8" r="3.2" />
    </>
  ),
  cube: (
    <>
      <path d="M8 1.8 13.6 4.9v6.2L8 14.2 2.4 11.1V4.9z" />
      <path d="M2.4 4.9 8 8l5.6-3.1M8 8v6.2" />
    </>
  ),
  particles: (
    <>
      <circle cx="4" cy="4.5" r="1.1" />
      <circle cx="9.5" cy="3" r="0.9" />
      <circle cx="12.5" cy="6.5" r="1.2" />
      <circle cx="7" cy="8.5" r="1.3" />
      <circle cx="3.5" cy="11.5" r="0.9" />
      <circle cx="10.5" cy="12" r="1" />
    </>
  ),
  /* Shield and file-text from Lucide (lucide.dev, ISC license), scaled from 24 to 16. */
  shield: (
    <g transform="scale(0.6667)" strokeWidth="2">
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </g>
  ),
  fileText: (
    <g transform="scale(0.6667)" strokeWidth="2">
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8" />
    </g>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 15, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}