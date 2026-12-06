import { useEffect, useState } from 'react';
import { snapToFrame, type Clip, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

export function ClipSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const locked = track.locked;
  const [fades, setFades] = useState({ fadeIn: clip.fadeIn, fadeOut: clip.fadeOut });
  const [fadeError, setFadeError] = useState<string | null>(null);
  const [speed, setSpeed] = useState(clip.speed);

  useEffect(() => {
    setFades({ fadeIn: clip.fadeIn, fadeOut: clip.fadeOut });
    setSpeed(clip.speed);
  }, [clip.fadeIn, clip.fadeOut, clip.speed]);

  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const trim = (args: Record<string, unknown>): void => {
    const fps = store.getState().project?.fps ?? 30;
    const snapped = { ...args };
    if (typeof snapped.start === 'number') snapped.start = snapToFrame(snapped.start, fps);
    if (typeof snapped.duration === 'number') snapped.duration = Math.max(1 / fps, snapToFrame(snapped.duration, fps));
    void store.getState().apply([{ op: 'clip.trim', args: { clipId: clip.id, ...snapped } }]);
  };

  function fade(field: 'fadeIn' | 'fadeOut', value: number): void {
    const next = { ...fades, [field]: value };
    setFades(next);
    if (next.fadeIn + next.fadeOut > clip.duration + 1e-9) {
      setFadeError('Fades cannot overlap inside the clip.');
      return;
    }
    setFadeError(null);
    update({ [field]: value });
  }

  return (
    <section className="inspector__section" aria-label="Clip">
      <h3>Clip</h3>
      {locked ? <p className="inspector__locked">This track is locked. Unlock it to edit the clip.</p> : null}
      <div className="field-row">
        <Field label="Start" type="number" min={0} step={0.01} value={clip.start} disabled={locked} onCommit={(start) => trim({ start })} />
        <Field label="Duration" type="number" min={0.01} step={0.01} value={clip.duration} disabled={locked} onCommit={(duration) => trim({ duration })} />
      </div>
      <p className="inspector__meta">Source in {clip.in.toFixed(2)}s · Source out {(clip.in + clip.duration * speed).toFixed(2)}s</p>
      <div className="field-row">
        <Field label="X" type="number" min={0} max={1} step={0.01} value={clip.x} disabled={locked} onCommit={(x) => update({ x })} />
        <Field label="Y" type="number" min={0} max={1} step={0.01} value={clip.y} disabled={locked} onCommit={(y) => update({ y })} />
      </div>
      <div className="field-row">
        <Field label="Scale" type="number" min={0.05} max={10} step={0.01} value={clip.scale} disabled={locked} onCommit={(scale) => update({ scale })} />
        <Field label="Rotation" type="number" min={-360} max={360} step={0.1} value={clip.rotation} disabled={locked} onCommit={(rotation) => update({ rotation })} />
      </div>
      <div className="field-row">
        <Field label="Opacity" type="number" min={0} max={1} step={0.01} value={clip.opacity} disabled={locked} onCommit={(opacity) => update({ opacity })} />
        <Field label="Volume" type="number" min={0} max={1} step={0.01} value={clip.volume} disabled={locked} onCommit={(volume) => update({ volume })} />
      </div>
      <div className="field-row">
        <Field label="Fade in" type="number" min={0} max={600} step={0.1} value={fades.fadeIn} disabled={locked} onCommit={(value) => fade('fadeIn', value as number)} />
        <Field label="Fade out" type="number" min={0} max={600} step={0.1} value={fades.fadeOut} disabled={locked} onCommit={(value) => fade('fadeOut', value as number)} />
      </div>
      {clip.assetId !== null ? (
        <>
          <div className="field-row">
            <Field label="Sound fade in" type="number" min={0} max={600} step={0.1} value={clip.audioFadeIn} disabled={locked} onCommit={(value) => update({ audioFadeIn: value })} />
            <Field label="Sound fade out" type="number" min={0} max={600} step={0.1} value={clip.audioFadeOut} disabled={locked} onCommit={(value) => update({ audioFadeOut: value })} />
          </div>
          <p className="inspector__meta">Sound fades of 0 follow the picture fades.</p>
        </>
      ) : null}
      {fadeError === null ? null : <p role="alert" className="inspector__error">{fadeError}</p>}
      <Field
        label="Speed"
        type="number"
        min={0.01}
        step={0.01}
        value={clip.speed}
        disabled={locked}
        onCommit={(value) => {
          setSpeed(value as number);
          update({ speed: value });
        }}
      />
    </section>
  );
}