import { useState } from 'react';
import { compDuration, durationOf, newId, type Asset, type Track } from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { clipFor } from '../app/useShortcuts.js';
import { Icon } from '../components/Icon.js';
import { FlyoutMenu, type MenuPoint } from '../components/FlyoutMenu.js';
import type { MenuItem } from '../app/menu.js';
import { usePlural, useT, type MessageKey } from '../i18n/index.js';
import { fitTimelineZoom } from './model.js';
import { Timeline } from './Timeline.js';
import { GroupBar } from './GroupBar.js';
import { TrackManagerDialog } from './TrackManagerDialog.js';

type TrackHeight = 'compact' | 'standard' | 'tall';
const HEIGHTS: Record<TrackHeight, number> = { compact: 40, standard: 56, tall: 84 };
const HEIGHT_KEYS: Record<TrackHeight, MessageKey> = {
  compact: 'timeline.heightCompact',
  standard: 'timeline.heightStandard',
  tall: 'timeline.heightTall',
};

export function TimelineDock({
  store,
  dir,
  onSplit,
  onDelete,
  onUndo,
  onRedo,
  onAddTitle,
  onAddAdjustment,
  onAddComp,
  onImportMedia,
  onAssetDrop,
  onNudge,
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  onSplit?: () => void;
  onDelete?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onAddTitle?: () => void;
  onAddAdjustment?: () => void;
  onAddComp?: () => void;
  onImportMedia?: () => void;
  onAssetDrop?: (asset: Asset, trackId: string, start: number) => void;
  onNudge?: (kind: 'slip' | 'slide' | 'roll', direction: -1 | 1) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const zoom = useStore(store, (state) => state.zoom);
  const snapMarkers = useStore(store, (state) => state.snapMarkers);
  const editingComp = useStore(store, (state) => state.editingComp);
  const [height, setHeight] = useState<TrackHeight>('standard');
  const [manager, setManager] = useState(false);
  const [menu, setMenu] = useState<{ point: MenuPoint; trackId?: string } | null>(null);
  const [nudgeMenu, setNudgeMenu] = useState<MenuPoint | null>(null);
  const t = useT();
  const plural = usePlural();
  if (project === null) return null;

  const comp = editingComp === null ? undefined : (project.compositions ?? []).find((candidate) => candidate.id === editingComp);
  const tracks = comp === undefined ? project.tracks : comp.tracks;
  const duration = comp === undefined ? durationOf(project) : compDuration(comp);
  const clip = clipFor(project, selection, playhead, editingComp);
  const selectedTrack = selection === null ? undefined : tracks.find((track) => track.id === selection.trackId);
  const locked = selectedTrack?.locked === true;
  const canSplit = clip !== undefined && !locked && playhead > clip.start && playhead < clip.start + clip.duration;
  const canDelete = clip !== undefined && !locked;
  const targetTrack = menu?.trackId === undefined ? undefined : tracks.find((track) => track.id === menu.trackId);
  const deleteTarget = targetTrack ?? selectedTrack;
  const emptyTracks = tracks.filter((track) => track.clips.length === 0 && !track.locked);
  const allLocked = tracks.length > 0 && tracks.every((track) => track.locked);

  const openAt = (x: number, y: number, trackId?: string): void => setMenu({ point: { x, y }, trackId });
  const openFrom = (event: { currentTarget: HTMLElement }, trackId?: string): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    openAt(rect.left, rect.bottom + 4, trackId);
  };
  const addTrack = (kind: Track['kind']): void => {
    void store.getState().apply([{ op: 'track.add', args: { id: newId('trk'), kind, ...(comp === undefined ? {} : { comp: comp.id }) } }]);
  };
  const deleteTrack = (): void => {
    if (deleteTarget === undefined || deleteTarget.locked) return;
    void store.getState().apply([{ op: 'track.remove', args: { trackId: deleteTarget.id, force: true } }]);
  };
  const deleteEmpty = (): void => {
    if (emptyTracks.length === 0) return;
    void store.getState().apply(emptyTracks.map((track) => ({ op: 'track.remove', args: { trackId: track.id, force: true } })));
  };
  const lockAll = (): void => {
    const ops = tracks
      .filter((track) => track.locked !== !allLocked)
      .map((track) => ({ op: 'track.update', args: { trackId: track.id, locked: !allLocked } }));
    if (ops.length > 0) void store.getState().apply(ops);
  };
  const heightItems: MenuItem[] = (Object.keys(HEIGHTS) as TrackHeight[]).map((preset) => ({
    label: t(HEIGHT_KEYS[preset]),
    checked: height === preset,
    radio: true,
    onSelect: () => setHeight(preset),
  }));
  const items: MenuItem[] = [
    { label: t('timeline.addVideoTrack'), onSelect: () => addTrack('video') },
    { label: t('timeline.addAudioTrack'), onSelect: () => addTrack('audio') },
    { label: t('timeline.addCaptionTrack'), onSelect: () => addTrack('caption') },
    { separator: true },
    {
      label: t('timeline.deleteSelectedTrack'),
      disabled: deleteTarget === undefined || deleteTarget.locked,
      onSelect: deleteTrack,
    },
    { label: t('timeline.deleteEmptyTracks'), disabled: emptyTracks.length === 0, onSelect: deleteEmpty },
    { separator: true },
    { label: t('timeline.adjustTrackHeight'), submenu: heightItems },
    { label: t('timeline.openTrackManager'), onSelect: () => setManager(true) },
    { separator: true },
    { label: allLocked ? t('timeline.unlockAllTracks') : t('timeline.lockAllTracks'), disabled: tracks.length === 0, onSelect: lockAll },
    { label: t('timeline.snapMarkersTitle'), checked: snapMarkers, onSelect: () => store.getState().toggleSnapMarkers() },
  ];

  const canNudge = clip !== undefined && !locked && onNudge !== undefined;
  const runNudge = (kind: 'slip' | 'slide' | 'roll', direction: -1 | 1): void => {
    setNudgeMenu(null);
    setMenu(null);
    onNudge?.(kind, direction);
  };
  const nudgeItems: MenuItem[] = [
    { label: t('timeline.slipLeft'), shortcut: 'Alt ←', disabled: !canNudge, onSelect: () => runNudge('slip', -1) },
    { label: t('timeline.slipRight'), shortcut: 'Alt →', disabled: !canNudge, onSelect: () => runNudge('slip', 1) },
    { separator: true },
    { label: t('timeline.slideLeft'), shortcut: 'Alt Shift ←', disabled: !canNudge, onSelect: () => runNudge('slide', -1) },
    { label: t('timeline.slideRight'), shortcut: 'Alt Shift →', disabled: !canNudge, onSelect: () => runNudge('slide', 1) },
    { separator: true },
    { label: t('timeline.rollLeft'), shortcut: 'Ctrl Alt ←', disabled: !canNudge, onSelect: () => runNudge('roll', -1) },
    { label: t('timeline.rollRight'), shortcut: 'Ctrl Alt →', disabled: !canNudge, onSelect: () => runNudge('roll', 1) },
  ];
  return (
    <>
      <header className="timeline-head">
        <button
          type="button"
          className="timeline-head__options"
          aria-label={t('timeline.options')}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          title={t('timeline.options')}
          onClick={(event) => openFrom(event)}
        >
          <Icon name="menu" size={14} />
        </button>
        {comp === undefined ? (
          <div className="timeline-head__title">
            <Icon name="split" size={13} />
            <h2>{t('timeline.title')}</h2>
            <span>{plural('common.track', tracks.length)}</span>
          </div>
        ) : (
          <div className="timeline-head__title timeline-head__title--comp" data-testid="comp-breadcrumb">
            <button type="button" className="timeline-head__back" onClick={() => store.getState().setEditingComp(null)} title={t('timeline.backToFilm')} aria-label={t('timeline.backToFilm')}>
              <Icon name="chevron" size={12} />
            </button>
            <button type="button" className="timeline-head__crumb" onClick={() => store.getState().setEditingComp(null)}>{t('timeline.filmCrumb')}</button>
            <span className="timeline-head__sep" aria-hidden="true">/</span>
            <Icon name="film" size={13} />
            <h2>{comp.name}</h2>
            <span>{plural('common.track', tracks.length)}</span>
          </div>
        )}
        <button
          type="button"
          className="timeline-tool timeline-tool--nudge"
          aria-label={t('timeline.nudgeAria')}
          aria-haspopup="menu"
          aria-expanded={nudgeMenu !== null}
          title={t('timeline.nudgeTitle')}
          disabled={!canNudge}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setNudgeMenu({ x: rect.left, y: rect.bottom + 4 });
          }}
        >
          {t('timeline.nudge')}
        </button>
        <button
          type="button"
          className={`timeline-tool timeline-tool--snap${snapMarkers ? ' timeline-tool--active' : ''}`}
          aria-label={t('timeline.snapMarkersTitle')}
          aria-pressed={snapMarkers}
          title={t('timeline.snapMarkersTitle')}
          onClick={() => store.getState().toggleSnapMarkers()}
        >
          {t('timeline.snapMarkers')}
        </button>
        <div className="timeline-tools" role="toolbar" aria-label={t('timeline.toolsAria')}>
          <button type="button" className="timeline-tool timeline-tool--active" aria-label={t('timeline.selectTool')} title={t('timeline.selectTool')} aria-pressed="true">
            <Icon name="cursor" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label={t('menu.undo')} title={t('editor.undoTitle')} disabled={onUndo === undefined} onClick={onUndo}>
            <Icon name="undo" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label={t('menu.redo')} title={t('editor.redoTitle')} disabled={onRedo === undefined} onClick={onRedo}>
            <Icon name="redo" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label={t('timeline.splitSelected')} title={t('editor.splitTitle')} disabled={!canSplit || onSplit === undefined} onClick={onSplit}>
            <Icon name="split" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label={t('timeline.deleteClip')} title={t('editor.deleteClipTitle')} disabled={!canDelete || onDelete === undefined} onClick={onDelete}>
            <Icon name="trash" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label={t('timeline.addTitle')} title={t('timeline.addTitleAtPlayhead')} disabled={onAddTitle === undefined} onClick={onAddTitle}>
            <Icon name="text" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label={t('timeline.addAdjustment')} title={t('timeline.addAdjustmentAtPlayhead')} disabled={onAddAdjustment === undefined} onClick={onAddAdjustment}>
            <Icon name="sliders" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label={t('timeline.addComp')} title={t('timeline.addCompTitle')} disabled={onAddComp === undefined} onClick={onAddComp}>
            <Icon name="film" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label={t('timeline.importAudio')} title={t('editor.importMediaTitle')} disabled={onImportMedia === undefined} onClick={onImportMedia}>
            <Icon name="music" size={13} />
          </button>
        </div>
        <div className="timeline-head__zoom" aria-label={t('timeline.zoomAria')}>
          <button type="button" className="icon-button" aria-label={t('timeline.fitTimeline')} title={t('timeline.fitTimeline')} onClick={() => {
            const width = document.querySelector<HTMLElement>('#timeline')?.clientWidth ?? window.innerWidth;
            store.getState().setZoom(fitTimelineZoom(duration, width));
          }}>
            <Icon name="fit" size={13} />
          </button>
          <button type="button" className="icon-button" aria-label={t('timeline.zoomOut')} onClick={() => store.getState().setZoom(zoom / 1.25)}>
            <Icon name="minus" />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" className="icon-button" aria-label={t('timeline.zoomIn')} onClick={() => store.getState().setZoom(zoom * 1.25)}>
            <Icon name="plus" />
          </button>
        </div>
      </header>
      {comp === undefined ? <GroupBar store={store} /> : null}
      <Timeline
        store={store}
        dir={dir}
        trackHeight={HEIGHTS[height]}
        onTrackMenu={(trackId, x, y) => openAt(x, y, trackId)}
        onEmptyMenu={(x, y) => openAt(x, y)}
        onAssetDrop={onAssetDrop}
      />
      {nudgeMenu === null ? null : (
        <FlyoutMenu
          key={`nudge:${nudgeMenu.x}:${nudgeMenu.y}`}
          point={nudgeMenu}
          items={nudgeItems}
          label={t('timeline.nudgeOptions')}
          onClose={() => setNudgeMenu(null)}
        />
      )}
      {menu === null ? null : (
        <FlyoutMenu
          key={`${menu.point.x}:${menu.point.y}:${menu.trackId ?? ''}`}
          point={menu.point}
          items={[...items, { separator: true as const }, ...nudgeItems]}
          label={t('timeline.options')}
          onClose={() => setMenu(null)}
        />
      )}
      {manager ? <TrackManagerDialog store={store} onClose={() => setManager(false)} /> : null}
    </>
  );
}