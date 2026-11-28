import type { Clip } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

export function TextSection({ clip, store }: { clip: Clip; store: StoreApi<EditorState> }) {
  const text = clip.text;
  if (text === null) return null;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value: text.value, ...args } }]);
  };
  return (
    <section className="inspector__section" aria-label="Text">
      <h3>Text</h3>
      <Field label="Text" value={text.value} onCommit={(value) => update({ value })} />
      <div className="field-row">
        <Field label="Text size" type="number" min={1} max={400} step={1} value={text.fontSize} onCommit={(fontSize) => update({ fontSize })} />
        <Field label="Text color" type="color" value={text.color} onCommit={(color) => update({ color })} />
      </div>
      <label className="field">
        <span className="field__label">Text align</span>
        <select
          className="field__input"
          aria-label="Text align"
          value={text.align}
          onChange={(event) => update({ align: event.target.value })}
        >
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </select>
      </label>
    </section>
  );
}
