import type { CaptionStyle, Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

const PRESETS: Record<string, Partial<CaptionStyle>> = {
  Clean: { fontFamily: 'Arial', fontSize: 48, color: '#FFFFFF', outlineWidth: 0, box: false, position: 'bottom', margin: 10 },
  Bold: { fontFamily: 'Arial', fontSize: 64, color: '#FFFFFF', outlineWidth: 4, box: false, position: 'bottom', margin: 16 },
  Box: { fontFamily: 'Arial', fontSize: 48, color: '#FFFFFF', outlineWidth: 0, box: true, boxColor: '#000000', position: 'bottom' },
  Top: { fontFamily: 'Arial', fontSize: 48, color: '#FFFFFF', outlineWidth: 0, box: false, position: 'top', margin: 32 },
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
