import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { durationOf } from '@mintdit/schema';
import type { StudioApi } from '../api/client.js';
import { StudioClient } from '../api/client.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { Toast } from '../components/Toast.js';
import { Home } from '../pages/Home.js';
import { createEditorStore } from '../store/editor.js';
import { Stage } from '../preview/Stage.js';
import { MediaPool } from '../media/MediaPool.js';
import { SidePanel, type SideTab } from './SidePanel.js';
import { Settings } from '../pages/Settings.js';
import { ConflictBanner } from '../history/ConflictBanner.js';
import { SkipLink } from '../components/SkipLink.js';
import { Transport } from '../preview/Transport.js';
import { Timeline } from '../timeline/Timeline.js';
import { useHashRoute } from './useHashRoute.js';
import { StatusBar } from './StatusBar.js';
import { StudioMenu, type Menu } from './StudioMenu.js';
import { StudioTitleBar } from './StudioTitleBar.js';
import { useTheme } from './theme.js';
import { clipFor } from './useShortcuts.js';

export { parseHash } from './useHashRoute.js';

export function App({ client }: { client?: StudioApi }) {
  const api = useMemo(() => client ?? new StudioClient(''), [client]);
  const route = useHashRoute();
  const content =
    route.name === 'project' ? (
      <Editor key={route.dir} dir={route.dir} client={api} />
    ) : route.name === 'settings' ? (
      <Settings client={api} />
    ) : (
      <Home client={api} />
    );
  return <ErrorBoundary key={route.name === 'project' ? route.dir : route.name}>{content}</ErrorBoundary>;
}

function Editor({ dir, client }: { dir: string; client: StudioApi }) {
  const [store] = useState(() => createEditorStore(client));
  const status = useStore(store, (state) => state.status);
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const zoom = useStore(store, (state) => state.zoom);
  const notice = useStore(store, (state) => state.notice);
  const [sideTab, setSideTab] = useState<SideTab>('inspector');
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const { theme, toggle } = useTheme();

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

  const clip = project === null ? undefined : clipFor(project, selection, playhead);
  const canSplit = clip !== undefined && playhead > clip.start && playhead < clip.start + clip.duration;
  const canDelete = clip !== undefined;
  const duration = project === null ? 0 : durationOf(project);
  const clips = project?.tracks.reduce((sum, track) => sum + track.clips.length, 0) ?? 0;

  function split(): void {
    if (clip === undefined || !canSplit) return;
    void store.getState().apply([{ op: 'clip.split', args: { clipId: clip.id, at: playhead } }]);
  }

  function remove(): void {
    if (clip === undefined) return;
    void store.getState().apply([{ op: 'clip.remove', args: { clipId: clip.id } }]);
  }

  function play(): void {
    const current = store.getState();
    if (current.project !== null && !current.playing && current.playhead >= durationOf(current.project)) current.seek(0);
    current.toggle();
  }

  function importMedia(): void {
    document.querySelector<HTMLInputElement>('[data-testid="media-input"]')?.click();
  }

  const menus: Menu[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Project library', onSelect: () => { window.location.hash = '#/'; } },
        { label: 'Settings', onSelect: () => { window.location.hash = '#/settings'; } },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl Z', disabled: project === null, onSelect: () => void store.getState().undo() },
        { label: 'Redo', shortcut: 'Ctrl ⇧ Z', disabled: project === null, onSelect: () => void store.getState().redo() },
        { separator: true },
        { label: 'Split at playhead', shortcut: 'S', disabled: !canSplit, onSelect: split },
        { label: 'Delete selected clip', shortcut: 'Del', disabled: !canDelete, onSelect: remove },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', onSelect: toggle },
      ],
    },
    {
      id: 'playback',
      label: 'Playback',
      items: [
        { label: 'Play / pause', shortcut: 'Space', disabled: project === null, onSelect: play },
        { label: 'Go to start', onSelect: () => store.getState().seek(0) },
        { label: 'Go to end', onSelect: () => store.getState().seek(duration) },
      ],
    },
    {
      id: 'timeline',
      label: 'Timeline',
      items: [
        { label: 'Split at playhead', disabled: !canSplit, onSelect: split },
        { label: 'Delete selected clip', disabled: !canDelete, onSelect: remove },
        { separator: true },
        { label: 'Zoom in', shortcut: '+', onSelect: () => store.getState().setZoom(store.getState().zoom * 1.25) },
        { label: 'Zoom out', shortcut: '−', onSelect: () => store.getState().setZoom(store.getState().zoom / 1.25) },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Keyboard shortcuts', onSelect: () => setHelp('shortcuts') },
        { label: 'About Mintdit Studio', onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio studio--editor">
      <SkipLink />
      <StudioTitleBar
        context={project?.name ?? (status === 'error' ? 'Project' : 'Opening project…')}
        badge={project === null ? undefined : `Rev ${project.revision}`}
        meta={project === null ? undefined : `${project.width}×${project.height}`}
      />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label="Editor tools">
        <a className="toolbar__button" href="#/" title="Project library">
          <Icon name="library" />
          <span className="toolbar__label">Library</span>
        </a>
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => void store.getState().undo()} title="Undo (Ctrl Z)">
          <Icon name="undo" />
          <span className="toolbar__label">Undo</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => void store.getState().redo()} title="Redo (Ctrl Shift Z)">
          <Icon name="redo" />
          <span className="toolbar__label">Redo</span>
        </button>
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={!canSplit} onClick={split} title="Split at playhead (S)">
          <Icon name="split" />
          <span className="toolbar__label">Split</span>
        </button>
        <button type="button" className="toolbar__button" disabled={!canDelete} onClick={remove} title="Delete selected clip">
          <Icon name="trash" />
          <span className="toolbar__label">Delete</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={importMedia} title="Import media">
          <Icon name="import" />
          <span className="toolbar__label">Import</span>
        </button>
        <span className="toolbar__spacer" />
        <button type="button" className="toolbar__button toolbar__button--primary" disabled={project === null} onClick={() => setSideTab('export')}>
          <Icon name="export" />
          Export
        </button>
      </div>

      {status === 'error' ? (
        <main className="editor-state" id="editor-main" tabIndex={-1}>
          <div className="editor-state__card" role="alert">
            <Icon name="film" size={22} />
            <h1>Project unavailable</h1>
            <p>{notice?.message ?? `Could not open ${dir}.`}</p>
            <a className="button" href="#/">Back to project library</a>
          </div>
        </main>
      ) : project === null ? (
        <main className="editor-state" id="editor-main" tabIndex={-1}>
          <div className="editor-state__card" role="status">
            <span className="loading-dot" aria-hidden="true" />
            <h1>Opening project…</h1>
            <p>Reading the latest local revision.</p>
          </div>
        </main>
      ) : (
        <>
          <main className="editor" id="editor-main" tabIndex={-1}>
            <h1 className="sr-only">{project.name} editor</h1>
            <div className="editor__docks">
              <aside className="dock dock--media" aria-label="Media" data-testid="media-placeholder">
                <MediaPool store={store} dir={dir} />
              </aside>
              <section className="dock dock--stage" aria-label="Player" data-testid="stage-placeholder">
                <header className="dock__head">
                  <span className="dock__title">Player</span>
                  <span className="dock__meta">{project.width} × {project.height} · {project.fps} fps</span>
                </header>
                <Stage store={store} dir={dir} />
                <Transport store={store} />
              </section>
              <aside className="dock dock--inspector" aria-label="Inspector and panels" data-testid="inspector-placeholder">
                <SidePanel store={store} dir={dir} tab={sideTab} onTabChange={setSideTab} />
              </aside>
            </div>
            <section className="timeline-dock" data-testid="timeline-placeholder" aria-label="Timeline dock">
              <ConflictBanner store={store} />
              <header className="timeline-head">
                <div className="timeline-head__title">
                  <Icon name="split" size={13} />
                  <h2>Timeline</h2>
                  <span>{project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}</span>
                </div>
                <span className="timeline-head__time">{duration.toFixed(1)}s</span>
                <div className="timeline-head__zoom" aria-label="Timeline zoom">
                  <button type="button" className="icon-button" aria-label="Zoom out" onClick={() => store.getState().setZoom(zoom / 1.25)}>
                    <Icon name="minus" />
                  </button>
                  <span>{Math.round(zoom * 100)}%</span>
                  <button type="button" className="icon-button" aria-label="Zoom in" onClick={() => store.getState().setZoom(zoom * 1.25)}>
                    <Icon name="plus" />
                  </button>
                </div>
              </header>
              <Timeline store={store} />
            </section>
          </main>
          <StatusBar
            left={
              <>
                <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />Local project</span>
                <span>{project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}</span>
                <span>{clips} {clips === 1 ? 'clip' : 'clips'}</span>
              </>
            }
            right={
              <>
                <span>{project.width}×{project.height}</span>
                <span>{project.fps} fps</span>
                <span>Revision {project.revision}</span>
              </>
            }
          />
        </>
      )}

      {notice !== null ? (
        <Toast notice={notice} onDismiss={() => store.setState({ notice: null })} />
      ) : null}
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
    </div>
  );
}
