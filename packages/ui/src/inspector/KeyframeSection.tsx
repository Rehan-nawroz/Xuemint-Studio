import {
  KEYFRAME_PROPERTIES,
  KEYFRAME_RANGES,
  evaluateKeyframes,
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
  hold: 'inspector.easeHold',
};

const EASES: Ease[] = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold'];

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
};

const LABEL_KEYS: Record<KeyframeProperty, MessageKey> = {
  scale: 'inspector.scale',
  x: 'inspector.x',
  y: 'inspector.y',
  rotation: 'inspector.rotation',
  opacity: 'inspector.opacity',
  speed: 'inspector.speed',
  volume: 'inspector.volume',
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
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
  const tagged = keys.map((key, i) => ({ key: i === index ? { ...key, ...patch } : key, i }));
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
  if (clip.text !== null || clip.assetId === null) return null;

  const locked = track.locked;
  const picture = track.kind === 'video';
  const blend = clip.blend !== 'normal';
  /* Blend layers scale to fill the canvas, so only rotation, speed and volume are animatable there. */
  const properties: KeyframeProperty[] = picture
    ? blend
      ? ['rotation', 'speed', 'volume']
      : ['scale', 'x', 'y', 'rotation', 'opacity', 'speed', 'volume']
    : ['speed', 'volume'];
  if (properties.length === 0) return null;

  const update = (keyframes: ClipKeyframes): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, keyframes } }]);
  };

  const hasAny = KEYFRAME_PROPERTIES.some((property) => (clip.keyframes[property] ?? []).length > 0);
  const local = clamp(playhead - clip.start, 0, clip.duration);

  function addKey(property: KeyframeProperty): void {
    const keys = clip.keyframes[property] ?? [];
    const at = Number(clamp(local, 0, clip.duration).toFixed(2));
    /* Pressing Add on top of an existing key leaves that key alone instead of stacking two. */
    if (keys.some((key) => Math.abs(key.at - at) < 0.005)) return;
    const { min, max } = KEYFRAME_RANGES[property];
    const value = clamp(Number(evaluateKeyframes(keys, clip[property], at).toFixed(3)), min, max);
    const next = [...keys, { at, value, ease: 'linear' as const }].sort((a, b) => a.at - b.at);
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
    update(withTrack(clip.keyframes, property, replaceKey(keys, index, next)));
  }

  function removeKey(property: KeyframeProperty, index: number): void {
    const keys = clip.keyframes[property] ?? [];
    update(withTrack(clip.keyframes, property, keys.filter((_, i) => i !== index)));
  }

  return (
    <section className="inspector__section keyframes" aria-label={t('inspector.keyframes')}>
      <div className="finishing__head">
        <h3>{t('inspector.keyframes')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked || !hasAny}
          onClick={() => update({})}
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
                    onClick={() => update(withTrack(clip.keyframes, property, []))}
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
                      value={key.ease}
                      disabled={locked || index === 0}
                      onChange={(event) => setKey(property, index, { ease: event.target.value as Ease })}
                    >
                      {eases.map((ease) => (
                        <option key={ease} value={ease}>
                          {t(EASE_KEYS[ease])}
                        </option>
                      ))}
                    </select>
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
          </div>
        );
      })}
    </section>
  );
}
