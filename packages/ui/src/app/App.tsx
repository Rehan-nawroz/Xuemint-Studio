import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { durationOf, newId, type Asset, type Clip, type Project } from '@xuemint/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { StudioClient } from '../api/client.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { Toast } from '../components/Toast.js';
import { Home } from '../pages/Home.js';
import { createEditorStore } from '../store/editor.js';
import { Stage } from '../preview/Stage.js';
import { MediaPool } from '../media/MediaPool.js';
import { LibraryPanel, isLibrarySection } from '../library/LibraryPanel.js';
import { MediaMismatchDialog, type MediaFitChoice } from '../media/MediaMismatchDialog.js';
import {
  buildMediaBatchInsert,
  buildMediaInsert,
  mediaSettingsMismatch,
  readMediaFitSkip,
  rememberMediaFitSkip,
  type MediaTarget,
} from '../media/media-fit.js';
import { SidePanel, type SideTab } from './SidePanel.js';
import { CanvasWorkspace } from '../canvas/CanvasWorkspace.js';
import { Settings } from '../pages/Settings.js';
import { PluginsPage } from '../pages/PluginsPage.js';
import { ConflictBanner } from '../history/ConflictBanner.js';
import { SkipLink } from '../components/SkipLink.js';
import { Transport } from '../preview/Transport.js';
import { TimelineDock } from '../timeline/TimelineDock.js';
import { addTitleOps } from '../timeline/add-title.js';
import { fitTimelineZoom } from '../timeline/model.js';
import { useHashRoute } from './useHashRoute.js';
import { StatusBar } from './StatusBar.js';
import { StudioMenu } from './StudioMenu.js';
import type { Menu } from './menu.js';
import { StudioTitleBar } from './StudioTitleBar.js';
import { useTheme } from './theme.js';
import { clipFor, useShortcuts, type EditorShortcutCommands } from './useShortcuts.js';
import { closeGapOps, pasteClipArgs, rippleDeleteOps } from './edit-actions.js';
import { readRecentProjects, rememberRecentProject, type RecentProject } from './recent.js';
import { createFilm, DEFAULT_FILM_FORMAT } from './film-formats.js';
import { stepEdit, stepFrame, stepSecond } from './navigation.js';
import { OpenProjectDialog } from '../pages/OpenProjectDialog.js';
import { ProjectSettingsDialog } from '../pages/ProjectSettingsDialog.js';
import { PluginsWorkspace } from '../plugins/PluginsWorkspace.js';
import { ActivityRail } from './ActivityRail.js';
import { readWorkspaceSection, rememberWorkspaceSection, type WorkspaceSection } from './workspace.js';
import { clampChatWidth, clampDockWidth, readChatWidth, readDockWidth, rememberChatWidth, rememberDockWidth } from './dock-width.js';

export { parseHash } from './useHashRoute.js';

const ZOOM_PRESETS = [10, 25, 50, 75, 100, 200, 400, 800];

function trackOf(project: Project, clipId: string) {
  return project.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
}

/** Paste keeps the source track when it is free, otherwise it takes the first unlocked track of the right kind. */
function pasteTrackFor(project: Project, sourceTrackId: string, clip: Clip) {
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  const wanted = clip.text !== null ? 'caption' : asset?.kind === 'audio' ? 'audio' : 'video';
  const source = project.tracks.find((track) => track.id === sourceTrackId);
  if (source !== undefined && !source.locked && source.kind === wanted) return source;
  return project.tracks.find((track) => !track.locked && track.kind === wanted);
}

export function App({ client }: { client?: StudioApi }) {
  const api = useMemo(() => client ?? new StudioClient(''), [client]);
  const route = useHashRoute();
  const content =
    route.name === 'project' ? (
      <Editor key={route.dir} dir={route.dir} client={api} />
    ) : route.name === 'settings' ? (
      <Settings client={api} />
    ) : route.name === 'plugins' ? (
      <PluginsPage client={api} />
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
  const playing = useStore(store, (state) => state.playing);
  const zoom = useStore(store, (state) => state.zoom);
  const notice = useStore(store, (state) => state.notice);
  const [sideTab, setSideTab] = useState<SideTab>('inspector');
  const [workspace, setWorkspace] = useState<WorkspaceSection>(readWorkspaceSection);
  const [dockWidth, setDockWidth] = useState(readDockWidth);
  const [chatWidth, setChatWidth] = useState(readChatWidth);
  /* The chat card reads best wide; the form panels keep the width the person chose. */
  const chatOpen = sideTab === 'chat';
  const panelWidth = chatOpen ? chatWidth : dockWidth;
  const dockResize = useRef<{ startX: number; width: number; chat: boolean } | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [dialog, setDialog] = useState<'open' | 'settings' | null>(null);
  const [creating, setCreating] = useState(false);
  const [clipboard, setClipboard] = useState<{ clip: Clip; trackId: string } | null>(null);
  const [recent, setRecent] = useState<RecentProject[]>(() => readRecentProjects());
  const [safeZones, setSafeZones] = useState(false);
  const [grid, setGrid] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [skipMediaFit, setSkipMediaFit] = useState(readMediaFitSkip);
  const [pendingMedia, setPendingMedia] = useState<{ asset: Asset; target: MediaTarget } | null>(null);
  const [canvasSeed, setCanvasSeed] = useState<{ assetId: string; token: number } | null>(null);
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

  const projectName = project?.name;
  useEffect(() => {
    if (projectName === undefined) return;
    setRecent(rememberRecentProject({ dir, name: projectName }));
  }, [dir, projectName]);

  useEffect(() => {
    const change = (): void => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', change);
    change();
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  const clip = project === null ? undefined : clipFor(project, selection, playhead);
  const clipTrack = project !== null && clip !== undefined ? trackOf(project, clip.id) : undefined;
  const selectedTextId =
    project === null || selection === null
      ? null
      : project.tracks
          .find((track) => track.id === selection.trackId)
          ?.clips.find((candidate) => candidate.id === selection.clipId && candidate.text !== null)?.id ?? null;
  useEffect(() => {
    if (selectedTextId !== null) setSideTab('inspector');
  }, [selectedTextId]);
  const locked = clipTrack?.locked === true;
  const canSplit = clip !== undefined && !locked && playhead > clip.start && playhead < clip.start + clip.duration;
  const canDelete = clip !== undefined && !locked;
  const canPaste = project !== null && clipboard !== null && pasteTrackFor(project, clipboard.trackId, clipboard.clip) !== undefined;
  const canCloseGap = project !== null && clip !== undefined && !locked && closeGapOps(project, clip.id).length > 0;
  const clips = project?.tracks.reduce((sum, track) => sum + track.clips.length, 0) ?? 0;
  const overlayOpen = dialog !== null || help !== null || pendingMedia !== null;

  function currentSelection(): { clip: Clip; trackId: string } | null {
    const state = store.getState();
    if (state.project === null) return null;
    const found = clipFor(state.project, state.selection, state.playhead);
    if (found === undefined) return null;
    const track = trackOf(state.project, found.id);
    return track === undefined ? null : { clip: found, trackId: track.id };
  }

  function split(): void {
    if (clip === undefined || !canSplit) return;
    void store.getState().apply([{ op: 'clip.split', args: { clipId: clip.id, at: playhead } }]);
  }

  function remove(): void {
    const found = currentSelection();
    if (found === null) return;
    const track = trackOf(store.getState().project!, found.clip.id);
    if (track?.locked === true) return;
    void store.getState().apply([{ op: 'clip.remove', args: { clipId: found.clip.id } }]);
  }

  function addTitle(): void {
    const state = store.getState();
    if (state.project === null) return;
    const placement = addTitleOps(state.project, state.playhead);
    void state.apply(placement.ops).then((saved) => {
      if (!saved) return;
      state.select(placement.trackId, placement.clipId);
      setSideTab('inspector');
    });
  }

  function play(): void {
    const current = store.getState();
    if (current.project !== null && !current.playing && current.playhead >= durationOf(current.project)) current.seek(0);
    current.toggle();
  }

  function stop(): void {
    store.getState().stop();
  }

  function importMedia(): void {
    document.querySelector<HTMLInputElement>('[data-testid="media-input"]')?.click();
  }

  function placeMedia(asset: Asset, target: MediaTarget, match: boolean): void {
    const state = store.getState();
    const current = state.project;
    if (current === null) return;
    const plan = buildMediaInsert(current, asset, target, state.playhead, match);
    if (plan === null) {
      state.notify('error', 'That track cannot accept this media.');
      return;
    }
    void state.apply(plan.ops).then((saved) => {
      if (!saved) return;
      state.select(plan.trackId, plan.clipId);
      setSideTab('inspector');
    });
  }

  function requestMedia(asset: Asset, target: MediaTarget): void {
    const state = store.getState();
    if (state.project === null) return;
    if (skipMediaFit || !mediaSettingsMismatch(state.project, asset)) {
      placeMedia(asset, target, false);
      return;
    }
    setPendingMedia({ asset, target });
  }

  function placeMediaBatch(assets: Asset[]): void {
    const state = store.getState();
    const current = state.project;
    if (current === null || assets.length === 0) return;
    const plan = buildMediaBatchInsert(current, assets, {}, state.playhead);
    if (plan === null) {
      state.notify('error', 'Those assets cannot share one drop target.');
      return;
    }
    void state.apply(plan.ops).then((saved) => {
      if (!saved) return;
      const first = plan.placements[0];
      if (first !== undefined) state.select(first.trackId, first.clipId);
      setSideTab('inspector');
    });
  }
  function chooseMediaFit(choice: MediaFitChoice, skip: boolean): void {
    if (skip) {
      rememberMediaFitSkip(true);
      setSkipMediaFit(true);
    }
    const pending = pendingMedia;
    setPendingMedia(null);
    if (pending === null) return;
    placeMedia(pending.asset, pending.target, choice === 'match');
  }

  function copy(): boolean {
    const found = currentSelection();
    if (found === null) return false;
    setClipboard(found);
    return true;
  }

  function cut(): void {
    const found = currentSelection();
    if (found === null) return;
    const track = trackOf(store.getState().project!, found.clip.id);
    if (track?.locked === true) {
      store.getState().notify('error', 'Unlock the track before cutting its clips.');
      return;
    }
    setClipboard(found);
    void store.getState().apply([{ op: 'clip.remove', args: { clipId: found.clip.id } }]);
  }

  function paste(): void {
    const state = store.getState();
    const document = state.project;
    if (clipboard === null || document === null) return;
    const target = pasteTrackFor(document, clipboard.trackId, clipboard.clip);
    if (target === undefined) {
      state.notify('error', 'No unlocked track of the right kind is available for this paste.');
      return;
    }
    const id = newId('clp');
    const args = pasteClipArgs(clipboard.clip, target.id, state.playhead, id);
    void state.apply([{ op: 'clip.add', args }]).then((saved) => {
      if (!saved) return;
      state.select(target.id, id);
    });
  }

  function duplicate(): void {
    const found = currentSelection();
    if (found === null) return;
    const track = trackOf(store.getState().project!, found.clip.id);
    if (track?.locked === true) {
      store.getState().notify('error', 'Unlock the track before duplicating its clips.');
      return;
    }
    void store.getState().apply([{ op: 'clip.duplicate', args: { clipId: found.clip.id } }]);
  }

  function rippleDelete(): void {
    const state = store.getState();
    const found = currentSelection();
    if (state.project === null || found === null) return;
    const track = trackOf(state.project, found.clip.id);
    if (track?.locked === true) {
      state.notify('error', 'Unlock the track before ripple deleting its clips.');
      return;
    }
    const ops = rippleDeleteOps(state.project, found.clip.id);
    if (ops.length > 0) void state.apply(ops);
  }

  function closeGap(): void {
    const state = store.getState();
    const found = currentSelection();
    if (state.project === null || found === null) return;
    const track = trackOf(state.project, found.clip.id);
    if (track?.locked === true) {
      state.notify('error', 'Unlock the track before closing its gaps.');
      return;
    }
    const ops = closeGapOps(state.project, found.clip.id);
    if (ops.length === 0) {
      state.notify('info', 'There is no gap before the selected clip.');
      return;
    }
    void state.apply(ops);
  }

  function nudgeClip(kind: 'slip' | 'slide' | 'roll', direction: -1 | 1): void {
    const state = store.getState();
    const found = currentSelection();
    if (state.project === null || found === null) return;
    const track = trackOf(state.project, found.clip.id);
    if (track?.locked === true) {
      state.notify('error', 'Unlock the track before nudging its clips.');
      return;
    }
    const op: 'clip.slip' | 'clip.slide' | 'clip.roll' = kind === 'slip' ? 'clip.slip' : kind === 'slide' ? 'clip.slide' : 'clip.roll';
    const by = direction / state.project.fps;
    void state.apply([{ op, args: { clipId: found.clip.id, by } }]);
  }
  function saveProject(): void {
    if (store.getState().project === null) return;
    store.getState().notify('info', 'All changes are saved locally.');
  }

  function goToFrame(direction: -1 | 1): void {
    const state = store.getState();
    if (state.project === null) return;
    state.seek(stepFrame(state.playhead, direction, state.project.fps, durationOf(state.project)));
  }

  function goToSecond(direction: -1 | 1): void {
    const state = store.getState();
    if (state.project === null) return;
    state.seek(stepSecond(state.playhead, direction, durationOf(state.project)));
  }

  function goToEdit(direction: -1 | 1): void {
    const state = store.getState();
    if (state.project === null) return;
    state.seek(stepEdit(state.project, state.playhead, direction));
  }

  function goToClip(edge: 'start' | 'end'): void {
    const found = currentSelection();
    if (found === null) return;
    store.getState().seek(edge === 'start' ? found.clip.start : found.clip.start + found.clip.duration);
  }

  function goToProject(edge: 'start' | 'end'): void {
    const state = store.getState();
    if (state.project === null) return;
    state.seek(edge === 'start' ? 0 : durationOf(state.project));
  }

  function fitTimeline(): void {
    const state = store.getState();
    if (state.project === null) return;
    const width = document.querySelector<HTMLElement>('#timeline')?.clientWidth ?? window.innerWidth;
    state.setZoom(fitTimelineZoom(durationOf(state.project), width));
  }

  function zoomTo(value: number): void {
    store.getState().setZoom(value);
  }

  async function toggleFullscreen(): Promise<void> {
    const dock = document.querySelector<HTMLElement>('.dock--stage');
    if (dock === null) return;
    if (document.fullscreenElement !== null) {
      try {
        await document.exitFullscreen();
      } catch {
        store.getState().notify('error', 'Could not leave full screen.');
      }
      return;
    }
    if (typeof dock.requestFullscreen !== 'function') {
      store.getState().notify('error', 'Full screen is unavailable in this window.');
      return;
    }
    try {
      await dock.requestFullscreen();
    } catch {
      store.getState().notify('error', 'Full screen is unavailable in this window.');
    }
  }

  async function newProject(): Promise<void> {
    if (creating) return;
    setCreating(true);
    try {
      const project = await createFilm(client, DEFAULT_FILM_FORMAT);
      rememberRecentProject({ dir: project.dir, name: project.name });
      window.location.hash = `#/p/${encodeURIComponent(project.dir)}`;
    } catch (failure) {
      store.getState().notify('error', `Could not create a new film. ${describeError(failure)}`);
    } finally {
      setCreating(false);
    }
  }

  function openProject(): void {
    setDialog('open');
  }

  function projectSettings(): void {
    if (store.getState().project !== null) setDialog('settings');
  }

  function preferences(): void {
    window.location.hash = '#/settings';
  }

  function startDockResize(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dockResize.current = { startX: event.clientX, width: panelWidth, chat: chatOpen };
  }

  function moveDockResize(event: React.PointerEvent<HTMLDivElement>): void {
    const state = dockResize.current;
    if (state === null) return;
    const next = state.width - (event.clientX - state.startX);
    if (state.chat) setChatWidth(clampChatWidth(next, window.innerWidth));
    else setDockWidth(clampDockWidth(next));
  }

  function endDockResize(): void {
    const state = dockResize.current;
    if (state === null) return;
    dockResize.current = null;
    if (state.chat) {
      setChatWidth((width) => {
        rememberChatWidth(width);
        return width;
      });
      return;
    }
    setDockWidth((width) => {
      rememberDockWidth(width);
      return width;
    });
  }

  function showWorkspace(next: WorkspaceSection): void {
    setWorkspace(next);
    rememberWorkspaceSection(next);
  }

  function returnToLibrary(): void {
    window.location.hash = '#/';
  }

  const commands: EditorShortcutCommands = {
    newProject: () => void newProject(),
    openProject,
    importMedia,
    exportProject: () => setSideTab('export'),
    saveProject,
    projectSettings,
    preferences,
    keyboardShortcuts: () => setHelp('shortcuts'),
    copy,
    cut,
    paste,
    duplicate,
    rippleDelete,
    closeGap,
    slip: (direction) => nudgeClip('slip', direction),
    slide: (direction) => nudgeClip('slide', direction),
    roll: (direction) => nudgeClip('roll', direction),
    toggleFullscreen: () => void toggleFullscreen(),
    stop,
  };
  useShortcuts(store, commands);

  const goToItems = [
    { label: 'Previous frame', disabled: project === null, onSelect: () => goToFrame(-1) },
    { label: 'Next frame', disabled: project === null, onSelect: () => goToFrame(1) },
    { separator: true as const },
    { label: 'Previous edit', disabled: project === null, onSelect: () => goToEdit(-1) },
    { label: 'Next edit', disabled: project === null, onSelect: () => goToEdit(1) },
    { label: 'Previous second', disabled: project === null, onSelect: () => goToSecond(-1) },
    { label: 'Next second', disabled: project === null, onSelect: () => goToSecond(1) },
    { separator: true as const },
    { label: 'Selected clip start', disabled: clip === undefined, onSelect: () => goToClip('start') },
    { label: 'Selected clip end', disabled: clip === undefined, onSelect: () => goToClip('end') },
    { separator: true as const },
    { label: 'Project beginning', disabled: project === null, onSelect: () => goToProject('start') },
    { label: 'Project end', disabled: project === null, onSelect: () => goToProject('end') },
  ];

  const recentItems =
    recent.length === 0
      ? [{ label: 'No recent films yet', disabled: true }]
      : recent.map((entry) => ({
          label: entry.name,
          radio: true,
          checked: entry.dir === dir,
          onSelect: () => {
            window.location.hash = `#/p/${encodeURIComponent(entry.dir)}`;
          },
        }));

  const menus: Menu[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New film', shortcut: 'Ctrl N', disabled: creating, onSelect: () => void newProject() },
        { separator: true },
        { label: 'Open film…', shortcut: 'Ctrl O', onSelect: openProject },
        { label: 'Open recent', submenu: recentItems },
        { separator: true },
        { label: 'Import media…', shortcut: 'Ctrl I', disabled: project === null, onSelect: importMedia },
        { label: 'Export…', shortcut: 'Ctrl E', disabled: project === null, onSelect: () => setSideTab('export') },
        { separator: true },
        { label: 'Save project', shortcut: 'Ctrl S', disabled: project === null, onSelect: saveProject },
        { label: 'Project settings…', disabled: project === null, onSelect: projectSettings },
        { separator: true },
        { label: 'Preferences…', shortcut: 'Ctrl ⇧ ,', onSelect: preferences },
        { label: 'Keyboard shortcuts', shortcut: 'Ctrl Alt K', onSelect: () => setHelp('shortcuts') },
        { separator: true },
        { label: 'Return to project library', onSelect: returnToLibrary },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl Z', disabled: project === null, onSelect: () => void store.getState().undo() },
        {
          label: 'Redo',
          shortcut: 'Ctrl Y',
          disabled: project === null,
          onSelect: () => void store.getState().redo(),
        },
        { separator: true },
        { label: 'Cut', shortcut: 'Ctrl X', disabled: clip === undefined || locked, onSelect: cut },
        { label: 'Copy', shortcut: 'Ctrl C', disabled: clip === undefined, onSelect: copy },
        { label: 'Paste', shortcut: 'Ctrl V', disabled: !canPaste, onSelect: paste },
        { label: 'Duplicate', shortcut: 'Ctrl D', disabled: clip === undefined || locked, onSelect: duplicate },
        { separator: true },
        { label: 'Delete', shortcut: 'Del', disabled: !canDelete, onSelect: remove },
        { label: 'Ripple delete', shortcut: '⇧ Del', disabled: !canDelete, onSelect: rippleDelete },
        { label: 'Close gap', shortcut: 'Alt Del', disabled: !canCloseGap, onSelect: closeGap },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: playing ? 'Pause' : 'Play', shortcut: 'Space', disabled: project === null, onSelect: play },
        { label: 'Stop', shortcut: 'Ctrl /', disabled: project === null, onSelect: stop },
        { separator: true },
        { label: 'Go to', disabled: project === null, submenu: goToItems },
        { separator: true },
        { label: fullscreen ? 'Restore' : 'Full screen', shortcut: 'Alt Enter', disabled: project === null, onSelect: () => void toggleFullscreen() },
        { separator: true },
        { label: 'Safe zones', checked: safeZones, onSelect: () => setSafeZones((value) => !value) },
        { label: 'Transparency grid', checked: grid, onSelect: () => setGrid((value) => !value) },
        { separator: true },
        {
          label: 'Timeline zoom',
          submenu: [
            { label: 'Fit', onSelect: fitTimeline },
            { separator: true },
            ...ZOOM_PRESETS.map((percent) => ({
              label: `${percent}%`,
              radio: true,
              checked: Math.abs(zoom - percent / 100) < 0.005,
              onSelect: () => zoomTo(percent / 100),
            })),
          ],
        },
        { separator: true },
        { label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', onSelect: toggle },
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      items: [{ label: 'Plugins', onSelect: () => showWorkspace('plugins') }],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Keyboard shortcuts', onSelect: () => setHelp('shortcuts') },
        { label: 'About Xuemint Studio', onSelect: () => setHelp('about') },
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
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => void store.getState().redo()} title="Redo (Ctrl Y)">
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
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={project === null} onClick={addTitle} title="Add title at the playhead">
          <Icon name="text" />
          <span className="toolbar__label">Text</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={importMedia} title="Add audio from this computer">
          <Icon name="music" />
          <span className="toolbar__label">Audio</span>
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
            {workspace === 'plugins' ? (
              <div className="editor__plugins">
                <ActivityRail section={workspace} onSelect={showWorkspace} onPreferences={preferences} />
                <PluginsWorkspace
                  client={client}
                  dir={dir}
                  onBack={() => showWorkspace('media')}
                  backLabel="Back to film"
                />
              </div>
            ) : workspace === 'canvas' ? (
              <div className="editor__canvas">
                <ActivityRail section={workspace} onSelect={showWorkspace} onPreferences={preferences} />
                <CanvasWorkspace
                  store={store}
                  dir={dir}
                  seed={canvasSeed}
                  onSeedUsed={() => setCanvasSeed(null)}
                  onInsertAsset={(asset) => requestMedia(asset, {})}
                />
              </div>
            ) : (
              <>
                <div className="editor__docks" style={{ '--dock-width': `${panelWidth}px` } as React.CSSProperties}>
                  <aside
                    className="dock dock--media"
                    aria-label="Media"
                    data-testid="media-placeholder"
                  >
                    <ActivityRail section={workspace} onSelect={showWorkspace} onPreferences={preferences} />
                    <div className="dock__workspace">
                      {workspace === 'media' ? (
                        <MediaPool
                          store={store}
                          dir={dir}
                          client={client}
                          onInsert={(asset) => requestMedia(asset, {})}
                          onCanvas={(asset) => {
                            setCanvasSeed({ assetId: asset.id, token: Date.now() });
                            showWorkspace('canvas');
                          }}
                        />
                      ) : isLibrarySection(workspace) ? (
                        <LibraryPanel
                          store={store}
                          dir={dir}
                          client={client}
                          section={workspace}
                          onInsert={(asset) => placeMedia(asset, {}, false)}
                        />
                      ) : null}
                    </div>
                  </aside>
                  <section className="dock dock--stage" aria-label="Player" data-testid="stage-placeholder">
                    <header className="dock__head">
                      <span className="dock__title">Player</span>
                      <span className="dock__meta">{project.width} × {project.height} · {project.fps} fps</span>
                    </header>
                    <Stage store={store} dir={dir} safeZones={safeZones} grid={grid} />
                    <Transport store={store} onFullscreen={() => void toggleFullscreen()} />
                  </section>
                  <aside className="dock dock--inspector" aria-label="Inspector and panels" data-testid="inspector-placeholder">
                    <div
                      className="dock__resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize panels"
                      onPointerDown={startDockResize}
                      onPointerMove={moveDockResize}
                      onPointerUp={endDockResize}
                      onPointerCancel={endDockResize}
                    />
                    <SidePanel
                      store={store}
                      dir={dir}
                      tab={sideTab}
                      client={client}
                      overlayOpen={overlayOpen}
                      onTabChange={setSideTab}
                      onSettings={() => setDialog('settings')}
                    />
                  </aside>
                </div>
                <section className="timeline-dock" data-testid="timeline-placeholder" aria-label="Timeline dock">
                  <ConflictBanner store={store} />
                  <TimelineDock
                    store={store}
                    dir={dir}
                    onSplit={split}
                    onDelete={remove}
                    onUndo={() => void store.getState().undo()}
                    onRedo={() => void store.getState().redo()}
                    onAddTitle={addTitle}
                    onImportMedia={importMedia}
                    onAssetDrop={(asset, trackId, start) => requestMedia(asset, { trackId, start })}
                  />
                </section>
              </>
            )}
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
      {pendingMedia !== null && project !== null ? (
        <MediaMismatchDialog
          asset={pendingMedia.asset}
          project={project}
          onChoose={chooseMediaFit}
        />
      ) : null}
      {dialog === 'open' ? (
        <OpenProjectDialog
          client={client}
          currentDir={dir}
          onOpen={(next) => {
            setDialog(null);
            window.location.hash = `#/p/${encodeURIComponent(next)}`;
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'settings' && project !== null ? (
        <ProjectSettingsDialog project={project} store={store} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}