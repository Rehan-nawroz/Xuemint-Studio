import { useState } from 'react';
import { durationOf, newId, type Asset, type Track } from '@mintdit/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { clipFor } from '../app/useShortcuts.js';
import { Icon } from '../components/Icon.js';
import { FlyoutMenu, type MenuPoint } from '../components/FlyoutMenu.js';
import type { MenuItem } from '../app/menu.js';
import { formatTimecode } from '../preview/timecode.js';
import { fitTimelineZoom } from './model.js';
import { Timeline } from './Timeline.js';
import { TrackManagerDialog } from './TrackManagerDialog.js';

type TrackHeight = 'compact' | 'standard' | 'tall';
const HEIGHTS: Record<TrackHeight, number> = { compact: 40, standard: 56, tall: 84 };

export function TimelineDock({
  store,
  onSplit,
  onDelete,
  onUndo,
  onRedo,
  onAddTitle,
  onImportMedia,
  onAssetDrop,
  onNudge,
}: {
  store: StoreApi<EditorState>;
  onSplit?: () => void;
  onDelete?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onAddTitle?: () => void;
  onImportMedia?: () => void;
  onAssetDrop?: (asset: Asset, trackId: string, start: number) => void;
  onNudge?: (kind: 'slip' | 'slide' | 'roll', direction: -1 | 1) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const zoom = useStore(store, (state) => state.zoom);
  const [height, setHeight] = useState<TrackHeight>('standard');
  const [manager, setManager] = useState(false);
  const [menu, setMenu] = useState<{ point: MenuPoint; trackId?: string } | null>(null);
  const [nudgeMenu, setNudgeMenu] = useState<MenuPoint | null>(null);
  if (project === null) return null;

  const duration = durationOf(project);
  const clip = clipFor(project, selection, playhead);
  const selectedTrack = selection === null ? undefined : project.tracks.find((track) => track.id === selection.trackId);
  const locked = selectedTrack?.locked === true;
  const canSplit = clip !== undefined && !locked && playhead > clip.start && playhead < clip.start + clip.duration;
  const canDelete = clip !== undefined && !locked;
  const targetTrack = menu?.trackId === undefined ? undefined : project.tracks.find((track) => track.id === menu.trackId);
  const deleteTarget = targetTrack ?? selectedTrack;
  const emptyTracks = project.tracks.filter((track) => track.clips.length === 0 && !track.locked);
  const allLocked = project.tracks.length > 0 && project.tracks.every((track) => track.locked);

  const openAt = (x: number, y: number, trackId?: string): void => setMenu({ point: { x, y }, trackId });
  const openFrom = (event: { currentTarget: HTMLElement }, trackId?: string): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    openAt(rect.left, rect.bottom + 4, trackId);
  };
  const addTrack = (kind: Track['kind']): void => {
    void store.getState().apply([{ op: 'track.add', args: { id: newId('trk'), kind } }]);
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
    const ops = project.tracks
      .filter((track) => track.locked !== !allLocked)
      .map((track) => ({ op: 'track.update', args: { trackId: track.id, locked: !allLocked } }));
    if (ops.length > 0) void store.getState().apply(ops);
  };
  const heightItems: MenuItem[] = (Object.keys(HEIGHTS) as TrackHeight[]).map((preset) => ({
    label: preset[0]!.toUpperCase() + preset.slice(1),
    checked: height === preset,
    radio: true,
    onSelect: () => setHeight(preset),
  }));
  const items: MenuItem[] = [
    { label: 'Add Video Track', onSelect: () => addTrack('video') },
    { label: 'Add Audio Track', onSelect: () => addTrack('audio') },
    { label: 'Add Caption Track', onSelect: () => addTrack('caption') },
    { separator: true },
    {
      label: 'Delete Selected Track',
      disabled: deleteTarget === undefined || deleteTarget.locked,
      onSelect: deleteTrack,
    },
    { label: 'Delete Empty Tracks', disabled: emptyTracks.length === 0, onSelect: deleteEmpty },
    { separator: true },
    { label: 'Adjust Track Height', submenu: heightItems },
    { label: 'Open Track Manager', onSelect: () => setManager(true) },
    { separator: true },
    { label: allLocked ? 'Unlock All Tracks' : 'Lock All Tracks', disabled: project.tracks.length === 0, onSelect: lockAll },
  ];

  const canNudge = clip !== undefined && !locked && onNudge !== undefined;
  const runNudge = (kind: 'slip' | 'slide' | 'roll', direction: -1 | 1): void => {
    setNudgeMenu(null);
    setMenu(null);
    onNudge?.(kind, direction);
  };
  const nudgeItems: MenuItem[] = [
    { label: 'Slip left', shortcut: 'Alt ←', disabled: !canNudge, onSelect: () => runNudge('slip', -1) },
    { label: 'Slip right', shortcut: 'Alt →', disabled: !canNudge, onSelect: () => runNudge('slip', 1) },
    { separator: true },
    { label: 'Slide left', shortcut: 'Alt Shift ←', disabled: !canNudge, onSelect: () => runNudge('slide', -1) },
    { label: 'Slide right', shortcut: 'Alt Shift →', disabled: !canNudge, onSelect: () => runNudge('slide', 1) },
    { separator: true },
    { label: 'Roll left', shortcut: 'Ctrl Alt ←', disabled: !canNudge, onSelect: () => runNudge('roll', -1) },
    { label: 'Roll right', shortcut: 'Ctrl Alt →', disabled: !canNudge, onSelect: () => runNudge('roll', 1) },
  ];
  return (
    <>
      <header className="timeline-head">
        <button
          type="button"
          className="timeline-head__options"
          aria-label="Timeline options"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          title="Timeline options"
          onClick={(event) => openFrom(event)}
        >
          <Icon name="menu" size={14} />
        </button>
        <div className="timeline-head__title">
          <Icon name="split" size={13} />
          <h2>Timeline</h2>
          <span>{project.tracks.length} {project.tracks.length === 1 ? 'track' : 'tracks'}</span>
        </div>
        <button
          type="button"
          className="timeline-tool timeline-tool--nudge"
          aria-label="Nudge selected clip"
          aria-haspopup="menu"
          aria-expanded={nudgeMenu !== null}
          title="Slip, slide or roll the selected clip"
          disabled={!canNudge}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setNudgeMenu({ x: rect.left, y: rect.bottom + 4 });
          }}
        >
          Nudge
        </button>
        <div className="timeline-tools" role="toolbar" aria-label="Timeline tools">
          <button type="button" className="timeline-tool timeline-tool--active" aria-label="Select tool" title="Select tool" aria-pressed="true">
            <Icon name="cursor" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label="Undo" title="Undo (Ctrl Z)" disabled={onUndo === undefined} onClick={onUndo}>
            <Icon name="undo" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label="Redo" title="Redo (Ctrl Y)" disabled={onRedo === undefined} onClick={onRedo}>
            <Icon name="redo" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label="Split selected clip" title="Split at playhead (S)" disabled={!canSplit || onSplit === undefined} onClick={onSplit}>
            <Icon name="split" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label="Delete clip" title="Delete selected clip" disabled={!canDelete || onDelete === undefined} onClick={onDelete}>
            <Icon name="trash" size={13} />
          </button>
          <span className="timeline-tools__divider" aria-hidden="true" />
          <button type="button" className="timeline-tool" aria-label="Add title" title="Add title at playhead" disabled={onAddTitle === undefined} onClick={onAddTitle}>
            <Icon name="text" size={13} />
          </button>
          <button type="button" className="timeline-tool" aria-label="Import audio" title="Import media" disabled={onImportMedia === undefined} onClick={onImportMedia}>
            <Icon name="music" size={13} />
          </button>
        </div>
        <span className="timeline-head__time" title="Timeline duration">{formatTimecode(duration, project.fps)}</span>
        <div className="timeline-head__zoom" aria-label="Timeline zoom">
          <button type="button" className="icon-button" aria-label="Fit timeline" title="Fit timeline" onClick={() => {
            const width = document.querySelector<HTMLElement>('#timeline')?.clientWidth ?? window.innerWidth;
            store.getState().setZoom(fitTimelineZoom(duration, width));
          }}>
            <Icon name="fit" size={13} />
          </button>
          <button type="button" className="icon-button" aria-label="Zoom out" onClick={() => store.getState().setZoom(zoom / 1.25)}>
            <Icon name="minus" />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" className="icon-button" aria-label="Zoom in" onClick={() => store.getState().setZoom(zoom * 1.25)}>
            <Icon name="plus" />
          </button>
        </div>
      </header>
      <Timeline
        store={store}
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
          label="Nudge options"
          onClose={() => setNudgeMenu(null)}
        />
      )}
      {menu === null ? null : (
        <FlyoutMenu
          key={`${menu.point.x}:${menu.point.y}:${menu.trackId ?? ''}`}
          point={menu.point}
          items={[...items, { separator: true as const }, ...nudgeItems]}
          label="Timeline options"
          onClose={() => setMenu(null)}
        />
      )}
      {manager ? <TrackManagerDialog store={store} onClose={() => setManager(false)} /> : null}
    </>
  );
}