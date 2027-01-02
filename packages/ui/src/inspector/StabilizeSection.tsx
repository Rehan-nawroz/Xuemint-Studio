import { useState } from 'react';
import {
  STABILIZE_CROP_DEFAULT,
  STABILIZE_METHODS,
  STABILIZE_METHOD_DEFAULT,
  STABILIZE_ROLLING_SHUTTER_DEFAULT,
  STABILIZE_SMOOTHNESS_DEFAULT,
  type Clip,
  type Project,
  type Stabilize,
  type StabilizeMethod,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { describeError } from '../api/client.js';
import { Field } from './Field.js';

const METHOD_KEYS: Record<StabilizeMethod, 'inspector.stabilizeMethod_position' | 'inspector.stabilizeMethod_similarity'> = {
  position: 'inspector.stabilizeMethod_position',
  similarity: 'inspector.stabilizeMethod_similarity',
};

/**
 * Warp stabilisation (A37): measure a picture clip's camera shake, solve a smoothed correction
 * path with crop-zoom edge cover and store it on the clip. The Studio server runs the tracker and
 * the solver through POST /api/projects/:dir/stabilize; the renderer warps the clip's frames
 * through the stored path and the Stage composes it into the layer transform.
 */
export function StabilizeSection({
  clip,
  track,
  project,
  store,
  dir = '',
}: {
  clip: Clip;
  track: Track;
  project: Project;
  store: StoreApi<EditorState>;
  dir?: string;
}) {
  const t = useT();
  const stored = clip.stabilize;
  const [smoothness, setSmoothness] = useState(String(stored?.smoothness ?? STABILIZE_SMOOTHNESS_DEFAULT));
  const [crop, setCrop] = useState(String(stored?.crop ?? STABILIZE_CROP_DEFAULT));
  const [method, setMethod] = useState<StabilizeMethod>(stored?.method ?? STABILIZE_METHOD_DEFAULT);
  const [rollingShutter, setRollingShutter] = useState(String(stored?.rollingShutter ?? STABILIZE_ROLLING_SHUTTER_DEFAULT));
  const [busy, setBusy] = useState(false);
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) return null;
  if (clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null) return null;
  if (clip.adjustment || clip.nullObject || clip.compId !== null) return null;
  const locked = track.locked;
  const num = (value: string, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const run = async (): Promise<void> => {
    if (dir === '') return;
    setBusy(true);
    try {
      const result = await store.getState().client.post<{ stabilize: Stabilize | null }>(
        `api/projects/${encodeURIComponent(dir)}/stabilize`,
        {
          clipId: clip.id,
          smoothness: Math.min(1, Math.max(0, num(smoothness, STABILIZE_SMOOTHNESS_DEFAULT))),
          crop: Math.min(0.45, Math.max(0, num(crop, STABILIZE_CROP_DEFAULT))),
          method,
          rollingShutter: Math.min(1, Math.max(0, num(rollingShutter, STABILIZE_ROLLING_SHUTTER_DEFAULT))),
        },
      );
      await store.getState().reload();
      store.getState().notify('info', t('inspector.stabilizeDone', { count: result.stabilize?.path.length ?? 0 }));
    } catch (error) {
      store.getState().notify('error', describeError(error));
    } finally {
      setBusy(false);
    }
  };
  const remove = (): void => {
    void store.getState().apply([{ op: 'stabilize.remove', args: { clipId: clip.id } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.stabilize')} data-testid="inspector-stabilize">
      <div className="finishing__head">
        <h3>{t('inspector.stabilize')}</h3>
      </div>
      <p className="inspector__hint">{t('inspector.stabilizeHint')}</p>
      <div className="field-row">
        <Field
          label={t('inspector.stabilizeSmoothness')}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={num(smoothness, STABILIZE_SMOOTHNESS_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setSmoothness(String(value))}
        />
        <Field
          label={t('inspector.stabilizeCrop')}
          type="number"
          min={0}
          max={0.45}
          step={0.01}
          value={num(crop, STABILIZE_CROP_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setCrop(String(value))}
        />
      </div>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.stabilizeMethod')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.stabilizeMethod')}
            value={method}
            disabled={locked || busy}
            onChange={(event) => setMethod(event.target.value as StabilizeMethod)}
          >
            {STABILIZE_METHODS.map((candidate) => (
              <option key={candidate} value={candidate}>
                {t(METHOD_KEYS[candidate])}
              </option>
            ))}
          </select>
        </label>
        <Field
          label={t('inspector.stabilizeRollingShutter')}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={num(rollingShutter, STABILIZE_ROLLING_SHUTTER_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setRollingShutter(String(value))}
        />
      </div>
      <div className="field-row">
        <button
          type="button"
          className="button"
          data-testid="stabilize-clip"
          disabled={locked || busy || dir === ''}
          onClick={() => void run()}
        >
          {busy ? t('inspector.stabilizeBusy') : t('inspector.stabilizeClip')}
        </button>
        {stored === null ? null : (
          <button
            type="button"
            className="button button--ghost"
            data-testid="stabilize-remove"
            disabled={locked}
            onClick={remove}
          >
            {t('inspector.stabilizeRemove')}
          </button>
        )}
      </div>
      <p className="inspector__hint" data-testid="stabilize-status">
        {stored === null
          ? t('inspector.stabilizeNone')
          : t('inspector.stabilizeStatus', {
              method: t(METHOD_KEYS[stored.method]),
              smoothness: stored.smoothness,
              crop: stored.crop,
              count: stored.path.length,
            })}
      </p>
    </section>
  );
}
