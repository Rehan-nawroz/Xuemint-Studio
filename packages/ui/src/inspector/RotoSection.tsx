import {
  MAX_ROTO_MASKS,
  ROTO_MODES,
  ROTO_POINT_MIN_SIZE,
  ROTO_SHAPES,
  rotoShapeAt,
  type Clip,
  type RotoKey,
  type RotoMask,
  type RotoMode,
  type RotoPoint,
  type RotoShape,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const SHAPE_KEYS: Record<RotoShape, MessageKey> = {
  rect: 'inspector.rotoRect',
  ellipse: 'inspector.rotoEllipse',
  polygon: 'inspector.rotoPolygon',
};

const MODE_KEYS: Record<RotoMode, MessageKey> = {
  hide: 'inspector.rotoModeHide',
  show: 'inspector.rotoModeShow',
  paint: 'inspector.rotoModePaint',
  blur: 'inspector.rotoModeBlur',
  inpaint: 'inspector.rotoModeInpaint',
};

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Default shape points when a new shape is added or the shape kind changes. */
function defaultPoints(shape: RotoShape): RotoPoint[] {
  if (shape === 'polygon') {
    return [
      { x: 0.5, y: 0.2 },
      { x: 0.8, y: 0.5 },
      { x: 0.5, y: 0.8 },
      { x: 0.2, y: 0.5 },
    ];
  }
  return [
    { x: 0.3, y: 0.3 },
    { x: 0.7, y: 0.7 },
  ];
}

function cleanPoints(points: readonly RotoPoint[]): RotoPoint[] {
  return points.map((point) => ({
    x: round(clamp(point.x, 0, 1), 4),
    y: round(clamp(point.y, 0, 1), 4),
  }));
}

/** Insert or replace a key at `at`, keeping the keys strictly ascending and at least 1 ms apart. */
function withKey(keys: readonly RotoKey[], key: RotoKey): RotoKey[] {
  const kept = keys
    .filter((candidate) => Math.abs(candidate.at - key.at) > 0.002)
    .map((candidate) => ({ ...candidate, points: candidate.points.map((point) => ({ ...point })) }));
  kept.push(key);
  kept.sort((a, b) => a.at - b.at);
  const out: RotoKey[] = [];
  for (const candidate of kept) {
    if (out.length > 0 && candidate.at - out[out.length - 1]!.at < 0.001) continue;
    out.push(candidate);
  }
  return out;
}

export function RotoSection({
  clip,
  track,
  store,
}: {
  clip: Clip;
  track: Track;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  if (track.kind !== 'video' || clip.text !== null || clip.assetId === null) return null;
  const locked = track.locked;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const masks = clip.mask ?? [];

  function setMasks(next: RotoMask[]): void {
    update({ mask: next });
  }

  /* Keep every field inside its schema range so an edit never sends a refused op. */
  function setMask(index: number, patch: Partial<RotoMask>): void {
    setMasks(
      masks.map((mask, i) => {
        if (i !== index) return mask;
        const merged = { ...mask, ...patch };
        merged.feather = clamp(merged.feather, 0, 0.5);
        merged.opacity = clamp(merged.opacity, 0, 1);
        merged.blurRadius = clamp(merged.blurRadius, 1, 100);
        merged.inpaintRadius = clamp(merged.inpaintRadius, 0.01, 0.5);
        merged.color = merged.color.toLowerCase();
        return merged;
      }),
    );
  }

  function addShape(shape: RotoShape): void {
    if (masks.length >= MAX_ROTO_MASKS) return;
    setMasks([
      ...masks,
      {
        shape,
        points: defaultPoints(shape),
        feather: 0.04,
        invert: false,
        opacity: 1,
        mode: 'paint',
        color: '#ffcc00',
        blurRadius: 12,
        inpaintRadius: 0.1,
        keyframes: [],
      },
    ]);
  }

  function setShape(index: number, shape: RotoShape): void {
    const mask = masks[index];
    if (mask === undefined || mask.shape === shape) return;
    /* A different kind needs a matching point count, so the outline starts fresh. */
    setMask(index, { shape, points: defaultPoints(shape), keyframes: [] });
  }

  function removeShape(index: number): void {
    setMasks(masks.filter((_, i) => i !== index));
  }

  function localTime(): number {
    const playhead = store.getState().playhead;
    return round(clamp(playhead - clip.start, 0, clip.duration), 3);
  }

  function keyAt(index: number): void {
    const mask = masks[index];
    if (mask === undefined || mask.keyframes.length >= 120) return;
    const at = localTime();
    const sample = rotoShapeAt(mask, at);
    const key: RotoKey = {
      at,
      points: cleanPoints(sample.points),
      feather: round(clamp(sample.feather, 0, 0.5), 4),
      ease: 'linear',
    };
    setMask(index, { keyframes: withKey(mask.keyframes, key) });
  }

  /* Put a key at the playhead and an identical one a second later so the user can drag the later pose. */
  function trackForward(index: number): void {
    const mask = masks[index];
    if (mask === undefined) return;
    const from = localTime();
    const to = round(Math.min(clip.duration, from + 1), 3);
    if (to - from < 0.02) return;
    const sample = rotoShapeAt(mask, from);
    const points = cleanPoints(sample.points);
    const feather = round(clamp(sample.feather, 0, 0.5), 4);
    let keys = withKey(mask.keyframes, { at: from, points, feather, ease: 'linear' });
    keys = withKey(keys, { at: to, points, feather, ease: 'linear' });
    setMask(index, { keyframes: keys });
  }

  function clearKeys(index: number): void {
    setMask(index, { keyframes: [] });
  }

  return (
    <section className="inspector__section roto" aria-label={t('inspector.roto')}>
      <div className="finishing__head">
        <h3>{t('inspector.roto')}</h3>
        <div className="roto__add">
          {ROTO_SHAPES.map((shape) => (
            <button
              key={shape}
              type="button"
              className="button button--ghost finishing__reset"
              aria-label={`${t('inspector.rotoAdd')} ${t(SHAPE_KEYS[shape])}`}
              data-add-shape={shape}
              disabled={locked || masks.length >= MAX_ROTO_MASKS}
              onClick={() => addShape(shape)}
            >
              {t(SHAPE_KEYS[shape])}
            </button>
          ))}
        </div>
      </div>
      <p className="inspector__meta">{t('inspector.rotoHint')}</p>
      {masks.map((mask, index) => (
        <div key={index} className="masks__item roto__item" data-roto-index={index} data-roto-shape={mask.shape}>
          <div className="masks__row">
            <label className="field">
              <span className="field__label">{t('inspector.rotoShape')}</span>
              <select
                className="field__input"
                aria-label={`${t('inspector.rotoShape')} ${index + 1}`}
                value={mask.shape}
                disabled={locked}
                onChange={(event) => setShape(index, event.target.value as RotoShape)}
              >
                {ROTO_SHAPES.map((shape) => (
                  <option key={shape} value={shape}>
                    {t(SHAPE_KEYS[shape])}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              aria-label={`${t('inspector.rotoRemove')} ${index + 1}`}
              disabled={locked}
              onClick={() => removeShape(index)}
            >
              {t('inspector.rotoRemove')}
            </button>
          </div>
          <div className="masks__row">
            <label className="field">
              <span className="field__label">{t('inspector.rotoMode')}</span>
              <select
                className="field__input"
                aria-label={`${t('inspector.rotoMode')} ${index + 1}`}
                value={mask.mode}
                disabled={locked}
                onChange={(event) => setMask(index, { mode: event.target.value as RotoMode })}
              >
                {ROTO_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(MODE_KEYS[mode])}
                  </option>
                ))}
              </select>
            </label>
            <Field
              label={t('inspector.rotoFeather')}
              type="number"
              min={0}
              max={0.5}
              step={0.01}
              value={mask.feather}
              disabled={locked}
              onCommit={(feather) => setMask(index, { feather: Number(feather) })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.rotoOpacity')}
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={mask.opacity}
              disabled={locked}
              onCommit={(opacity) => setMask(index, { opacity: Number(opacity) })}
            />
            <Field
              label={t('inspector.rotoColor')}
              type="color"
              value={mask.color}
              disabled={locked || mask.mode !== 'paint'}
              onCommit={(color) => setMask(index, { color: String(color).toLowerCase() })}
            />
            <Field
              label={t('inspector.rotoBlurRadius')}
              type="number"
              min={1}
              max={100}
              step={1}
              value={mask.blurRadius}
              disabled={locked || mask.mode !== 'blur'}
              onCommit={(blurRadius) => setMask(index, { blurRadius: Number(blurRadius) })}
            />
            <Field
              label={t('inspector.rotoInpaintRadius')}
              type="number"
              min={0.01}
              max={0.5}
              step={0.01}
              value={mask.inpaintRadius}
              disabled={locked || mask.mode !== 'inpaint'}
              onCommit={(inpaintRadius) => setMask(index, { inpaintRadius: Number(inpaintRadius) })}
            />
          </div>
          <label className="finishing__toggle">
            <input
              type="checkbox"
              checked={mask.invert}
              disabled={locked}
              onChange={(event) => setMask(index, { invert: event.target.checked })}
            />
            {t('inspector.rotoInvert')}
          </label>
          <div className="roto__keys">
            <span className="inspector__meta roto__keycount">
              {t('inspector.rotoKeys')} {mask.keyframes.length}
            </span>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked || mask.keyframes.length >= 120}
              onClick={() => keyAt(index)}
            >
              {t('inspector.rotoKey')}
            </button>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked}
              onClick={() => trackForward(index)}
            >
              {t('inspector.rotoTrack')}
            </button>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked || mask.keyframes.length === 0}
              onClick={() => clearKeys(index)}
            >
              {t('inspector.rotoClearKeys')}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

/* Exposed for tests so point-count guards use the same constant as the stage overlay. */
export const ROTO_MIN_SIZE = ROTO_POINT_MIN_SIZE;
