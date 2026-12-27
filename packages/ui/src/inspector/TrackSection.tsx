import { TEXT_EFFECT_DEFAULTS, type CaptionStyle, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const PRESET_KEYS: Record<string, MessageKey> = {
  Clean: 'inspector.presetClean',
  Bold: 'inspector.presetBold',
  Box: 'inspector.presetBox',
  Top: 'inspector.presetTop',
};

const FIELD_KEYS: Record<'locked' | 'hidden' | 'muted', MessageKey> = {
  locked: 'inspector.locked',
  hidden: 'inspector.hidden',
  muted: 'inspector.muted',
};

/* A track preset replaces the whole look, so switching back clears weight, case and box leftovers. */
const PRESETS: Record<string, CaptionStyle> = {
  Clean: {
    ...TEXT_EFFECT_DEFAULTS,
    fontFamily: 'Segoe UI',
    fontSize: 48,
    color: '#FFFFFF',
    bold: false,
    italic: false,
    underline: false,
    letterSpacing: 0,
    uppercase: false,
    outlineColor: '#000000',
    outlineWidth: 2,
    shadow: 1,
    shadowColor: '#000000',
    box: false,
    boxColor: '#000000',
    boxOpacity: 1,
    boxPadding: 18,
    position: 'bottom',
    margin: 12,
    fill: 'solid',
    fillColor2: '#000000',
    fillAngle: 180,
    reveal: 'none',
    revealInterval: 0.16,
    highlightColor: '#FFD166',
    curve: 0,
    animators: [],
    fontVariations: [],
  },
  Bold: {
    ...TEXT_EFFECT_DEFAULTS,
    fontFamily: 'Arial Black',
    fontSize: 56,
    color: '#FFFFFF',
    bold: true,
    italic: false,
    underline: false,
    letterSpacing: 1,
    uppercase: true,
    outlineColor: '#000000',
    outlineWidth: 5,
    shadow: 2,
    shadowColor: '#000000',
    box: false,
    boxColor: '#000000',
    boxOpacity: 1,
    boxPadding: 18,
    position: 'bottom',
    margin: 18,
    fill: 'solid',
    fillColor2: '#000000',
    fillAngle: 180,
    reveal: 'none',
    revealInterval: 0.16,
    highlightColor: '#FFD166',
    curve: 0,
    animators: [],
    fontVariations: [],
  },
  Box: {
    ...TEXT_EFFECT_DEFAULTS,
    fontFamily: 'Segoe UI',
    fontSize: 48,
    color: '#FFFFFF',
    bold: true,
    italic: false,
    underline: false,
    letterSpacing: 0,
    uppercase: false,
    outlineColor: '#000000',
    outlineWidth: 0,
    shadow: 0,
    shadowColor: '#000000',
    box: true,
    boxColor: '#000000',
    boxOpacity: 0.8,
    boxPadding: 18,
    position: 'bottom',
    margin: 14,
    fill: 'solid',
    fillColor2: '#000000',
    fillAngle: 180,
    reveal: 'none',
    revealInterval: 0.16,
    highlightColor: '#FFD166',
    curve: 0,
    animators: [],
    fontVariations: [],
  },
  Top: {
    ...TEXT_EFFECT_DEFAULTS,
    fontFamily: 'Segoe UI',
    fontSize: 48,
    color: '#FFFFFF',
    bold: true,
    italic: false,
    underline: false,
    letterSpacing: 0,
    uppercase: false,
    outlineColor: '#000000',
    outlineWidth: 2,
    shadow: 0,
    shadowColor: '#000000',
    box: false,
    boxColor: '#000000',
    boxOpacity: 1,
    boxPadding: 18,
    position: 'top',
    margin: 36,
    fill: 'solid',
    fillColor2: '#000000',
    fillAngle: 180,
    reveal: 'none',
    revealInterval: 0.16,
    highlightColor: '#FFD166',
    curve: 0,
    animators: [],
    fontVariations: [],
  },
};

export function TrackSection({ track, store }: { track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, ...args } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.track')}>
      <h3>{t('inspector.track')}</h3>
      <Field label={t('inspector.trackName')} value={track.name} onCommit={(name) => update({ name: String(name) })} />
      <div className="field-row">
        {(['locked', 'hidden', 'muted'] as const).map((field) => (
          <label key={field} className="check">
            <input type="checkbox" checked={track[field]} onChange={() => update({ [field]: !track[field] })} />
            {t(FIELD_KEYS[field])}
          </label>
        ))}
      </div>
      {track.kind === 'caption' ? (
        <div className="presets">
          <span className="field__label">{t('inspector.captionPreset')}</span>
          <div className="presets__buttons">
            {Object.entries(PRESETS).map(([name, style]) => {
              const label = PRESET_KEYS[name] === undefined ? name : t(PRESET_KEYS[name]);
              return (
                <button key={name} type="button" aria-label={t('inspector.captionPresetAria', { name: label })} onClick={() => update({ caption: style })}>
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
