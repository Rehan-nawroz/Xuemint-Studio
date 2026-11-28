import type { Clip } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from '../inspector/Field.js';
import { useCueEdit } from './useCueEdit.js';

export function CueRow({
  clip,
  index,
  store,
  onDelete,
}: {
  clip: Clip;
  index: number;
  store: StoreApi<EditorState>;
  onDelete: () => void;
}) {
  const { value, editText } = useCueEdit(clip, store);
  const end = clip.start + clip.duration;
  return (
    <article className="cue" aria-label={`Cue ${index + 1}`}>
      <div className="field-row">
        <Field
          label={`Cue ${index + 1} start`}
          type="number"
          min={0}
          step={0.01}
          value={clip.start}
          onCommit={(start) => {
            if (start === clip.start) return;
            void store.getState().apply([{ op: 'clip.move', args: { clipId: clip.id, start } }]);
          }}
        />
        <Field
          label={`Cue ${index + 1} end`}
          type="number"
          min={0.01}
          step={0.01}
          value={end}
          onCommit={(value) => {
            const duration = Math.max(0.01, (value as number) - clip.start);
            void store.getState().apply([{ op: 'clip.trim', args: { clipId: clip.id, duration } }]);
          }}
        />
      </div>
      <textarea
        className="cue__text"
        aria-label={`Cue ${index + 1} text`}
        rows={2}
        value={value}
        onChange={(event) => editText(event.target.value)}
      />
      <button type="button" className="cue__delete" aria-label={`Delete cue ${index + 1}`} onClick={onDelete}>Delete</button>
    </article>
  );
}
