import { MODEL_KEYS_MAX, modelRotationAt, type Clip, type ModelKey, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

/**
 * 3D model layer editor (A34): rotation (yaw, pitch, roll), spin, fit size, base colour, ambient
 * light, wireframe and rotation keyframes. Every change is one `clip.setModel` batch, so undo/redo
 * and collaboration see it as a single edit.
 */
export function ModelSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const model = clip.model;
  if (model === null) return null;
  const locked = track.locked;
  const update = (patch: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.setModel', args: { clipId: clip.id, model: { ...model, ...patch } } }]);
  };
  const addKey = (): void => {
    const playhead = store.getState().playhead;
    const at = Math.round(Math.max(0, Math.min(clip.duration, playhead - clip.start)) * 100) / 100;
    const rotation = modelRotationAt(model, at);
    const added: ModelKey = {
      at,
      yaw: Math.round(rotation.yaw * 100) / 100,
      pitch: Math.round(rotation.pitch * 100) / 100,
      roll: Math.round(rotation.roll * 100) / 100,
      ease: 'linear',
    };
    const keys = [...model.keys.filter((key) => Math.abs(key.at - at) > 1e-6), added].sort((a, b) => a.at - b.at);
    update({ keys });
  };
  const editKey = (index: number, patch: Record<string, unknown>): void => {
    update({ keys: model.keys.map((key, i) => (i === index ? { ...key, ...patch } : key)) });
  };
  const editKeyAt = (index: number, raw: string | number): void => {
    const clamped = Math.round(Math.max(0, Math.min(clip.duration, Number(raw))) * 100) / 100;
    if (model.keys.some((key, i) => i !== index && Math.abs(key.at - clamped) < 1e-6)) return;
    update({
      keys: model.keys.map((key, i) => (i === index ? { ...key, at: clamped } : key)).sort((a, b) => a.at - b.at),
    });
  };
  const removeKey = (index: number): void => {
    update({ keys: model.keys.filter((_, i) => i !== index) });
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.model')}>
      <h3>{t('inspector.model')}</h3>
      <p className="inspector__meta">{t('inspector.modelHint')}</p>
      <div className="field-row">
        <Field label={t('inspector.modelYaw')} type="number" min={-360} max={360} step={1} value={model.yaw} disabled={locked} onCommit={(yaw) => update({ yaw })} />
        <Field label={t('inspector.modelPitch')} type="number" min={-180} max={180} step={1} value={model.pitch} disabled={locked} onCommit={(pitch) => update({ pitch })} />
        <Field label={t('inspector.modelRoll')} type="number" min={-360} max={360} step={1} value={model.roll} disabled={locked} onCommit={(roll) => update({ roll })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.modelSpin')} type="number" min={-720} max={720} step={1} value={model.spin} disabled={locked} onCommit={(spin) => update({ spin })} />
        <Field label={t('inspector.modelSize')} type="number" min={0.05} max={4} step={0.01} value={model.size} disabled={locked} onCommit={(size) => update({ size })} />
        <Field label={t('inspector.modelAmbient')} type="number" min={0} max={1} step={0.01} value={model.ambient} disabled={locked} onCommit={(ambient) => update({ ambient })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.modelColor')} type="color" value={model.color} disabled={locked} onCommit={(color) => update({ color })} />
      </div>
      <label className="finishing__toggle">
        <input type="checkbox" checked={model.wireframe} disabled={locked} onChange={(event) => update({ wireframe: event.target.checked })} />
        {t('inspector.modelWireframe')}
      </label>
      <div className="finishing__head">
        <h4>{t('inspector.modelKeys')}</h4>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked || model.keys.length >= MODEL_KEYS_MAX}
          onClick={addKey}
        >
          {t('inspector.modelKeyAdd')}
        </button>
      </div>
      {model.keys.length === 0 ? <p className="inspector__meta">{t('inspector.modelKeysEmpty')}</p> : null}
      {model.keys.map((key, index) => (
        <div className="keyframes__prop" key={`${index}-${key.at}`} data-model-key={index}>
          <div className="keyframes__prop-head">
            <h4>{t('inspector.modelKeyName', { n: index + 1 })}</h4>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              aria-label={`${t('inspector.modelKeyRemove')}: ${index + 1}`}
              disabled={locked}
              onClick={() => removeKey(index)}
            >
              {t('inspector.modelKeyRemove')}
            </button>
          </div>
          <div className="field-row">
            <Field label={t('inspector.modelKeyAt')} type="number" min={0} max={clip.duration} step={0.01} value={key.at} disabled={locked} onCommit={(at) => editKeyAt(index, at)} />
            <Field label={t('inspector.modelKeyYaw')} type="number" min={-360} max={360} step={1} value={key.yaw ?? model.yaw} disabled={locked} onCommit={(yaw) => editKey(index, { yaw })} />
            <Field label={t('inspector.modelKeyPitch')} type="number" min={-180} max={180} step={1} value={key.pitch ?? model.pitch} disabled={locked} onCommit={(pitch) => editKey(index, { pitch })} />
            <Field label={t('inspector.modelKeyRoll')} type="number" min={-360} max={360} step={1} value={key.roll ?? model.roll} disabled={locked} onCommit={(roll) => editKey(index, { roll })} />
          </div>
        </div>
      ))}
    </section>
  );
}
