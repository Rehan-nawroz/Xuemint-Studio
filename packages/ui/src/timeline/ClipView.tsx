import type { Clip, Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import type { ClipBox } from './model.js';
import type { DragState, useClipDrag } from './useClipDrag.js';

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
  const deltaPx = own?.mode === 'move' ? own.dx : 0;
  const width = own?.mode === 'end' ? Math.max(2, box.width + own.dx) : own?.mode === 'start' ? Math.max(2, box.width - own.dx) : box.width;
  const left = box.left + (own?.mode === 'start' ? own.dx : deltaPx);
  return (
    <div
      className={`clip${box.selected ? ' clip--selected' : ''}${track.locked ? ' clip--locked' : ''}`}
      data-testid={`clip-${box.clipId}`}
      role="button"
      tabIndex={0}
      aria-label={box.label}
      aria-pressed={box.selected}
      style={{ left, width }}
      onPointerDown={(event) => down(event, clip, track)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => up()}
      onClick={() => store.getState().select(track.id, clip.id)}
    >
      <button
        type="button"
        className="clip__handle clip__handle--left"
        aria-label={`Trim start of ${box.label}`}
        disabled={track.locked}
        onPointerDown={(event) => down(event, clip, track, 'start')}
      />
      <span className="clip__label">{box.label}</span>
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
