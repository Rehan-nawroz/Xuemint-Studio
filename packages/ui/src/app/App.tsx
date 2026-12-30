import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { durationOf, evaluateKeyframes, newId, type Asset, type Clip, type Project } from '@xuemint/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { StudioClient } from '../api/client.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { HelpDialog } from '../components/HelpDialog.js';
import { Icon } from '../components/Icon.js';
import { Toast } from '../components/Toast.js';
import { Home } from '../pages/Home.js';
import { createEditorStore } from '../store/editor.js';
import { Stage, type ScopeMode } from '../preview/Stage.js';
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
import { addShapeOps } from '../timeline/add-shape.js';
import { addParticleOps } from '../timeline/add-particle.js';
import { addAdjustmentOps } from '../timeline/add-adjustment.js';
import { fitTimelineZoom } from '../timeline/model.js';
import { useHashRoute } from './useHashRoute.js';
import { StatusBar } from './StatusBar.js';
import { StudioMenu } from './StudioMenu.js';
import type { Menu } from './menu.js';
import { StudioTitleBar } from './StudioTitleBar.js';
import { usePlural, useT } from '../i18n/index.js';
import { clipFor, trackOfClip, useShortcuts, type EditorShortcutCommands } from './useShortcuts.js';
import { CompsPanel } from '../comps/CompsPanel.js';
import { TemplatesPanel } from '../templates/TemplatesPanel.js';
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
  return trackOfClip(project, clipId);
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
      <Settings client={api} initialSection={route.section} />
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
  const editingComp = useStore(store, (state) => state.editingComp);
  const [sideTab, setSideTab] = useState<SideTab>('inspector');
  const t = useT();
  const plural = usePlural();
  const [workspace, setWorkspace] = useState<WorkspaceSection>(readWorkspaceSection);
  const [dockWidth, setDockWidth] = useState(readDockWidth);
  const [chatWidth, setChatWidth] = useState(readChatWidth);
  /* The chat card reads best wide; the form panels keep the width the person chose. */
  const chatOpen = sideTab === 'chat';
  const panelWidth = chatOpen ? chatWidth : dockWidth;
  const dockResize = useRef<{ startX: number; width: number; chat: boolean } | null>(null);
  const [help, setHelp] = useState<'shortcuts' | 'about' | null>(null);
  const [dialog, setDialog] = useState<'open' | 'settings' | null>(null);
  const [compsOpen, setCompsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [clipboard, setClipboard] = useState<{ clip: Clip; trackId: string } | null>(null);
  const [recent, setRecent] = useState<RecentProject[]>(() => readRecentProjects());
  const [safeZones, setSafeZones] = useState(false);
  const [grid, setGrid] = useState(false);
  const [scopes, setScopes] = useState<ScopeMode>('off');
  const [fullscreen, setFullscreen] = useState(false);
  const [skipMediaFit, setSkipMediaFit] = useState(readMediaFitSkip);
  const [pendingMedia, setPendingMedia] = useState<{ asset: Asset; target: MediaTarget } | null>(null);
  const [canvasSeed, setCanvasSeed] = useState<{ assetId: string; token: number } | null>(null);

  useEffect(() => {
    void store.getState().load(dir);
  }, [store, dir]);

  useEffect(() => {
    const showBrowser = (): void => setSideTab('browser');
    window.addEventListener('xuemint:show-browser', showBrowser);
    return () => window.removeEventListener('xuemint:show-browser', showBrowser);
  }, []);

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

  const clip = project === null ? undefined : clipFor(project, selection, playhead, editingComp);
  const clipTrack = project !== null && clip !== undefined ? trackOf(project, clip.id) : undefined;
  const selectedTextId =
    project === null || selection === null
      ? null
      : [...project.tracks, ...(project.compositions ?? []).flatMap((comp) => comp.tracks)]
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
  const overlayOpen = dialog !== null || help !== null || pendingMedia !== null || compsOpen || templatesOpen;

  function currentSelection(): { clip: Clip; trackId: string } | null {
    const state = store.getState();
    if (state.project === null) return null;
    const found = clipFor(state.project, state.selection, state.playhead, state.editingComp);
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

  function addShape(): void {
    const state = store.getState();
    if (state.project === null) return;
    const placement = addShapeOps(state.project, state.playhead);
    void state.apply(placement.ops).then((saved) => {
      if (!saved) return;
      state.select(placement.trackId, placement.clipId);
      setSideTab('inspector');
    });
  }

  function addParticles(): void {
    const state = store.getState();
    if (state.project === null) return;
    const placement = addParticleOps(state.project, state.playhead);
    void state.apply(placement.ops).then((saved) => {
      if (!saved) return;
      state.select(placement.trackId, placement.clipId);
      setSideTab('inspector');
    });
  }

  function addAdjustment(): void {
    const state = store.getState();
    if (state.project === null) return;
    const placement = addAdjustmentOps(state.project, state.playhead);
    void state.apply(placement.ops).then((saved) => {
      if (!saved) return;
      state.select(placement.trackId, placement.clipId);
      setSideTab('inspector');
    });
  }

  function addComp(): void {
    const state = store.getState();
    if (state.project === null) return;
    const id = newId('cmp');
    const name = t('comps.namePlaceholder', { n: (state.project.compositions ?? []).length + 1 });
    void state.apply([{ op: 'comp.add', args: { id, name } }]).then((saved) => {
      if (!saved) return;
      state.setEditingComp(id);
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
    const plan = buildMediaInsert(current, asset, target, state.playhead, match, state.editingComp);
    if (plan === null) {
      state.notify('error', t('toast.trackCannotAccept'));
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
    if (state.editingComp !== null || skipMediaFit || !mediaSettingsMismatch(state.project, asset)) {
      placeMedia(asset, target, false);
      return;
    }
    setPendingMedia({ asset, target });
  }

  function placeMediaBatch(assets: Asset[]): void {
    const state = store.getState();
    const current = state.project;
    if (current === null || assets.length === 0) return;
    const plan = buildMediaBatchInsert(current, assets, {}, state.playhead, state.editingComp);
    if (plan === null) {
      state.notify('error', t('toast.assetsCannotShareTarget'));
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
      store.getState().notify('error', t('toast.unlockCut'));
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
      state.notify('error', t('toast.noUnlockedPaste'));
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
      store.getState().notify('error', t('toast.unlockDuplicate'));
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
      state.notify('error', t('toast.unlockRipple'));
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
      state.notify('error', t('toast.unlockGap'));
      return;
    }
    const ops = closeGapOps(state.project, found.clip.id);
    if (ops.length === 0) {
      state.notify('info', t('toast.noGapBefore'));
      return;
    }
    void state.apply(ops);
  }

  function timeRemap(): void {
    const state = store.getState();
    const found = currentSelection();
    if (state.project === null || found === null) return;
    const target = found.clip;
    const track = trackOf(state.project, target.id);
    if (track?.locked === true || target.text !== null || target.nullObject) return;
    const keys = target.keyframes.speed ?? [];
    const at = Number(Math.min(target.duration, Math.max(0, state.playhead - target.start)).toFixed(2));
    if (keys.some((key) => Math.abs(key.at - at) < 0.005)) return;
    const value = Number(evaluateKeyframes(keys, target.speed, at).toFixed(2));
    const next = [...keys, { at, value, ease: 'linear' as const }].sort((a, b) => a.at - b.at);
    void state.apply([{ op: 'clip.update', args: { clipId: target.id, keyframes: { ...target.keyframes, speed: next } } }]);
  }

  function nudgeClip(kind: 'slip' | 'slide' | 'roll', direction: -1 | 1): void {
    const state = store.getState();
    const found = currentSelection();
    if (state.project === null || found === null) return;
    const track = trackOf(state.project, found.clip.id);
    if (track?.locked === true) {
      state.notify('error', t('toast.unlockNudge'));
      return;
    }
    const op: 'clip.slip' | 'clip.slide' | 'clip.roll' = kind === 'slip' ? 'clip.slip' : kind === 'slide' ? 'clip.slide' : 'clip.roll';
    const by = direction / state.project.fps;
    void state.apply([{ op, args: { clipId: found.clip.id, by } }]);
  }
  function saveProject(): void {
    if (store.getState().project === null) return;
    store.getState().notify('info', t('toast.allSaved'));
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
        store.getState().notify('error', t('toast.couldNotLeaveFs'));
      }
      return;
    }
    if (typeof dock.requestFullscreen !== 'function') {
      store.getState().notify('error', t('toast.fsUnavailable'));
      return;
    }
    try {
      await dock.requestFullscreen();
    } catch {
      store.getState().notify('error', t('toast.fsUnavailable'));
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
      store.getState().notify('error', t('toast.couldNotCreateFilm', { error: describeError(failure) }));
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
    timeRemap,
    stop,
  };
  useShortcuts(store, commands);

  const goToItems = [
    { label: t('menu.prevFrame'), disabled: project === null, onSelect: () => goToFrame(-1) },
    { label: t('menu.nextFrame'), disabled: project === null, onSelect: () => goToFrame(1) },
    { separator: true as const },
    { label: t('menu.prevEdit'), disabled: project === null, onSelect: () => goToEdit(-1) },
    { label: t('menu.nextEdit'), disabled: project === null, onSelect: () => goToEdit(1) },
    { label: t('menu.prevSecond'), disabled: project === null, onSelect: () => goToSecond(-1) },
    { label: t('menu.nextSecond'), disabled: project === null, onSelect: () => goToSecond(1) },
    { separator: true as const },
    { label: t('menu.clipStart'), disabled: clip === undefined, onSelect: () => goToClip('start') },
    { label: t('menu.clipEnd'), disabled: clip === undefined, onSelect: () => goToClip('end') },
    { separator: true as const },
    { label: t('menu.projectStart'), disabled: project === null, onSelect: () => goToProject('start') },
    { label: t('menu.projectEnd'), disabled: project === null, onSelect: () => goToProject('end') },
  ];

  const recentItems =
    recent.length === 0
      ? [{ label: t('menu.noRecentFilms'), disabled: true }]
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
      label: t('menu.file'),
      items: [
        { label: t('menu.newFilm'), shortcut: 'Ctrl N', disabled: creating, onSelect: () => void newProject() },
        { separator: true },
        { label: t('menu.openFilm'), shortcut: 'Ctrl O', onSelect: openProject },
        { label: t('menu.openRecent'), submenu: recentItems },
        { separator: true },
        { label: t('menu.importMedia'), shortcut: 'Ctrl I', disabled: project === null, onSelect: importMedia },
        { label: t('menu.exportEllipsis'), shortcut: 'Ctrl E', disabled: project === null, onSelect: () => setSideTab('export') },
        { separator: true },
        { label: t('menu.saveProject'), shortcut: 'Ctrl S', disabled: project === null, onSelect: saveProject },
        { label: t('menu.projectSettings'), disabled: project === null, onSelect: projectSettings },
        { separator: true },
        { label: t('menu.preferencesEllipsis'), shortcut: 'Ctrl ⇧ ,', onSelect: preferences },
        { label: t('menu.keyboardShortcuts'), shortcut: 'Ctrl Alt K', onSelect: () => setHelp('shortcuts') },
        { separator: true },
        { label: t('menu.returnToLibrary'), onSelect: returnToLibrary },
      ],
    },
    {
      id: 'edit',
      label: t('menu.edit'),
      items: [
        { label: t('menu.undo'), shortcut: 'Ctrl Z', disabled: project === null, onSelect: () => void store.getState().undo() },
        {
          label: t('menu.redo'),
          shortcut: 'Ctrl Y',
          disabled: project === null,
          onSelect: () => void store.getState().redo(),
        },
        { separator: true },
        { label: t('menu.cut'), shortcut: 'Ctrl X', disabled: clip === undefined || locked, onSelect: cut },
        { label: t('menu.copy'), shortcut: 'Ctrl C', disabled: clip === undefined, onSelect: copy },
        { label: t('menu.paste'), shortcut: 'Ctrl V', disabled: !canPaste, onSelect: paste },
        { label: t('menu.duplicate'), shortcut: 'Ctrl D', disabled: clip === undefined || locked, onSelect: duplicate },
        { separator: true },
        { label: t('menu.delete'), shortcut: 'Del', disabled: !canDelete, onSelect: remove },
        { label: t('menu.rippleDelete'), shortcut: '⇧ Del', disabled: !canDelete, onSelect: rippleDelete },
        { label: t('menu.closeGap'), shortcut: 'Alt Del', disabled: !canCloseGap, onSelect: closeGap },
        { separator: true },
        { label: t('menu.timeRemap'), shortcut: 'Ctrl Alt T', disabled: clip === undefined || locked || clip.text !== null, onSelect: timeRemap },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [
        { label: playing ? t('menu.pause') : t('menu.play'), shortcut: 'Space', disabled: project === null, onSelect: play },
        { label: t('menu.stop'), shortcut: 'Ctrl /', disabled: project === null, onSelect: stop },
        { separator: true },
        { label: t('menu.goTo'), disabled: project === null, submenu: goToItems },
        { separator: true },
        { label: fullscreen ? t('menu.restore') : t('menu.fullscreen'), shortcut: 'Alt Enter', disabled: project === null, onSelect: () => void toggleFullscreen() },
        { separator: true },
        { label: t('menu.safeZones'), checked: safeZones, onSelect: () => setSafeZones((value) => !value) },
        { label: t('menu.transparencyGrid'), checked: grid, onSelect: () => setGrid((value) => !value) },
        {
          label: t('menu.scopes'),
          submenu: (
            [
              ['off', 'menu.scopesOff'],
              ['histogram', 'menu.scopesHistogram'],
              ['waveform', 'menu.scopesWaveform'],
              ['vectorscope', 'menu.scopesVectorscope'],
            ] as const
          ).map(([mode, key]) => ({
            label: t(key),
            radio: true,
            checked: scopes === mode,
            onSelect: () => setScopes(mode),
          })),
        },
        { separator: true },
        {
          label: t('menu.timelineZoom'),
          submenu: [
            { label: t('common.fit'), onSelect: fitTimeline },
            { separator: true },
            ...ZOOM_PRESETS.map((percent) => ({
              label: `${percent}%`,
              radio: true,
              checked: Math.abs(zoom - percent / 100) < 0.005,
              onSelect: () => zoomTo(percent / 100),
            })),
          ],
        },
      ],
    },
    {
      id: 'tools',
      label: t('menu.tools'),
      items: [{ label: t('menu.plugins'), onSelect: () => showWorkspace('plugins') }],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { label: t('menu.keyboardShortcuts'), onSelect: () => setHelp('shortcuts') },
        { label: t('menu.about'), onSelect: () => setHelp('about') },
      ],
    },
  ];

  return (
    <div className="studio studio--editor" data-automation-id="studio-editor">
      <SkipLink />
      <StudioTitleBar
        context={project?.name ?? (status === 'error' ? t('editor.project') : t('editor.openingProject'))}
        badge={project === null ? undefined : t('common.revShort', { rev: project.revision })}
        meta={project === null ? undefined : `${project.width}×${project.height}`}
      />
      <StudioMenu menus={menus} />
      <div className="toolbar" role="toolbar" aria-label={t('editor.toolsAria')} data-automation-id="toolbar">
        <a className="toolbar__button" href="#/" title={t('menu.projectLibrary')}>
          <Icon name="library" />
          <span className="toolbar__label">{t('editor.library')}</span>
        </a>
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => void store.getState().undo()} title={t('editor.undoTitle')}>
          <Icon name="undo" />
          <span className="toolbar__label">{t('menu.undo')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => void store.getState().redo()} title={t('editor.redoTitle')}>
          <Icon name="redo" />
          <span className="toolbar__label">{t('menu.redo')}</span>
        </button>
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={!canSplit} onClick={split} title={t('editor.splitTitle')}>
          <Icon name="split" />
          <span className="toolbar__label">{t('editor.split')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={!canDelete} onClick={remove} title={t('editor.deleteClipTitle')}>
          <Icon name="trash" />
          <span className="toolbar__label">{t('common.delete')}</span>
        </button>
        <span className="toolbar__divider" aria-hidden="true" />
        <button type="button" className="toolbar__button" disabled={project === null} onClick={addTitle} title={t('editor.addTitleTitle')}>
          <Icon name="text" />
          <span className="toolbar__label">{t('editor.text')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={addShape} title={t('editor.addShapeTitle')}>
          <Icon name="shape" />
          <span className="toolbar__label">{t('editor.shape')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={addParticles} title={t('editor.addParticlesTitle')}>
          <Icon name="particles" />
          <span className="toolbar__label">{t('editor.particles')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={addAdjustment} title={t('editor.addAdjustmentTitle')}>
          <Icon name="sliders" />
          <span className="toolbar__label">{t('editor.adjustment')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => setCompsOpen(true)} title={t('editor.compsTitle')}>
          <Icon name="film" />
          <span className="toolbar__label">{t('editor.comps')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={() => setTemplatesOpen(true)} title={t('editor.templatesTitle')}>
          <Icon name="canvas" />
          <span className="toolbar__label">{t('editor.templates')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={importMedia} title={t('editor.addAudioTitle')}>
          <Icon name="music" />
          <span className="toolbar__label">{t('editor.audio')}</span>
        </button>
        <button type="button" className="toolbar__button" disabled={project === null} onClick={importMedia} title={t('editor.importMediaTitle')}>
          <Icon name="import" />
          <span className="toolbar__label">{t('common.import')}</span>
        </button>
        <span className="toolbar__spacer" />
        <button type="button" className="toolbar__button toolbar__button--primary" disabled={project === null} onClick={() => setSideTab('export')}>
          <Icon name="export" />
          {t('common.export')}
        </button>
      </div>

      {status === 'error' ? (
        <main className="editor-state" id="editor-main" tabIndex={-1} data-automation-id="editor-main">
          <div className="editor-state__card" role="alert">
            <Icon name="film" size={22} />
            <h1>{t('editor.unavailable')}</h1>
            <p>{notice?.message ?? t('editor.couldNotOpen', { dir })}</p>
            <a className="button" href="#/">{t('editor.backToLibrary')}</a>
          </div>
        </main>
      ) : project === null ? (
        <main className="editor-state" id="editor-main" tabIndex={-1} data-automation-id="editor-main">
          <div className="editor-state__card" role="status">
            <span className="loading-dot" aria-hidden="true" />
            <h1>{t('editor.openingProject')}</h1>
            <p>{t('editor.readingRevision')}</p>
          </div>
        </main>
      ) : (
        <>
          <main className={`editor${chatOpen ? ' editor--chat' : ''}`} id="editor-main" tabIndex={-1} data-automation-id="editor-main">
            <h1 className="sr-only">{t('editor.editorSrHeading', { name: project.name })}</h1>
            {workspace === 'plugins' ? (
              <div className="editor__plugins">
                <ActivityRail section={workspace} onSelect={showWorkspace} onPreferences={preferences} />
                <PluginsWorkspace
                  client={client}
                  dir={dir}
                  onBack={() => showWorkspace('media')}
                  backLabel={t('settings.backToFilm')}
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
                    aria-label={t('editor.mediaAria')}
                    data-testid="media-placeholder"
                    data-automation-id="media-panel"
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
                  <section className="dock dock--stage" aria-label={t('editor.player')} data-testid="stage-placeholder" data-automation-id="stage-panel">
                    <header className="dock__head">
                      <span className="dock__title">{t('editor.player')}</span>
                      <span className="dock__meta"><bdi>{project.width} × {project.height} · {t('common.fps', { fps: project.fps })}</bdi></span>
                    </header>
                    <Stage store={store} dir={dir} safeZones={safeZones} grid={grid} scopes={scopes} />
                    <Transport store={store} onFullscreen={() => void toggleFullscreen()} />
                  </section>
                  <aside className="dock dock--inspector" aria-label={t('editor.panelsAria')} data-testid="inspector-placeholder" data-automation-id="inspector-panel">
                    <div
                      className="dock__resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t('editor.resizePanelsAria')}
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
                <section className="timeline-dock" data-testid="timeline-placeholder" aria-label={t('editor.timelineDockAria')} data-automation-id="timeline-panel">
                  <ConflictBanner store={store} />
                  <TimelineDock
                    store={store}
                    dir={dir}
                    onSplit={split}
                    onDelete={remove}
                    onUndo={() => void store.getState().undo()}
                    onRedo={() => void store.getState().redo()}
                    onAddTitle={addTitle}
                    onAddAdjustment={addAdjustment}
                    onAddComp={addComp}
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
                <span className="statusbar__ready"><span className="status-dot" aria-hidden="true" />{t('app.localProject')}</span>
                <span>{plural('common.track', project.tracks.length)}</span>
                <span>{plural('common.clip', clips)}</span>
              </>
            }
            right={
              <>
                <span><bdi>{project.width}×{project.height}</bdi></span>
                <span><bdi>{t('common.fps', { fps: project.fps })}</bdi></span>
                <span>{t('common.revision', { rev: project.revision })}</span>
              </>
            }
          />
        </>
      )}

      {notice !== null ? (
        <Toast notice={notice} onDismiss={() => store.setState({ notice: null })} />
      ) : null}
      {help === null ? null : <HelpDialog kind={help} onClose={() => setHelp(null)} />}
      {compsOpen && project !== null ? <CompsPanel store={store} onClose={() => setCompsOpen(false)} /> : null}
      {templatesOpen && project !== null ? <TemplatesPanel store={store} onClose={() => setTemplatesOpen(false)} /> : null}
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