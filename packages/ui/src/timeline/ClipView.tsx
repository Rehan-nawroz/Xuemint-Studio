import { KEYFRAME_PROPERTIES, speedSourceSpan, type Asset, type Clip, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import type { ClipBox } from './model.js';
import type { DragState, useClipDrag } from './useClipDrag.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { usePeaks, waveBars } from './usePeaks.js';

/** How wide one filmstrip frame aims to be; the count follows the clip width. */
const FRAME_WIDTH = 78;
const MAX_FRAMES = 40;

function shortDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** The slice of the source the clip actually plays, so trims move the waveform. */
function peaksForClip(peaks: number[], clip: Clip, assetDuration: number | null): number[] {
  if (assetDuration === null || assetDuration <= 0) return peaks;
  const perSecond = peaks.length / assetDuration;
  const from = Math.max(0, Math.floor(clip.in * perSecond));
  const span = speedSourceSpan(clip.speed, clip.keyframes.speed, 0, clip.duration);
  const to = Math.min(peaks.length, Math.max(from + 2, Math.round((clip.in + span) * perSecond)));
  return to - from >= 2 ? peaks.slice(from, to) : peaks;
}

/** Every distinct keyframe time across all tracks, for the little diamonds on the clip. */
function keyframeTimes(clip: Clip): number[] {
  const times = new Set<number>();
  for (const property of KEYFRAME_PROPERTIES) {
    for (const key of clip.keyframes[property] ?? []) {
      if (key.at >= 0 && key.at <= clip.duration + 1e-9 && clip.duration > 0) times.add(Number(key.at.toFixed(4)));
    }
  }
  return [...times].sort((a, b) => a - b);
}

export function ClipView({
  box,
  clip,
  track,
  store,
  dir,
  asset,
  drag,
  down,
  move,
  up,
}: {
  box: ClipBox;
  clip: Clip;
  track: Track;
  store: StoreApi<EditorState>;
  dir?: string;
  asset?: Asset;
  drag: DragState | null;
  down: ReturnType<typeof useClipDrag>['down'];
  move: ReturnType<typeof useClipDrag>['move'];
  up: ReturnType<typeof useClipDrag>['up'];
}) {
  const t = useT();
  const label = box.adjustment ? t('timeline.adjustmentLabel') : box.nullObject ? t('timeline.nullLabel') : box.label;
  const own = drag?.clipId === box.clipId ? drag : null;
  const moving = own?.mode === 'move';
  const flavor = track.kind === 'audio' ? 'audio' : track.kind === 'caption' ? 'caption' : 'video';
  const dx = moving ? own.dx : 0;
  const dy = moving ? own.dy : 0;
  const width = own?.mode === 'end' ? Math.max(2, box.width + own.dx) : own?.mode === 'start' ? Math.max(2, box.width - own.dx) : box.width;
  const left = box.left + (own?.mode === 'start' ? own.dx : 0);
  // Follow the pointer continuously instead of snapping a whole row at a time.
  // The transform is compositor-friendly, so the clip stays glued to the cursor.
  const transform = moving ? `translate3d(${dx}px, ${dy}px, 0)` : undefined;
  const peaks = usePeaks(dir, asset?.kind === 'audio' ? asset.id : undefined);
  const picture = dir !== undefined && asset !== undefined && asset.kind !== 'audio';
  const thumb = picture
    ? `url("api/projects/${encodeURIComponent(dir)}/assets/${encodeURIComponent(asset.id)}/thumb")`
    : null;
  const frames = thumb === null ? 0 : Math.max(1, Math.min(MAX_FRAMES, Math.ceil(width / FRAME_WIDTH)));
  const visible = peaks === null ? null : peaksForClip(peaks, clip, asset?.duration ?? null);
  const bars = visible === null ? null : waveBars(visible, Math.max(2, width));
  const marks = keyframeTimes(clip);
  return (
    <div
      className={`clip clip--${flavor}${clip.adjustment ? ' clip--adjustment' : ''}${clip.nullObject ? ' clip--null' : ''}${box.selected ? ' clip--selected' : ''}${track.locked ? ' clip--locked' : ''}${clip.transition ? ' clip--transition' : ''}${moving ? ' clip--dragging' : ''}${moving && (dx !== 0 || dy !== 0) ? ' clip--lifted' : ''}`}
      data-testid={`clip-${box.clipId}`}
      data-automation-id={`timeline.clip.${box.clipId}`}
      data-lane={box.lane}
      data-adjustment={clip.adjustment ? 'true' : undefined}
      data-comp={clip.compId != null ? 'true' : undefined}
      data-matte={clip.matte != null ? 'true' : undefined}
      data-matte-source={box.matteSource ? 'true' : undefined}
      data-null={clip.nullObject ? 'true' : undefined}
      data-parent={clip.parentId != null ? 'true' : undefined}
      data-parent-source={box.parentSource ? 'true' : undefined}
      data-group={clip.groupId ?? undefined}
      data-link={box.link ? 'true' : undefined}
      data-link-source={box.linkSource ? 'true' : undefined}
      role="group"
      tabIndex={0}
      aria-label={`${label}${box.selected ? ', selected' : ''}${track.locked ? ', locked' : ''}${clip.transition ? `, ${clip.transition.kind} transition in` : ''}`}
      style={{ left, top: box.top, height: box.height, width, transform }}
      onPointerDown={(event) => down(event, clip, track)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => up()}
      onClick={() => store.getState().select(track.id, clip.id)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        store.getState().select(track.id, clip.id);
      }}
    >
      {thumb === null ? null : (
        <span className="clip__frames" aria-hidden="true">
          {Array.from({ length: frames }, (_, frame) => (
            <span
              key={frame}
              className="clip__frame"
              style={{
                backgroundImage: thumb,
                // Each tile crops a different part of the poster still, so the
                // strip reads as motion instead of one repeated picture.
                backgroundPosition: `${(frame * 29 + 11) % 100}% 45%`,
              }}
            />
          ))}
        </span>
      )}
      {bars === null || bars.columns === 0 ? null : (
        <svg className="clip__wave" viewBox={`0 0 ${bars.columns} 100`} preserveAspectRatio="none" aria-hidden="true">
          <path d={bars.path} fill="none" stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <button
        type="button"
        className="clip__handle clip__handle--left"
        aria-label={`Trim start of ${label}`}
        disabled={track.locked}
        onPointerDown={(event) => down(event, clip, track, 'start')}
      />
      {clip.transition ? (
        <span className="clip__transition" data-kind={clip.transition.kind} title={`${clip.transition.kind} transition in`} aria-hidden="true">
          {clip.transition.kind.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      {flavor === 'caption' ? <span className="clip__badge" aria-hidden="true">Tr</span> : null}
      {clip.adjustment ? <span className="clip__badge clip__badge--adjustment" aria-hidden="true">Ad</span> : null}
      {clip.compId != null ? <span className="clip__badge clip__badge--comp" aria-hidden="true">C</span> : null}
      {clip.matte != null ? <span className="clip__badge clip__badge--matte" aria-hidden="true">M</span> : null}
      {box.matteSource ? <span className="clip__badge clip__badge--matte-source" aria-hidden="true">M</span> : null}
      {clip.nullObject ? <span className="clip__badge clip__badge--null" aria-hidden="true">N</span> : null}
      {clip.parentId != null ? <span className="clip__badge clip__badge--parent" aria-hidden="true">↳</span> : null}
      {box.parentSource && !clip.nullObject ? <span className="clip__badge clip__badge--parent-source" aria-hidden="true">P</span> : null}
      {clip.groupId != null ? <span className="clip__badge clip__badge--group" aria-hidden="true">G</span> : null}
      {box.link ? <span className="clip__badge clip__badge--link" aria-hidden="true">L</span> : null}
      {flavor === 'audio' ? (
        <span className="clip__badge clip__badge--glyph" aria-hidden="true">
          <Icon name="music" size={9} />
        </span>
      ) : null}
      <span className="clip__label">{label}</span>
      {flavor !== 'video' && box.width >= 96 ? <span className="clip__time" aria-hidden="true">{shortDuration(clip.duration)}</span> : null}
      {track.locked ? <span className="clip__lock" aria-hidden="true"><Icon name="lock" size={9} /></span> : null}
      {marks.length === 0 ? null : (
        <span className="clip__keys" data-testid={`keys-${box.clipId}`} aria-hidden="true">
          {marks.map((keyAt) => (
            <span
              key={keyAt}
              className="clip__key"
              data-at={keyAt}
              style={{ left: `${clip.duration > 0 ? (keyAt / clip.duration) * 100 : 0}%` }}
            />
          ))}
        </span>
      )}
      <button
        type="button"
        className="clip__handle clip__handle--right"
        aria-label={`Trim end of ${label}`}
        disabled={track.locked}
        onPointerDown={(event) => down(event, clip, track, 'end')}
      />
    </div>
  );
}
