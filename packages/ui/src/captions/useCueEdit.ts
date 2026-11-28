import { useEffect, useRef, useState } from 'react';
import type { Clip } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';

/** Text edits settle for half a second so a sentence is one undo step, not one per key. */
export function useCueEdit(clip: Clip, store: StoreApi<EditorState>) {
  const [value, setValue] = useState(clip.text?.value ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setValue(clip.text?.value ?? '');
  }, [clip.id, clip.text?.value]);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function editText(next: string): void {
    setValue(next);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value: next } }]);
    }, 500);
  }

  return { value, editText };
}
