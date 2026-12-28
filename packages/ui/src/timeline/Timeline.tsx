import { useState, useEffect, useRef, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { Asset, Clip, Track } from '@xuemint/schema';
import { useT } from '../i18n/index.js';
import type { EditorState } from '../store/editor.js';
import { TIMELINE_BASE_PPS, TIMELINE_HEADER_WIDTH, timelineLayout } from './model.js';
import { draggedAssetId, draggedAssetKind } from '../media/asset-drag.js';
import { trackKindForAsset } from '../media/media-fit.js';
import { formatTimecode } from '../preview/timecode.js';
import { useClipDrag } from './useClipDrag.js';
import { ClipView } from './ClipView.js';
import { TrackHeader } from './TrackHeader.js';
import { Ruler } from './Ruler.js';

const HEADER_WIDTH = TIMELINE_HEADER_WIDTH;
const DEFAULT_ROW_HEIGHT = 56;
const BASE_PPS = TIMELINE_BASE_PPS;

export function Timeline({
  store,
  dir,
  trackHeight = DEFAULT_ROW_HEIGHT,
  onTrackMenu,
  onEmptyMenu,
  onAssetDrop,
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  trackHeight?: number;
  onTrackMenu?: (trackId: string, x: number, y: number) => void;
  onEmptyMenu?: (x: number, y: number) => void;
  onAssetDrop?: (asset: Asset, trackId: string, start: number) => void;
}) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const zoom = useStore(store, (state) => state.zoom);
  const editingComp = useStore(store, (state) => state.editingComp);
  const seek = useStore(store, (state) => state.seek);
  const [width, setWidth] = useState(900);
  const [drop, setDrop] = useState<{ trackId: string; start: number } | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    if (element.clientWidth > 0) setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const measured = entries[0]?.contentRect.width;
      if (measured !== undefined && measured > 0) setWidth(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Keep the cut in view while playing or seeking, without fighting manual scrolling.
  useEffect(() => {
    const element = scroller.current;
    if (element === null || element.clientWidth === 0) return;
    const x = HEADER_WIDTH + playhead * BASE_PPS * zoom;
    const margin = 36;
    const viewLeft = element.scrollLeft + HEADER_WIDTH;
    const viewRight = element.scrollLeft + element.clientWidth - margin;
    if (x < viewLeft + margin) element.scrollLeft = Math.max(0, x - HEADER_WIDTH - margin);
    else if (x > viewRight) element.scrollLeft = x - element.clientWidth + margin;
  }, [playhead, zoom]);

  const pixelsPerSecond = BASE_PPS * zoom;
  const comp = project === null || editingComp === null ? undefined : (project.compositions ?? []).find((candidate) => candidate.id === editingComp);
  const tracks = comp === undefined ? (project?.tracks ?? []) : comp.tracks;
  const viewProject = project === null ? null : comp === undefined ? project : { ...project, tracks: comp.tracks, markers: [] };
  const view = { pixelsPerSecond, scrollLeft: 0, width, headerWidth: HEADER_WIDTH, rowHeight: trackHeight, playhead, selection, compId: comp?.id ?? null };
  const trackAt = (clientY: number): Track | undefined => {
    const rect = body.current?.getBoundingClientRect();
    if (viewProject === null || rect === undefined) return undefined;
    const index = Math.floor((clientY - rect.top) / trackHeight);
    return tracks[index];
  };
  const drag = useClipDrag(viewProject ?? ({ tracks: [], assets: [] } as never), view, store, trackAt);

  const dropTarget = (event: ReactDragEvent<HTMLElement>, track: Track): { start: number } | null => {
    if (project === null || onAssetDrop === undefined) return null;
    const kind = draggedAssetKind(Array.from(event.dataTransfer.types));
    const rect = body.current?.getBoundingClientRect();
    if (kind === null || track.kind !== kind || track.locked || rect === undefined) return null;
    const offset = event.clientX - rect.left - HEADER_WIDTH;
    if (offset < 0) return null;
    const snapped = Math.round((offset / pixelsPerSecond) * project.fps) / project.fps;
    return { start: snapped };
  };

  if (project === null) return null;
  const layout = timelineLayout(project, view);
  const clips = new Map<string, Clip>(tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));
  const assets = new Map(project.assets.map((asset) => [asset.id, asset] as const));
  const moving = drag.drag?.mode === 'move' ? drag.drag : null;

  return (
    <>
      <div className="timeline" id="timeline" role="region" aria-label={t('timeline.title')} data-automation-id="timeline" ref={scroller} style={{ '--timeline-header': `${HEADER_WIDTH}px` } as CSSProperties}>
        <div className="timeline__content" style={{ width: layout.contentWidth }}>
          <div className="timeline__top">
            <div className="timeline__clock">
              <span className="timeline__clock-value">{formatTimecode(playhead, project.fps)}</span>
            </div>
            <Ruler layout={layout} headerWidth={HEADER_WIDTH} onSeek={seek} />
          </div>
          <div
            className="timeline__body"
            ref={body}
            style={{ height: tracks.length * trackHeight }}
          >
            {tracks.map((track, index) => {
              const kindIndex = tracks.slice(0, index).filter((candidate) => candidate.kind === track.kind).length;
              return (
              <div
                className={`timeline__row${index % 2 === 1 ? ' timeline__row--alt' : ''}${drop?.trackId === track.id ? ' timeline__row--drop' : ''}${moving?.toTrackId === track.id ? ' timeline__row--drag-target' : ''}`}
                key={track.id}
                style={{ top: index * trackHeight, height: trackHeight }}
                onContextMenu={(event) => {
                  if (event.target instanceof Element && event.target.closest('.track-header') !== null) return;
                  event.preventDefault();
                  onEmptyMenu?.(event.clientX, event.clientY);
                }}
                onDragOver={(event) => {
                  const target = dropTarget(event, track);
                  if (target === null) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'copy';
                  setDrop({ trackId: track.id, start: target.start });
                }}
                onDragLeave={(event) => {
                  const next = event.relatedTarget;
                  if (next instanceof Node && event.currentTarget.contains(next)) return;
                  setDrop((current) => (current?.trackId === track.id ? null : current));
                }}
                onDrop={(event) => {
                  const target = dropTarget(event, track);
                  if (target === null) return;
                  event.preventDefault();
                  setDrop(null);
                  const assetId = draggedAssetId(event.dataTransfer);
                  const asset = assetId === null ? undefined : project.assets.find((candidate) => candidate.id === assetId);
                  if (asset === undefined || trackKindForAsset(asset) !== track.kind) return;
                  onAssetDrop?.(asset, track.id, target.start);
                }}
              >
                <TrackHeader
                  track={track}
                  index={kindIndex}
                  store={store}
                  height={trackHeight}
                  onMenu={(x, y) => onTrackMenu?.(track.id, x, y)}
                />
                {drop?.trackId === track.id ? (
                  <div
                    className="timeline__drop-line"
                    style={{ left: HEADER_WIDTH + drop.start * pixelsPerSecond }}
                    aria-hidden="true"
                  />
                ) : null}
                {layout.rows[index]!.clips.map((box) => {
                  const clip = clips.get(box.clipId);
                  return clip === undefined ? null : (
                    <ClipView
                      key={box.clipId}
                      box={box}
                      clip={clip}
                      track={track}
                      store={store}
                      dir={dir}
                      asset={clip.assetId === null ? undefined : assets.get(clip.assetId)}
                      drag={drag.drag}
                      down={drag.down}
                      move={drag.move}
                      up={drag.up}
                    />
                  );
                })}
              </div>
              );
            })}
            {layout.beatGrid.map((line) => (
              <div
                key={`grid-${line.time}`}
                className="timeline__beat-gridline"
                style={{ left: HEADER_WIDTH + line.time * pixelsPerSecond, '--marker-color': line.color } as CSSProperties}
                data-beat-at={line.time}
                aria-hidden="true"
              />
            ))}
            <div className="playhead" style={{ left: layout.playheadX }} aria-hidden="true" />
          </div>
        </div>
      </div>
      <TimelineScrollbar scroller={scroller} contentWidth={layout.contentWidth} />
    </>
  );
}

function TimelineScrollbar({ scroller, contentWidth }: { scroller: RefObject<HTMLDivElement | null>; contentWidth: number }) {
  const t = useT();
  const track = useRef<HTMLDivElement | null>(null);
  const thumb = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startLeft: number } | null>(null);

  const update = (): void => {
    const element = scroller.current;
    const rail = track.current;
    const handle = thumb.current;
    if (element === null || rail === null || handle === null || rail.clientWidth === 0) return;
    const max = Math.max(0, element.scrollWidth - element.clientWidth);
    const ratio = element.scrollWidth === 0 ? 1 : element.clientWidth / element.scrollWidth;
    const width = Math.max(28, Math.min(rail.clientWidth, rail.clientWidth * ratio));
    const travel = Math.max(0, rail.clientWidth - width);
    const position = max === 0 ? 0 : (element.scrollLeft / max) * travel;
    handle.style.width = `${width}px`;
    handle.style.transform = `translateX(${position}px)`;
    const percent = max === 0 ? 0 : Math.round((element.scrollLeft / max) * 100);
    handle.setAttribute('aria-valuenow', String(percent));
    handle.setAttribute('aria-valuetext', `${percent}% along the timeline`);
  };

  useEffect(() => {
    const element = scroller.current;
    const rail = track.current;
    if (element === null || rail === null) return;
    update();
    element.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    observer?.observe(rail);
    const frame = typeof requestAnimationFrame === 'undefined' ? 0 : requestAnimationFrame(update);
    return () => {
      element.removeEventListener('scroll', update);
      observer?.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [scroller, contentWidth]);

  const scrollTo = (ratio: number): void => {
    const element = scroller.current;
    if (element === null) return;
    const max = Math.max(0, element.scrollWidth - element.clientWidth);
    element.scrollLeft = Math.min(1, Math.max(0, ratio)) * max;
    update();
  };

  const down = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const element = scroller.current;
    const rail = track.current;
    const handle = thumb.current;
    if (element === null || rail === null || handle === null || event.button !== 0) return;
    const rect = rail.getBoundingClientRect();
    if (event.target !== handle) {
      const travel = Math.max(1, rect.width - handle.offsetWidth);
      scrollTo((event.clientX - rect.left - handle.offsetWidth / 2) / travel);
    }
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startLeft: element.scrollLeft };
    rail.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const element = scroller.current;
    const rail = track.current;
    const handle = thumb.current;
    const active = drag.current;
    if (element === null || rail === null || handle === null || active === null || active.pointerId !== event.pointerId) return;
    const travel = Math.max(1, rail.clientWidth - handle.offsetWidth);
    const max = Math.max(0, element.scrollWidth - element.clientWidth);
    element.scrollLeft = active.startLeft + ((event.clientX - active.startX) / travel) * max;
    update();
  };

  const up = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const rail = track.current;
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (rail !== null && rail.hasPointerCapture(event.pointerId)) rail.releasePointerCapture(event.pointerId);
  };

  const key = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const element = scroller.current;
    if (element === null) return;
    const page = Math.max(120, element.clientWidth * 0.8);
    if (event.key === 'ArrowRight') element.scrollLeft += 80;
    else if (event.key === 'ArrowLeft') element.scrollLeft -= 80;
    else if (event.key === 'PageDown') element.scrollLeft += page;
    else if (event.key === 'PageUp') element.scrollLeft -= page;
    else if (event.key === 'Home') element.scrollLeft = 0;
    else if (event.key === 'End') element.scrollLeft = element.scrollWidth;
    else return;
    event.preventDefault();
    update();
  };

  return (
    <div className="timeline__scrollbar">
      <div
        className="timeline__scroll-track"
        ref={track}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div
          className="timeline__scroll-thumb"
          ref={thumb}
          role="scrollbar"
          tabIndex={0}
          aria-controls="timeline"
          aria-label={t('timeline.scrollAria')}
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          onKeyDown={key}
        />
      </div>
    </div>
  );
}
