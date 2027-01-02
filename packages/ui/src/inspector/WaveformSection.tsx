import {
  WAVEFORM_BAR_MAX,
  WAVEFORM_BLENDS,
  WAVEFORM_STYLES,
  type Clip,
  type Track,
  type WaveformLayer,
} from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

/**
 * Audio-reactive waveform layer editor (BP8): source audio clip, style, bar count, spacing,
 * amplitude, slant, variation, pulse, colours, opacity, blend and glow. Every change is one
 * `clip.setWaveform` batch so undo/redo and collaboration see it as a single edit.
 */
export function WaveformSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const layer = clip.waveform;
  if (layer === null) return null;
  const locked = track.locked;
  const update = (patch: Partial<WaveformLayer>): void => {
    void store.getState().apply([{ op: 'clip.setWaveform', args: { clipId: clip.id, waveform: { ...layer, ...patch } } }]);
  };
  const sources: Array<{ id: string; label: string }> = [];
  for (const candidate of project?.tracks ?? []) {
    for (const item of candidate.clips) {
      if (item.assetId === null) continue;
      const asset = project?.assets.find((entry) => entry.id === item.assetId);
      if (asset === undefined) continue;
      if (asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio === true)) {
        sources.push({ id: item.id, label: `${asset.path.split(/[\\/]/).pop() ?? asset.id} (${item.id})` });
      }
    }
  }
  return (
    <section className="inspector__section" aria-label={t('inspector.waveform')}>
      <h3>{t('inspector.waveform')}</h3>
      <p className="inspector__meta">{t('inspector.waveformHint')}</p>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.waveformSource')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.waveformSource')}
            value={layer.sourceClipId}
            disabled={locked}
            onChange={(event) => update({ sourceClipId: event.target.value })}
          >
            {sources.some((source) => source.id === layer.sourceClipId) ? null : (
              <option value={layer.sourceClipId}>{layer.sourceClipId}</option>
            )}
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('inspector.waveformStyle')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.waveformStyle')}
            value={layer.style}
            disabled={locked}
            onChange={(event) => update({ style: event.target.value as WaveformLayer['style'] })}
          >
            {WAVEFORM_STYLES.map((style) => (
              <option key={style} value={style}>
                {t(`inspector.waveformStyle_${style}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('inspector.waveformBlend')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.waveformBlend')}
            value={layer.blend}
            disabled={locked}
            onChange={(event) => update({ blend: event.target.value as WaveformLayer['blend'] })}
          >
            {WAVEFORM_BLENDS.map((blend) => (
              <option key={blend} value={blend}>
                {t(`inspector.waveformBlend_${blend}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <Field label={t('inspector.waveformBars')} type="number" min={2} max={WAVEFORM_BAR_MAX} step={1} value={layer.bars} disabled={locked} onCommit={(bars) => update({ bars: Math.round(Number(bars)) })} />
        <Field label={t('inspector.waveformGap')} type="number" min={0} max={0.9} step={0.01} value={layer.gap} disabled={locked} onCommit={(gap) => update({ gap: Number(gap) })} />
        <Field label={t('inspector.waveformHeight')} type="number" min={0.01} max={1} step={0.01} value={layer.height} disabled={locked} onCommit={(height) => update({ height: Number(height) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.waveformMinHeight')} type="number" min={0} max={1} step={0.01} value={layer.minHeight} disabled={locked} onCommit={(minHeight) => update({ minHeight: Number(minHeight) })} />
        <Field label={t('inspector.waveformSlant')} type="number" min={-80} max={80} step={1} value={layer.slant} disabled={locked} onCommit={(slant) => update({ slant: Number(slant) })} />
        <Field label={t('inspector.waveformVariation')} type="number" min={0} max={1} step={0.01} value={layer.variation} disabled={locked} onCommit={(variation) => update({ variation: Number(variation) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.waveformPulse')} type="number" min={0} max={10} step={0.1} value={layer.pulse} disabled={locked} onCommit={(pulse) => update({ pulse: Number(pulse) })} />
        <Field label={t('inspector.waveformSeed')} type="number" min={0} max={999999} step={1} value={layer.seed} disabled={locked} onCommit={(seed) => update({ seed: Math.round(Number(seed)) })} />
        <Field label={t('inspector.waveformCenterGap')} type="number" min={0} max={0.9} step={0.01} value={layer.centerGap} disabled={locked} onCommit={(centerGap) => update({ centerGap: Number(centerGap) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.waveformOpacity')} type="number" min={0} max={1} step={0.01} value={layer.opacity} disabled={locked} onCommit={(opacity) => update({ opacity: Number(opacity) })} />
        <Field label={t('inspector.waveformGlow')} type="number" min={0} max={1} step={0.01} value={layer.glow} disabled={locked} onCommit={(glow) => update({ glow: Number(glow) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.waveformColor')} type="color" value={layer.color} disabled={locked} onCommit={(color) => update({ color: String(color) })} />
        <Field label={t('inspector.waveformColor2')} type="color" value={layer.color2} disabled={locked} onCommit={(color2) => update({ color2: String(color2) })} />
      </div>
    </section>
  );
}
