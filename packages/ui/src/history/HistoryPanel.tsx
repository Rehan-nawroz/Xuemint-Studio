import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';

function summary(ops: Array<{ op: string }>): string {
  return ops.map((entry) => entry.op.replace(/^\w+\./, '')).join(', ') || 'batch';
}

export function HistoryPanel({ store }: { store: StoreApi<EditorState> }) {
  const project = useStore(store, (state) => state.project);
  const history = useStore(store, (state) => state.history);
  if (project === null) return null;
  return (
    <section className="history" aria-label="History">
      <header className="history__header">
        <h3>History</h3>
        <span className="history__revision">Revision {project.revision}</span>
      </header>
      <ol className="history__list">
        {history.map((entry) => (
          <li key={entry.seq} className="history__entry">
            <span className={`history__author history__author--${entry.author.kind}`}>
              {entry.author.kind}:{entry.author.name}
            </span>
            <span className="history__time">{new Date(entry.at).toISOString().slice(11, 19)}</span>
            <span className="history__ops">{summary(entry.ops)}</span>
            <span className="history__seq">#{entry.seq}</span>
          </li>
        ))}
      </ol>
      <div className="history__actions">
        <button type="button" onClick={() => void store.getState().undo()}>Undo</button>
        <button type="button" onClick={() => void store.getState().redo()}>Redo</button>
      </div>
    </section>
  );
}
