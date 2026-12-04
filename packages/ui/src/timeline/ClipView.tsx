import type { Clip, Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import type { ClipBox } from './model.js';
import type { DragState, useClipDrag } from './useClipDrag.js';
import { Icon } from '../components/Icon.js';

export function ClipView({
  box,
  clip,
  track,
  store,
  drag,
  down,
  move,
  up,
}: {
  box: ClipBox;
  clip: Clip;
  track: Track;
  store: StoreApi<EditorState>;
  drag: DragState | null;
  down: ReturnType<typeof useClipDrag>['down'];
  move: ReturnType<typeof useClipDrag>['move'];
  up: ReturnType<typeof useClipDrag>['up'];
}) {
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
  return (
    <div
      className={`clip clip--${flavor}${box.selected ? ' clip--selected' : ''}${track.locked ? ' clip--locked' : ''}${clip.transition ? ' clip--transition' : ''}${moving ? ' clip--dragging' : ''}${moving && (dx !== 0 || dy !== 0) ? ' clip--lifted' : ''}`}
      data-testid={`clip-${box.clipId}`}
      role="group"
      tabIndex={0}
      aria-label={`${box.label}${box.selected ? ', selected' : ''}${track.locked ? ', locked' : ''}${clip.transition ? `, ${clip.transition.kind} transition in` : ''}`}
      style={{ left, width, transform }}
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
      <button
        type="button"
        className="clip__handle clip__handle--left"
        aria-label={`Trim start of ${box.label}`}
        disabled={track.locked}
        onPointerDown={(event) => down(event, clip, track, 'start')}
      />
      {clip.transition ? (
        <span className="clip__transition" data-kind={clip.transition.kind} title={`${clip.transition.kind} transition in`} aria-hidden="true">
          {clip.transition.kind.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      {box.selected ? <span className="clip__mark" aria-hidden="true"><Icon name="check" size={9} /></span> : null}
      <span className="clip__label">{box.label}</span>
      {track.locked ? <span className="clip__lock" aria-hidden="true"><Icon name="lock" size={9} /></span> : null}
      <button
        type="button"
        className="clip__handle clip__handle--right"
        aria-label={`Trim end of ${box.label}`}
        disabled={track.locked}
        onPointerDown={(event) => down(event, clip, track, 'end')}
      />
    </div>
  );
}
