import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';

export function ConflictBanner({ store }: { store: StoreApi<EditorState> }) {
  const notice = useStore(store, (state) => state.notice);
  const project = useStore(store, (state) => state.project);
  if (notice === null || !/changed on disk/i.test(notice.message)) return null;
  return (
    <div className="conflict" role="alert">
      <span>
        {notice.message} Revision {project?.revision ?? 0} is open.
      </span>
      <button type="button" onClick={() => void store.getState().reload()}>Reload</button>
      <button type="button" onClick={() => store.setState({ notice: null })}>Dismiss</button>
    </div>
  );
}
