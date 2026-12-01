import type { CaptionStyle, Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

/* A track preset replaces the whole look, so switching back clears weight, case and box leftovers. */
const PRESETS: Record<string, CaptionStyle> = {
  Clean: {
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
  },
  Bold: {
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
  },
  Box: {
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
  },
  Top: {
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
  },
};

export function TrackSection({ track, store }: { track: Track; store: StoreApi<EditorState> }) {
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'track.update', args: { trackId: track.id, ...args } }]);
  };
  return (
    <section className="inspector__section" aria-label="Track">
      <h3>Track</h3>
      <Field label="Track name" value={track.name} onCommit={(name) => update({ name: String(name) })} />
      <div className="field-row">
        {(['locked', 'hidden', 'muted'] as const).map((field) => (
          <label key={field} className="check">
            <input type="checkbox" checked={track[field]} onChange={() => update({ [field]: !track[field] })} />
            {field[0]!.toUpperCase() + field.slice(1)}
          </label>
        ))}
      </div>
      {track.kind === 'caption' ? (
        <div className="presets">
          <span className="field__label">Caption preset</span>
          <div className="presets__buttons">
            {Object.entries(PRESETS).map(([name, style]) => (
              <button key={name} type="button" aria-label={`Use ${name} captions`} onClick={() => update({ caption: style })}>
                {name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
