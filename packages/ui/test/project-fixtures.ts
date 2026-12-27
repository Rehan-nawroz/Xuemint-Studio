import { GRADE_NONE, type CaptionStyle, type Clip, type Project, type Track } from '@xuemint/schema';

export const DEFAULT_CAPTION: CaptionStyle = {
  fontFamily: 'Arial',
  fontSize: 48,
  color: '#FFFFFF',
  bold: false,
  italic: false,
  underline: false,
  letterSpacing: 0,
  uppercase: false,
  outlineColor: '#000000',
  outlineWidth: 2,
  shadow: 0,
  shadowColor: '#000000',
  position: 'bottom',
  margin: 10,
  box: false,
  boxColor: '#000000',
  boxOpacity: 1,
  boxPadding: 18,
  fill: 'solid',
  fillColor2: '#000000',
  fillAngle: 180,
  reveal: 'none',
  revealInterval: 0.16,
  highlightColor: '#FFD166',
  curve: 0,
  animators: [],
};

export function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'clp_a',
    assetId: 'ast_v',
    start: 0,
    duration: 2,
    in: 0,
    speed: 1,
    volume: 1,
    eq: { low: 0, mid: 0, high: 0, lowHz: 120, midHz: 1000, highHz: 6000 },
    pitch: 0,
    duck: null,
    text: null,
    shape: null,
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    audioFadeIn: 0,
    audioFadeOut: 0,
    motion: 'none',
    motionStrength: 1,
    motionEdge: 'none',
    look: 'none',
    lookStrength: 1,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    grade: GRADE_NONE,
    invert: 0,
    selective: null,
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' },
    masks: [],
    flipH: false,
    flipV: false,
    effects: [],
    transition: null,
    blend: 'normal',
    aboveText: false,
    adjustment: false,
    nullObject: false,
    parentId: null,
    groupId: null,
    compId: null,
    matte: null,
    mask: [],
    keyframes: {},
    ...overrides,
  };
}

export function makeTrack(overrides: Partial<Track> = {}): Track {
  return { id: 'trk_v', kind: 'video', clips: [makeClip()], name: '', locked: false, hidden: false, muted: false, caption: null, ...overrides };
}

export function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    schemaVersion: 3,
    id: 'prj_trip',
    name: 'Trip',
    width: 320,
    height: 180,
    fps: 30,
    background: '#0F1F1B',
    tracks: [makeTrack()],
    compositions: [],
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 320, height: 180, hasAudio: true }],
    fonts: [],
    luts: [],
    markers: [],
    groups: [],
    links: [],
    audio: [],
    data: [],
    revision: 3,
    updatedAt: '2026-11-29T00:00:00.000Z',
    ...overrides,
  };
}

export function projectWithCaption(options: { hidden?: boolean; text?: string; style?: Partial<CaptionStyle> } = {}): Project {
  const captionTrack = makeTrack({
    id: 'trk_cap',
    kind: 'caption',
    hidden: options.hidden ?? false,
    caption: { ...DEFAULT_CAPTION, ...options.style },
    clips: [
      makeClip({
        id: 'clp_c',
        assetId: null,
        start: 0,
        duration: 1,
        text: { value: options.text ?? 'Hello', runs: [], align: 'center', fontSize: 48, color: '#FFFFFF' },
      }),
    ],
  });
  return makeProject({ tracks: [makeTrack(), captionTrack] });
}