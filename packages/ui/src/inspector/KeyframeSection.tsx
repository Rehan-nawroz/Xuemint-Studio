import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  KEYFRAME_PROPERTIES,
  KEYFRAME_RANGES,
  bezierSamples,
  evaluateKeyframes,
  setSideVelocity,
  sideEase,
  type Bezier,
  type Clip,
  type ClipKeyframes,
  type Ease,
  type Keyframe,
  type KeyframeProperty,
  type Track,
} from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const EASE_KEYS: Record<Ease, MessageKey> = {
  linear: 'inspector.easeLinear',
  'ease-in': 'inspector.easeIn',
  'ease-out': 'inspector.easeOut',
  'ease-in-out': 'inspector.easeInOut',
  back: 'inspector.easeBack',
  hold: 'inspector.easeHold',
};

const EASES: Ease[] = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back', 'hold'];

/* A ramp's integral is only defined for linear and hold segments. */
const SPEED_EASES: Ease[] = ['linear', 'hold'];

const STEPS: Record<KeyframeProperty, number> = {
  scale: 0.01,
  x: 0.01,
  y: 0.01,
  rotation: 0.1,
  opacity: 0.01,
  speed: 0.01,
  volume: 0.01,
  z: 0.01,
  rotateX: 0.1,
  rotateY: 0.1,
};

const LABEL_KEYS: Record<KeyframeProperty, MessageKey> = {
  scale: 'inspector.scale',
  x: 'inspector.x',
  y: 'inspector.y',
  rotation: 'inspector.rotation',
  opacity: 'inspector.opacity',
  speed: 'inspector.speed',
  volume: 'inspector.volume',
  z: 'inspector.depth',
  rotateX: 'inspector.tiltX',
  rotateY: 'inspector.tiltY',
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Portable starting handles for a key without a custom curve, matching common easing curves. */
const PRESET_BEZIER: Record<Ease, Bezier> = {
  linear: [0, 0, 1, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  back: [0.34, 1.4, 0.64, 1],
  hold: [0, 0, 1, 1],
};

/* Graph geometry: x runs 0..1; y shows overshoot from -0.5 to 1.5. */
const GRAPH_W = 200;
const GRAPH_H = 140;
const PAD_X = 16;
const PAD_Y = 14;
const Y_MIN = -0.5;
const Y_MAX = 1.5;
const PLOT_W = GRAPH_W - PAD_X * 2;
const PLOT_H = GRAPH_H - PAD_Y * 2;

function graphX(x: number): number {
  return PAD_X + clamp(x, 0, 1) * PLOT_W;
}

function graphY(y: number): number {
  const clamped = clamp(y, Y_MIN, Y_MAX);
  return PAD_Y + ((Y_MAX - clamped) / (Y_MAX - Y_MIN)) * PLOT_H;
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

/* Speed graph geometry: x = local time 0..duration, y = log10(speed) from 0.01 to 100. */
const SPEED_W = 260;
const SPEED_H = 160;
const SPEED_PAD_X = 18;
const SPEED_PAD_Y = 14;
const SPEED_PLOT_W = SPEED_W - SPEED_PAD_X * 2;
const SPEED_PLOT_H = SPEED_H - SPEED_PAD_Y * 2;
const SPEED_MIN = KEYFRAME_RANGES.speed.min;
const SPEED_MAX = KEYFRAME_RANGES.speed.max;
const SPEED_LOG_MIN = Math.log10(SPEED_MIN);
const SPEED_LOG_MAX = Math.log10(SPEED_MAX);

function speedGraphX(at: number, duration: number): number {
  return SPEED_PAD_X + clamp(duration > 0 ? at / duration : 0, 0, 1) * SPEED_PLOT_W;
}

function speedGraphY(speed: number): number {
  const log = Math.log10(clamp(speed, SPEED_MIN, SPEED_MAX));
  return SPEED_PAD_Y + ((SPEED_LOG_MAX - log) / (SPEED_LOG_MAX - SPEED_LOG_MIN)) * SPEED_PLOT_H;
}

function pointerSpeedPoint(svg: SVGSVGElement, event: ReactPointerEvent<SVGCircleElement>, duration: number): { at: number; speed: number } {
  const rect = svg.getBoundingClientRect();
  const width = rect.width > 0 ? rect.width : SPEED_W;
  const height = rect.height > 0 ? rect.height : SPEED_H;
  const px = ((event.clientX - rect.left) / width) * SPEED_W;
  const py = ((event.clientY - rect.top) / height) * SPEED_H;
  const at = clamp(((px - SPEED_PAD_X) / SPEED_PLOT_W) * duration, 0, duration);
  const log = SPEED_LOG_MAX - ((py - SPEED_PAD_Y) / SPEED_PLOT_H) * (SPEED_LOG_MAX - SPEED_LOG_MIN);
  return { at, speed: clamp(10 ** log, SPEED_MIN, SPEED_MAX) };
}

function pointerCurvePoint(svg: SVGSVGElement, event: ReactPointerEvent<SVGCircleElement>): { x: number; y: number } {
  const rect = svg.getBoundingClientRect();
  const width = rect.width > 0 ? rect.width : GRAPH_W;
  const height = rect.height > 0 ? rect.height : GRAPH_H;
  const px = ((event.clientX - rect.left) / width) * GRAPH_W;
  const py = ((event.clientY - rect.top) / height) * GRAPH_H;
  return {
    x: round3(clamp((px - PAD_X) / PLOT_W, 0, 1)),
    y: round3(clamp(Y_MIN + ((PAD_Y + PLOT_H - py) / PLOT_H) * (Y_MAX - Y_MIN), Y_MIN, Y_MAX)),
  };
}

/** Replace one track, dropping it entirely when the last key is removed. */
function withTrack(keyframes: ClipKeyframes, property: KeyframeProperty, keys: Keyframe[]): ClipKeyframes {
  const next: ClipKeyframes = { ...keyframes };
  if (keys.length === 0) delete next[property];
  else next[property] = keys;
  return next;
}

/**
 * Patch a key and keep the track strictly ascending. If the edit lands on another key's time
 * the edited key wins; a duplicate time can never reach the schema.
 */
function replaceKey(keys: Keyframe[], index: number, patch: Partial<Keyframe>): Keyframe[] {
  const tagged = keys.map((key, i) => {
    const merged: Keyframe = i === index ? { ...key, ...patch } : key;
    if ('bezier' in merged && merged.bezier === undefined) {
      const clean: Keyframe = { ...merged };
      delete clean.bezier;
      return { key: clean, i };
    }
    return { key: merged, i };
  });
  tagged.sort((a, b) => a.key.at - b.key.at || a.i - b.i);
  const out: Keyframe[] = [];
  for (const { key } of tagged) {
    const previous = out[out.length - 1];
    if (previous !== undefined && Math.abs(key.at - previous.at) < 1e-9) out[out.length - 1] = key;
    else out.push(key);
  }
  return out;
}

export function KeyframeSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const playhead = useStore(store, (state) => state.playhead);
  const [curveKey, setCurveKey] = useState<{ property: KeyframeProperty; index: number } | null>(null);
  const [draft, setDraft] = useState<Bezier | null>(null);
  const [velocityKey, setVelocityKey] = useState<{ property: KeyframeProperty; index: number } | null>(null);
  const [velocityDraft, setVelocityDraft] = useState<{
    inSpeed: string;
    inInfluence: string;
    outSpeed: string;
    outInfluence: string;
  } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    property: KeyframeProperty;
    index: number;
    handle: 0 | 1;
    ease: Ease;
    base: Bezier;
    current: Bezier;
    moved: boolean;
  } | null>(null);
  const graphRef = useRef<SVGSVGElement | null>(null);
  const [speedDraft, setSpeedDraft] = useState<Keyframe[] | null>(null);
  const speedDragRef = useRef<{
    pointerId: number;
    mode: 'key' | 'handle';
    index: number;
    handle: 0 | 1;
    keys: Keyframe[];
    moved: boolean;
  } | null>(null);
  const speedSvgRef = useRef<SVGSVGElement | null>(null);
  if (clip.text !== null || (clip.assetId === null && !clip.nullObject)) return null;

  const locked = track.locked;
  const picture = track.kind === 'video';
  const blend = clip.blend !== 'normal';
  /* Blend layers scale to fill the canvas, so position and opacity are fixed; scale, rotation, speed and volume animate. */
  const properties: KeyframeProperty[] = picture
    ? clip.nullObject
      ? ['scale', 'x', 'y', 'rotation', 'opacity']
      : blend
        ? ['scale', 'rotation', 'speed', 'volume']
        : ['scale', 'x', 'y', 'rotation', 'z', 'rotateX', 'rotateY', 'opacity', 'speed', 'volume']
    : ['speed', 'volume'];
  if (properties.length === 0) return null;

  const update = (keyframes: ClipKeyframes): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, keyframes } }]);
  };

  const speedKeys = speedDraft ?? clip.keyframes.speed ?? [];
  const speedPath =
    speedKeys.length === 0
      ? ''
      : Array.from({ length: 65 }, (_, i) => {
          const at = (i / 64) * clip.duration;
          const value = evaluateKeyframes(speedKeys, clip.speed, at);
          return `${i === 0 ? 'M' : 'L'}${speedGraphX(at, clip.duration).toFixed(2)},${speedGraphY(value).toFixed(2)}`;
        }).join(' ');
  const speedSelected = curveKey?.property === 'speed' ? curveKey.index : null;
  const speedSegment =
    speedSelected !== null && speedSelected > 0 && speedKeys[speedSelected - 1] !== undefined && speedKeys[speedSelected] !== undefined
      ? { a: speedKeys[speedSelected - 1]!, b: speedKeys[speedSelected]! }
      : null;
  const speedHandles =
    speedSegment !== null && speedSegment.b.ease !== 'hold' && speedSegment.a.value !== speedSegment.b.value
      ? (() => {
          const { a, b } = speedSegment;
          const bezier = b.bezier ?? PRESET_BEZIER[b.ease];
          return {
            a,
            b,
            h1: { at: a.at + bezier[0] * (b.at - a.at), speed: a.value + bezier[1] * (b.value - a.value) },
            h2: { at: a.at + bezier[2] * (b.at - a.at), speed: a.value + bezier[3] * (b.value - a.value) },
          };
        })()
      : null;

  const hasAny = KEYFRAME_PROPERTIES.some((property) => (clip.keyframes[property] ?? []).length > 0);
  const local = clamp(playhead - clip.start, 0, clip.duration);
  const selectedKeys = curveKey === null ? [] : (clip.keyframes[curveKey.property] ?? []);
  const selectedKey: Keyframe | undefined = curveKey === null ? undefined : selectedKeys[curveKey.index];
  const selectedBezier: Bezier | null =
    selectedKey === undefined
      ? null
      : (draft ?? selectedKey.bezier ?? PRESET_BEZIER[selectedKey.ease]);
  const graphVisible =
    selectedKey !== undefined &&
    selectedBezier !== null &&
    selectedKey.ease !== 'hold' &&
    curveKey !== null;
  const velocityKeys = velocityKey === null ? [] : (clip.keyframes[velocityKey.property] ?? []);
  const velocityIncoming = velocityKey === null ? null : sideEase(velocityKeys, velocityKey.index, false);
  const velocityOutgoing = velocityKey === null ? null : sideEase(velocityKeys, velocityKey.index, true);
  const curveSamples = graphVisible ? bezierSamples(selectedBezier!) : [];
  const curvePath = curveSamples
    .map((value, i) => `${i === 0 ? 'M' : 'L'}${graphX(i / (curveSamples.length - 1)).toFixed(2)},${graphY(value).toFixed(2)}`)
    .join(' ');

  function addKey(property: KeyframeProperty): void {
    const keys = clip.keyframes[property] ?? [];
    const at = Number(clamp(local, 0, clip.duration).toFixed(2));
    /* Pressing Add on top of an existing key leaves that key alone instead of stacking two. */
    if (keys.some((key) => Math.abs(key.at - at) < 0.005)) return;
    const { min, max } = KEYFRAME_RANGES[property];
    const value = clamp(Number(evaluateKeyframes(keys, clip[property], at).toFixed(3)), min, max);
    const next = [...keys, { at, value, ease: 'linear' as const }].sort((a, b) => a.at - b.at);
    if (curveKey?.property === property) setCurveKey(null);
    if (velocityKey?.property === property) {
      setVelocityKey(null);
      setVelocityDraft(null);
    }
    setDraft(null);
    update(withTrack(clip.keyframes, property, next));
  }

  function setKey(property: KeyframeProperty, index: number, patch: Partial<Keyframe>): void {
    const keys = clip.keyframes[property] ?? [];
    const key = keys[index];
    if (key === undefined) return;
    const next: Partial<Keyframe> = { ...patch };
    if (next.at !== undefined) next.at = Number(clamp(next.at, 0, clip.duration).toFixed(2));
    if (next.value !== undefined) {
      const { min, max } = KEYFRAME_RANGES[property];
      next.value = clamp(Number(next.value.toFixed(3)), min, max);
    }
    if (next.at !== undefined && curveKey?.property === property) setCurveKey(null);
    if (next.ease === 'hold' && curveKey?.property === property) setCurveKey(null);
    if (velocityKey?.property === property) {
      setVelocityKey(null);
      setVelocityDraft(null);
    }
    update(withTrack(clip.keyframes, property, replaceKey(keys, index, next)));
  }

  function removeKey(property: KeyframeProperty, index: number): void {
    const keys = clip.keyframes[property] ?? [];
    if (curveKey?.property === property) setCurveKey(null);
    if (velocityKey?.property === property) {
      setVelocityKey(null);
      setVelocityDraft(null);
    }
    setDraft(null);
    update(withTrack(clip.keyframes, property, keys.filter((_, i) => i !== index)));
  }

  function toggleCurve(property: KeyframeProperty, index: number): void {
    if (curveKey?.property === property && curveKey.index === index) {
      setCurveKey(null);
      setDraft(null);
      return;
    }
    dragRef.current = null;
    setDraft(null);
    setVelocityKey(null);
    setVelocityDraft(null);
    setCurveKey({ property, index });
  }

  function toggleVelocity(property: KeyframeProperty, index: number): void {
    if (velocityKey?.property === property && velocityKey.index === index) {
      setVelocityKey(null);
      setVelocityDraft(null);
      return;
    }
    const keys = clip.keyframes[property] ?? [];
    if (keys.length < 2) return;
    const incoming = sideEase(keys, index, false);
    const outgoing = sideEase(keys, index, true);
    setCurveKey(null);
    setDraft(null);
    setVelocityKey({ property, index });
    setVelocityDraft({
      inSpeed: incoming === null ? '' : String(round3(incoming.speed)),
      inInfluence: incoming === null ? '' : String(round3(incoming.influence)),
      outSpeed: outgoing === null ? '' : String(round3(outgoing.speed)),
      outInfluence: outgoing === null ? '' : String(round3(outgoing.influence)),
    });
  }

  function applyVelocity(): void {
    if (velocityKey === null || velocityDraft === null) return;
    const keys = clip.keyframes[velocityKey.property] ?? [];
    if (keys.length < 2) return;
    let next = keys;
    if (velocityKey.index > 0) {
      const speed = Number(velocityDraft.inSpeed);
      const influence = Number(velocityDraft.inInfluence);
      if (Number.isFinite(speed) && Number.isFinite(influence)) {
        next = setSideVelocity(next, velocityKey.index, false, speed, clamp(influence, 0, 1));
      }
    }
    if (velocityKey.index < keys.length - 1) {
      const speed = Number(velocityDraft.outSpeed);
      const influence = Number(velocityDraft.outInfluence);
      if (Number.isFinite(speed) && Number.isFinite(influence)) {
        next = setSideVelocity(next, velocityKey.index, true, speed, clamp(influence, 0, 1));
      }
    }
    update(withTrack(clip.keyframes, velocityKey.property, next));
    setVelocityKey(null);
    setVelocityDraft(null);
  }

  function startHandle(event: ReactPointerEvent<SVGCircleElement>, handle: 0 | 1): void {
    const target = curveKey;
    if (target === null || selectedKey === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const base = selectedKey.bezier ?? PRESET_BEZIER[selectedKey.ease];
    const copy: Bezier = [base[0], base[1], base[2], base[3]];
    dragRef.current = {
      pointerId: event.pointerId,
      property: target.property,
      index: target.index,
      handle,
      ease: selectedKey.ease,
      base: copy,
      current: copy,
      moved: false,
    };
    setDraft(copy);
  }

  function moveHandle(event: ReactPointerEvent<SVGCircleElement>): void {
    const drag = dragRef.current;
    const svg = graphRef.current;
    if (drag === null || svg === null || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointerCurvePoint(svg, event);
    const next: Bezier = [drag.current[0], drag.current[1], drag.current[2], drag.current[3]];
    if (drag.handle === 0) {
      next[0] = point.x;
      next[1] = point.y;
    } else {
      next[2] = point.x;
      next[3] = point.y;
    }
    drag.current = next;
    drag.moved = true;
    setDraft(next);
  }

  function endHandle(event: ReactPointerEvent<SVGCircleElement>, commit: boolean): void {
    const drag = dragRef.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    if (!commit || !drag.moved) {
      setDraft(null);
      return;
    }
    const curve = drag.current;
    setDraft(null);
    setKey(drag.property, drag.index, { ease: drag.ease === 'hold' ? 'linear' : drag.ease, bezier: curve });
  }

  function nudgeHandle(event: ReactKeyboardEvent<SVGCircleElement>, handle: 0 | 1): void {
    if (curveKey === null || selectedKey === undefined || selectedKey.ease === 'hold') return;
    const step =
      event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown'
        ? event.shiftKey
          ? 0.05
          : 0.01
        : null;
    if (step === null) return;
    event.preventDefault();
    const base = selectedKey.bezier ?? PRESET_BEZIER[selectedKey.ease];
    const next: Bezier = [base[0], base[1], base[2], base[3]];
    if (event.key === 'ArrowLeft') next[handle === 0 ? 0 : 2] = clamp(next[handle === 0 ? 0 : 2] - step, 0, 1);
    if (event.key === 'ArrowRight') next[handle === 0 ? 0 : 2] = clamp(next[handle === 0 ? 0 : 2] + step, 0, 1);
    if (event.key === 'ArrowUp') next[handle === 0 ? 1 : 3] = clamp(next[handle === 0 ? 1 : 3] + step, Y_MIN, Y_MAX);
    if (event.key === 'ArrowDown') next[handle === 0 ? 1 : 3] = clamp(next[handle === 0 ? 1 : 3] - step, Y_MIN, Y_MAX);
    const rounded: Bezier = [round3(next[0]), round3(next[1]), round3(next[2]), round3(next[3])];
    setDraft(null);
    setKey(curveKey.property, curveKey.index, { ease: selectedKey.ease, bezier: rounded });
  }

  function commitSpeed(keys: Keyframe[]): void {
    update(withTrack(clip.keyframes, 'speed', keys));
  }

  function startSpeedDrag(event: ReactPointerEvent<SVGCircleElement>, mode: 'key' | 'handle', index: number, handle: 0 | 1 = 0): void {
    if (locked) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const keys = speedKeys.map((key) => ({ ...key }));
    speedDragRef.current = { pointerId: event.pointerId, mode, index, handle, keys, moved: false };
    setSpeedDraft(keys);
  }

  function moveSpeedDrag(event: ReactPointerEvent<SVGCircleElement>): void {
    const drag = speedDragRef.current;
    const svg = speedSvgRef.current;
    if (drag === null || svg === null || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointerSpeedPoint(svg, event, clip.duration);
    const keys = drag.keys.map((key) => ({ ...key }));
    if (drag.mode === 'key') {
      const key = keys[drag.index];
      if (key === undefined) return;
      const previous = keys[drag.index - 1];
      const next = keys[drag.index + 1];
      const low = previous === undefined ? 0 : previous.at + 0.01;
      const high = next === undefined ? clip.duration : next.at - 0.01;
      const at = Number(clamp(point.at, Math.min(low, high), Math.max(low, high)).toFixed(2));
      keys[drag.index] = { ...key, at, value: Number(point.speed.toFixed(3)) };
    } else {
      const a = keys[drag.index - 1];
      const b = keys[drag.index];
      if (a === undefined || b === undefined || b.at <= a.at || a.value === b.value) return;
      const base = b.bezier ?? PRESET_BEZIER[b.ease];
      const next: Bezier = [base[0], base[1], base[2], base[3]];
      const x = round3(clamp((point.at - a.at) / (b.at - a.at), 0, 1));
      const y = round3(clamp((point.speed - a.value) / (b.value - a.value), -2, 3));
      if (drag.handle === 0) {
        next[0] = x;
        next[1] = y;
      } else {
        next[2] = x;
        next[3] = y;
      }
      keys[drag.index] = { ...b, ease: b.ease === 'hold' ? 'linear' : b.ease, bezier: next };
    }
    drag.keys = keys;
    drag.moved = true;
    setSpeedDraft(keys);
  }

  function endSpeedDrag(event: ReactPointerEvent<SVGCircleElement>, commit: boolean): void {
    const drag = speedDragRef.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    speedDragRef.current = null;
    setSpeedDraft(null);
    if (commit && drag.moved) commitSpeed(drag.keys);
  }

  function nudgeSpeedKey(event: ReactKeyboardEvent<SVGCircleElement>, index: number): void {
    if (locked) return;
    const keys = speedKeys.map((key) => ({ ...key }));
    const key = keys[index];
    if (key === undefined) return;
    const step = event.shiftKey ? 0.25 : 0.05;
    const factor = event.shiftKey ? 1.5 : 1.1;
    if (event.key === 'ArrowUp') key.value = Number(clamp(key.value * factor, SPEED_MIN, SPEED_MAX).toFixed(3));
    else if (event.key === 'ArrowDown') key.value = Number(clamp(key.value / factor, SPEED_MIN, SPEED_MAX).toFixed(3));
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const previous = keys[index - 1];
      const next = keys[index + 1];
      const low = previous === undefined ? 0 : previous.at + 0.01;
      const high = next === undefined ? clip.duration : next.at - 0.01;
      const at = key.at + (event.key === 'ArrowLeft' ? -step : step);
      key.at = Number(clamp(at, Math.min(low, high), Math.max(low, high)).toFixed(2));
    } else return;
    event.preventDefault();
    commitSpeed(keys);
  }

  return (
    <section className="inspector__section keyframes" aria-label={t('inspector.keyframes')}>
      <div className="finishing__head">
        <h3>{t('inspector.keyframes')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked || !hasAny}
          onClick={() => {
            setCurveKey(null);
            setDraft(null);
            update({});
          }}
        >
          {t('inspector.keyframeClearAll')}
        </button>
      </div>
      {locked ? <p className="inspector__locked">{t('inspector.trackLocked')}</p> : null}
      <p className="inspector__meta">{blend ? t('inspector.keyframesBlendHint') : t('inspector.keyframesHint')}</p>
      {properties.map((property) => {
        const keys = clip.keyframes[property] ?? [];
        const label = t(LABEL_KEYS[property]);
        const eases = property === 'speed' ? SPEED_EASES : EASES;
        const range = KEYFRAME_RANGES[property];
        return (
          <div className="keyframes__prop" key={property} data-property={property}>
            <div className="keyframes__prop-head">
              <h4>{label}</h4>
              <div className="keyframes__actions">
                {keys.length === 0 ? null : (
                  <button
                    type="button"
                    className="button button--ghost finishing__reset"
                    disabled={locked}
                    aria-label={`${t('inspector.keyframeClear')}: ${label}`}
                    onClick={() => {
                      if (curveKey?.property === property) setCurveKey(null);
                      setDraft(null);
                      update(withTrack(clip.keyframes, property, []));
                    }}
                  >
                    {t('inspector.keyframeClear')}
                  </button>
                )}
                <button
                  type="button"
                  className="button button--ghost finishing__reset keyframes__add"
                  disabled={locked}
                  aria-label={`${t('inspector.keyframeAdd')}: ${label}`}
                  onClick={() => addKey(property)}
                >
                  + {t('inspector.keyframeAdd')}
                </button>
              </div>
            </div>
            {keys.length === 0 ? (
              <p className="keyframes__empty">{t('inspector.keyframeNone')}</p>
            ) : (
              <div className="keyframes__list">
                {keys.map((key, index) => (
                  <div className="keyframes__key" key={`${property}-${index}`} data-at={key.at}>
                    <Field
                      label={`${label}: ${t('inspector.keyframeAt')}`}
                      type="number"
                      min={0}
                      max={clip.duration}
                      step={0.01}
                      value={key.at}
                      disabled={locked}
                      onCommit={(value) => setKey(property, index, { at: Number(value) })}
                    />
                    <Field
                      label={`${label}: ${t('inspector.keyframeValue')}`}
                      type="number"
                      min={range.min}
                      max={range.max}
                      step={STEPS[property]}
                      value={key.value}
                      disabled={locked}
                      onCommit={(value) => setKey(property, index, { value: Number(value) })}
                    />
                    <select
                      className="field__input keyframes__ease"
                      aria-label={`${label}: ${t('inspector.keyframeEase')}`}
                      value={key.bezier ? 'custom' : key.ease}
                      disabled={locked || index === 0}
                      onChange={(event) => {
                        const ease = event.target.value as Ease;
                        setDraft(null);
                        setKey(property, index, { ease, bezier: undefined });
                      }}
                    >
                      {key.bezier ? <option value="custom">{t('inspector.easeCustom')}</option> : null}
                      {eases.map((ease) => (
                        <option key={ease} value={ease}>
                          {t(EASE_KEYS[ease])}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={`button button--ghost finishing__reset keyframes__curve${curveKey?.property === property && curveKey.index === index ? ' is-active' : ''}`}
                      disabled={locked || index === 0 || key.ease === 'hold'}
                      aria-label={`${t('inspector.keyframeCurve')}: ${label} ${index + 1}`}
                      aria-pressed={curveKey?.property === property && curveKey.index === index}
                      title={t('inspector.keyframeCurveHint')}
                      onClick={() => toggleCurve(property, index)}
                    >
                      {t('inspector.keyframeCurve')}
                    </button>
                    <button
                      type="button"
                      className={`button button--ghost finishing__reset keyframes__velocity${velocityKey?.property === property && velocityKey.index === index ? ' is-active' : ''}`}
                      disabled={locked || keys.length < 2}
                      aria-label={`${t('inspector.velocityOpen')}: ${label} ${index + 1}`}
                      aria-pressed={velocityKey?.property === property && velocityKey.index === index}
                      title={t('inspector.velocityHint')}
                      onClick={() => toggleVelocity(property, index)}
                    >
                      {t('inspector.velocityOpen')}
                    </button>
                    <button
                      type="button"
                      className="button button--ghost finishing__reset keyframes__remove"
                      disabled={locked}
                      aria-label={`${t('inspector.keyframeRemove')}: ${label} ${index + 1}`}
                      onClick={() => removeKey(property, index)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            {velocityKey !== null && velocityKey.property === property && velocityDraft !== null ? (
              <div
                className="velocity"
                role="dialog"
                aria-label={t('inspector.velocityDialog')}
                data-testid="velocity-dialog"
                data-key-index={velocityKey.index}
              >
                <div className="velocity__head">
                  <span className="velocity__title">
                    {t('inspector.velocityDialog')} · {label} {velocityKey.index + 1}
                  </span>
                  <button
                    type="button"
                    className="button button--ghost finishing__reset velocity__close"
                    onClick={() => {
                      setVelocityKey(null);
                      setVelocityDraft(null);
                    }}
                  >
                    {t('inspector.velocityClose')}
                  </button>
                </div>
                <p className="velocity__hint">{t('inspector.velocityHint')}</p>
                <div className="velocity__sides">
                  {velocityKey.index > 0 ? (
                    <div className="velocity__side" data-side="in">
                      <span className="velocity__side-label">{t('inspector.velocityIn')}</span>
                      {velocityIncoming === null ? (
                        <span className="velocity__hold">{t('inspector.velocityHold')}</span>
                      ) : (
                        <>
                          <label className="velocity__field">
                            <span>{t('inspector.velocitySpeed')}</span>
                            <input
                              className="field__input"
                              type="number"
                              step={0.1}
                              value={velocityDraft.inSpeed}
                              disabled={locked}
                              onChange={(event) => setVelocityDraft({ ...velocityDraft, inSpeed: event.target.value })}
                            />
                          </label>
                          <label className="velocity__field">
                            <span>{t('inspector.velocityInfluence')}</span>
                            <input
                              className="field__input"
                              type="number"
                              min={0}
                              max={1}
                              step={0.01}
                              value={velocityDraft.inInfluence}
                              disabled={locked}
                              onChange={(event) => setVelocityDraft({ ...velocityDraft, inInfluence: event.target.value })}
                            />
                          </label>
                        </>
                      )}
                    </div>
                  ) : null}
                  {velocityKey.index < keys.length - 1 ? (
                    <div className="velocity__side" data-side="out">
                      <span className="velocity__side-label">{t('inspector.velocityOut')}</span>
                      {velocityOutgoing === null ? (
                        <span className="velocity__hold">{t('inspector.velocityHold')}</span>
                      ) : (
                        <>
                          <label className="velocity__field">
                            <span>{t('inspector.velocitySpeed')}</span>
                            <input
                              className="field__input"
                              type="number"
                              step={0.1}
                              value={velocityDraft.outSpeed}
                              disabled={locked}
                              onChange={(event) => setVelocityDraft({ ...velocityDraft, outSpeed: event.target.value })}
                            />
                          </label>
                          <label className="velocity__field">
                            <span>{t('inspector.velocityInfluence')}</span>
                            <input
                              className="field__input"
                              type="number"
                              min={0}
                              max={1}
                              step={0.01}
                              value={velocityDraft.outInfluence}
                              disabled={locked}
                              onChange={(event) => setVelocityDraft({ ...velocityDraft, outInfluence: event.target.value })}
                            />
                          </label>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
                <div className="velocity__actions">
                  <button type="button" className="button button--primary velocity__apply" disabled={locked} onClick={applyVelocity}>
                    {t('inspector.velocityApply')}
                  </button>
                </div>
              </div>
            ) : null}
            {property === 'speed' && keys.length > 0 ? (
              <div className="speedgraph" data-testid="speed-graph">
                <div className="speedgraph__head">
                  <span className="speedgraph__title">{t('inspector.speedGraph')}</span>
                  <output className="speedgraph__readout">
                    {t('inspector.speedAtPlayhead', { speed: evaluateKeyframes(speedKeys, clip.speed, local).toFixed(2) })}
                  </output>
                </div>
                <svg
                  ref={speedSvgRef}
                  className="speedgraph__graph"
                  viewBox={`0 0 ${SPEED_W} ${SPEED_H}`}
                  aria-label={t('inspector.speedGraph')}
                >
                  <rect className="bezier__plot" x={SPEED_PAD_X} y={SPEED_PAD_Y} width={SPEED_PLOT_W} height={SPEED_PLOT_H} rx={3} />
                  {[0.1, 1, 10].map((mark) => (
                    <g key={mark}>
                      <line
                        className="bezier__guide"
                        x1={SPEED_PAD_X}
                        y1={speedGraphY(mark)}
                        x2={SPEED_PAD_X + SPEED_PLOT_W}
                        y2={speedGraphY(mark)}
                      />
                      <text className="speedgraph__label" x={SPEED_PAD_X + 3} y={speedGraphY(mark) - 2}>
                        {mark}×
                      </text>
                    </g>
                  ))}
                  <line
                    className="bezier__guide"
                    x1={speedGraphX(local, clip.duration)}
                    y1={SPEED_PAD_Y}
                    x2={speedGraphX(local, clip.duration)}
                    y2={SPEED_PAD_Y + SPEED_PLOT_H}
                  />
                  <path className="bezier__path" d={speedPath} />
                  {speedHandles !== null && speedSelected !== null ? (
                    <>
                      <line
                        className="bezier__arm"
                        x1={speedGraphX(speedHandles.a.at, clip.duration)}
                        y1={speedGraphY(speedHandles.a.value)}
                        x2={speedGraphX(speedHandles.h1.at, clip.duration)}
                        y2={speedGraphY(speedHandles.h1.speed)}
                      />
                      <line
                        className="bezier__arm"
                        x1={speedGraphX(speedHandles.b.at, clip.duration)}
                        y1={speedGraphY(speedHandles.b.value)}
                        x2={speedGraphX(speedHandles.h2.at, clip.duration)}
                        y2={speedGraphY(speedHandles.h2.speed)}
                      />
                      <circle
                        className="bezier__handle"
                        data-speed-handle="1"
                        cx={speedGraphX(speedHandles.h1.at, clip.duration)}
                        cy={speedGraphY(speedHandles.h1.speed)}
                        r={5}
                        tabIndex={0}
                        aria-label={`${t('inspector.speedGraphHandle')} 1`}
                        onPointerDown={(event) => startSpeedDrag(event, 'handle', speedSelected, 0)}
                        onPointerMove={moveSpeedDrag}
                        onPointerUp={(event) => endSpeedDrag(event, true)}
                        onPointerCancel={(event) => endSpeedDrag(event, false)}
                      />
                      <circle
                        className="bezier__handle"
                        data-speed-handle="2"
                        cx={speedGraphX(speedHandles.h2.at, clip.duration)}
                        cy={speedGraphY(speedHandles.h2.speed)}
                        r={5}
                        tabIndex={0}
                        aria-label={`${t('inspector.speedGraphHandle')} 2`}
                        onPointerDown={(event) => startSpeedDrag(event, 'handle', speedSelected, 1)}
                        onPointerMove={moveSpeedDrag}
                        onPointerUp={(event) => endSpeedDrag(event, true)}
                        onPointerCancel={(event) => endSpeedDrag(event, false)}
                      />
                    </>
                  ) : null}
                  {speedKeys.map((key, index) => (
                    <circle
                      key={`speed-${index}`}
                      className={`speedgraph__key${speedSelected === index ? ' is-active' : ''}`}
                      data-speed-key={index}
                      cx={speedGraphX(key.at, clip.duration)}
                      cy={speedGraphY(key.value)}
                      r={6}
                      tabIndex={0}
                      aria-label={`${t('inspector.speedGraphKey')} ${index + 1}`}
                      aria-valuetext={`${key.at}s ${key.value}×`}
                      onKeyDown={(event) => nudgeSpeedKey(event, index)}
                      onPointerDown={(event) => startSpeedDrag(event, 'key', index)}
                      onPointerMove={moveSpeedDrag}
                      onPointerUp={(event) => endSpeedDrag(event, true)}
                      onPointerCancel={(event) => endSpeedDrag(event, false)}
                    />
                  ))}
                </svg>
                <p className="speedgraph__hint">{t('inspector.speedGraphHint')}</p>
              </div>
            ) : null}
            {keys.length > 0 &&
            graphVisible &&
            curveKey !== null &&
            curveKey.property === property &&
            selectedKey !== undefined &&
            selectedBezier !== null ? (
              <div className="bezier" data-property={property} data-key-index={curveKey.index}>
                <div className="bezier__head">
                  <span className="bezier__title">
                    {t('inspector.keyframeCurve')} · {label} {curveKey.index + 1}
                  </span>
                  <button
                    type="button"
                    className="button button--ghost finishing__reset bezier__reset"
                    disabled={locked || selectedKey.bezier === undefined}
                    aria-label={`${t('inspector.keyframeCurveReset')}: ${label} ${curveKey.index + 1}`}
                    onClick={() => {
                      setDraft(null);
                      setKey(property, curveKey.index, { bezier: undefined });
                    }}
                  >
                    {t('inspector.keyframeCurveReset')}
                  </button>
                </div>
                <svg
                  ref={graphRef}
                  className="bezier__graph"
                  viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
                  aria-label={`${t('inspector.keyframeCurve')}: ${label} ${curveKey.index + 1}`}
                >
                  <rect className="bezier__plot" x={PAD_X} y={PAD_Y} width={PLOT_W} height={PLOT_H} rx={3} />
                  <line className="bezier__guide" x1={PAD_X} y1={graphY(0)} x2={PAD_X + PLOT_W} y2={graphY(0)} />
                  <line className="bezier__guide" x1={PAD_X} y1={graphY(1)} x2={PAD_X + PLOT_W} y2={graphY(1)} />
                  <line className="bezier__guide" x1={graphX(0)} y1={PAD_Y} x2={graphX(0)} y2={PAD_Y + PLOT_H} />
                  <line className="bezier__guide" x1={graphX(1)} y1={PAD_Y} x2={graphX(1)} y2={PAD_Y + PLOT_H} />
                  <line
                    className="bezier__arm"
                    x1={graphX(0)}
                    y1={graphY(0)}
                    x2={graphX(selectedBezier[0])}
                    y2={graphY(selectedBezier[1])}
                  />
                  <line
                    className="bezier__arm"
                    x1={graphX(1)}
                    y1={graphY(1)}
                    x2={graphX(selectedBezier[2])}
                    y2={graphY(selectedBezier[3])}
                  />
                  <path className="bezier__path" d={curvePath} />
                  <circle
                    className="bezier__handle"
                    data-handle="1"
                    cx={graphX(selectedBezier[0])}
                    cy={graphY(selectedBezier[1])}
                    r={6}
                    tabIndex={0}
                    aria-label={`${t('inspector.keyframeCurveHandle')} 1`}
                    aria-valuetext={`${selectedBezier[0]}, ${selectedBezier[1]}`}
                    onKeyDown={(event) => nudgeHandle(event, 0)}
                    onPointerDown={(event) => startHandle(event, 0)}
                    onPointerMove={moveHandle}
                    onPointerUp={(event) => endHandle(event, true)}
                    onPointerCancel={(event) => endHandle(event, false)}
                  />
                  <circle
                    className="bezier__handle"
                    data-handle="2"
                    cx={graphX(selectedBezier[2])}
                    cy={graphY(selectedBezier[3])}
                    r={6}
                    tabIndex={0}
                    aria-label={`${t('inspector.keyframeCurveHandle')} 2`}
                    aria-valuetext={`${selectedBezier[2]}, ${selectedBezier[3]}`}
                    onKeyDown={(event) => nudgeHandle(event, 1)}
                    onPointerDown={(event) => startHandle(event, 1)}
                    onPointerMove={moveHandle}
                    onPointerUp={(event) => endHandle(event, true)}
                    onPointerCancel={(event) => endHandle(event, false)}
                  />
                </svg>
                <div className="bezier__foot">
                  <output className="bezier__values">
                    [{selectedBezier.map((value) => Number(value.toFixed(3))).join(', ')}]
                  </output>
                  <span className="bezier__hint">{t('inspector.keyframeCurveHint')}</span>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
