import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { StudioApi } from '../api/client.js';
import { StudioClient } from '../api/client.js';
import { Button } from '../components/Button.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { Toast } from '../components/Toast.js';
import { Home } from '../pages/Home.js';
import { createEditorStore } from '../store/editor.js';
import { Stage } from '../preview/Stage.js';
import { MediaPool } from '../media/MediaPool.js';
import { Inspector } from '../inspector/Inspector.js';
import { CaptionsPanel } from '../captions/CaptionsPanel.js';
import { HistoryPanel } from '../history/HistoryPanel.js';
import { ConflictBanner } from '../history/ConflictBanner.js';
import { SkipLink } from '../components/SkipLink.js';
import { ExportPanel } from '../export/ExportPanel.js';
import { Transport } from '../preview/Transport.js';
import { Timeline } from '../timeline/Timeline.js';
import { useHashRoute } from './useHashRoute.js';

export { parseHash } from './useHashRoute.js';

export function App({ client }: { client?: StudioApi }) {
  const api = useMemo(() => client ?? new StudioClient(''), [client]);
  const route = useHashRoute();
  const content =
    route.name === 'project' ? <Editor key={route.dir} dir={route.dir} client={api} /> : <Home client={api} />;
  return <ErrorBoundary key={route.name === 'project' ? route.dir : 'home'}>{content}</ErrorBoundary>;
}

/** The shell's grid; each panel is a named placeholder until its own task replaces it. */
function Editor({ dir, client }: { dir: string; client: StudioApi }) {
  const [store] = useState(() => createEditorStore(client));
  const status = useStore(store, (state) => state.status);
  const project = useStore(store, (state) => state.project);
  const notice = useStore(store, (state) => state.notice);
  const dismiss = useStore(store, (state) => state.notify);

  useEffect(() => {
    void store.getState().load(dir);
  }, [store, dir]);

  // Idle polling notices another author without pulling the document during playback.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void store.getState().poll();
    }, 15_000);
    return () => clearInterval(timer);
  }, [store]);

  return (
    <div className="shell">
      <SkipLink />
      <header className="shell__header">
        <h1 className="shell__title">{project?.name ?? (status === 'error' ? 'Project' : 'Loading…')}</h1>
        <div className="shell__actions">
          <Button onClick={() => void store.getState().undo()} disabled={project === null}>
            Undo
          </Button>
          <Button onClick={() => void store.getState().redo()} disabled={project === null}>
            Redo
          </Button>
          <Button
            variant="primary"
            disabled={project === null}
            onClick={() => document.querySelector('.export')?.scrollIntoView({ block: 'nearest' })}
          >
            Render
          </Button>
        </div>
      </header>
      {status === 'error' ? (
        <div className="shell__error" role="alert">
          {notice?.message ?? `Could not open ${dir}.`}
        </div>
      ) : (
        <>
          <main className="shell__body" id="editor-main" tabIndex={-1}>
            <aside className="panel" aria-label="Media" data-testid="media-placeholder">
              <MediaPool store={store} dir={dir} />
            </aside>
            <section className="panel panel--stage" data-testid="stage-placeholder">
              <Stage store={store} dir={dir} />
              <Transport store={store} />
            </section>
            <aside className="panel" aria-label="Inspector and panels" data-testid="inspector-placeholder">
              <Inspector store={store} />
              <CaptionsPanel store={store} dir={dir} />
              <HistoryPanel store={store} />
              <ExportPanel store={store} dir={dir} />
            </aside>
          </main>
          <ConflictBanner store={store} />
          <section className="panel panel--timeline" data-testid="timeline-placeholder">
            <Timeline store={store} />
          </section>
        </>
      )}
      {notice !== null ? (
        <Toast
          notice={notice}
          onDismiss={() => {
            dismiss('info', '');
            store.setState({ notice: null });
          }}
        />
      ) : null}
    </div>
  );
}
