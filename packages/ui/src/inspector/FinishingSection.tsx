import { LOOK_IDS, type Clip, type Look, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

const LOOK_LABELS: Record<Look, string> = {
  none: 'None',
  warm: 'Warm',
  cool: 'Cool',
  mono: 'Monochrome',
  vintage: 'Vintage',
  cinematic: 'Cinematic',
  vivid: 'Vivid',
};

const NEUTRAL = {
  look: 'none' as const,
  lookStrength: 1,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
};

/** The frame just before this clip, when the two touch and both carry picture. */
function previousPicture(track: Track, clip: Clip): Clip | null {
  const ordered = [...track.clips].sort((a, b) => a.start - b.start);
  const index = ordered.findIndex((candidate) => candidate.id === clip.id);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  if (previous === undefined || previous.text !== null || previous.assetId === null) return null;
  return Math.abs(previous.start + previous.duration - clip.start) <= 0.001 ? previous : null;
}

export function FinishingSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  if (track.kind !== 'video' || clip.text !== null || clip.assetId === null) return null;
  const locked = track.locked;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const previous = previousPicture(track, clip);
  const transition = clip.transition;
  const limit = previous === null ? 0 : Math.min(previous.duration, clip.duration, 5);
  const canTransition = previous !== null && limit >= 0.1;
  const duration = transition?.duration ?? Math.min(0.5, limit);

  function setTransition(kind: string): void {
    if (kind === 'none') {
      update({ transition: null });
      return;
    }
    update({ transition: { kind, duration: Math.max(0.1, Math.min(duration, limit)) } });
  }

  return (
    <>
      <section className="inspector__section" aria-label="Colour">
        <div className="finishing__head">
          <h3>Colour</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update(NEUTRAL)}
          >
            Reset
          </button>
        </div>
        <label className="field">
          <span className="field__label">Look</span>
          <select
            className="field__input"
            aria-label="Look"
            value={clip.look}
            disabled={locked}
            onChange={(event) => update({ look: event.target.value })}
          >
            {LOOK_IDS.map((id) => (
              <option key={id} value={id}>
                {LOOK_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Look strength"
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={clip.lookStrength}
          disabled={locked || clip.look === 'none'}
          onCommit={(lookStrength) => update({ lookStrength })}
        />
        <div className="field-row">
          <Field label="Brightness" type="number" min={-1} max={1} step={0.01} value={clip.brightness} disabled={locked} onCommit={(brightness) => update({ brightness })} />
          <Field label="Contrast" type="number" min={-0.9} max={2} step={0.01} value={clip.contrast} disabled={locked} onCommit={(contrast) => update({ contrast })} />
        </div>
        <div className="field-row">
          <Field label="Saturation" type="number" min={-1} max={2} step={0.01} value={clip.saturation} disabled={locked} onCommit={(saturation) => update({ saturation })} />
          <Field label="Temperature" type="number" min={-1} max={1} step={0.01} value={clip.temperature} disabled={locked} onCommit={(temperature) => update({ temperature })} />
        </div>
      </section>

      <section className="inspector__section" aria-label="Crop and flip">
        <div className="finishing__head">
          <h3>Crop &amp; flip</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update({ crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false })}
          >
            Reset
          </button>
        </div>
        <div className="field-row">
          <Field label="Crop left" type="number" min={0} max={0.45} step={0.01} value={clip.crop.left} disabled={locked} onCommit={(left) => update({ crop: { ...clip.crop, left } })} />
          <Field label="Crop right" type="number" min={0} max={0.45} step={0.01} value={clip.crop.right} disabled={locked} onCommit={(right) => update({ crop: { ...clip.crop, right } })} />
        </div>
        <div className="field-row">
          <Field label="Crop top" type="number" min={0} max={0.45} step={0.01} value={clip.crop.top} disabled={locked} onCommit={(top) => update({ crop: { ...clip.crop, top } })} />
          <Field label="Crop bottom" type="number" min={0} max={0.45} step={0.01} value={clip.crop.bottom} disabled={locked} onCommit={(bottom) => update({ crop: { ...clip.crop, bottom } })} />
        </div>
        <div className="field-row">
          <label className="finishing__toggle">
            <input type="checkbox" checked={clip.flipH} disabled={locked} onChange={(event) => update({ flipH: event.target.checked })} />
            Flip horizontal
          </label>
          <label className="finishing__toggle">
            <input type="checkbox" checked={clip.flipV} disabled={locked} onChange={(event) => update({ flipV: event.target.checked })} />
            Flip vertical
          </label>
        </div>
      </section>

      <section className="inspector__section" aria-label="Motion">
        <h3>Motion</h3>
        <label className="field">
          <span className="field__label">Camera</span>
          <select
            className="field__input"
            aria-label="Motion"
            value={clip.motion}
            disabled={locked}
            onChange={(event) => update({ motion: event.target.value })}
          >
            <option value="none">Still</option>
            <option value="zoom-in">Zoom in</option>
            <option value="zoom-out">Zoom out</option>
            <option value="pan-left">Pan left</option>
            <option value="pan-right">Pan right</option>
            <option value="pan-up">Pan up</option>
            <option value="pan-down">Pan down</option>
            <option value="shake">Shake</option>
          </select>
        </label>
        <Field
          label="Motion strength"
          type="number"
          min={0}
          max={2}
          step={0.1}
          value={clip.motionStrength}
          disabled={locked || clip.motion === 'none'}
          onCommit={(value) => update({ motionStrength: value })}
        />
      </section>

      {canTransition ? (
        <section className="inspector__section" aria-label="Transition in">
          <h3>Transition in</h3>
          <label className="field">
            <span className="field__label">From the clip on the left</span>
            <select
              className="field__input"
              aria-label="Transition"
              value={transition?.kind ?? 'none'}
              disabled={locked}
              onChange={(event) => setTransition(event.target.value)}
            >
              <option value="none">None</option>
              <option value="dissolve">Dissolve</option>
              <option value="fade">Fade from background</option>
              <option value="slide">Slide</option>
              <option value="flash">Flash</option>
            </select>
          </label>
          <Field
            label="Transition length"
            type="number"
            min={0.1}
            max={Math.max(0.1, limit)}
            step={0.1}
            value={duration}
            disabled={locked || transition === null}
            onCommit={(next) => update({ transition: { kind: transition!.kind, duration: Math.max(0.1, Math.min(Number(next), limit)) } })}
          />
          <p className="inspector__meta">
            {transition === null
              ? 'This clip follows a cut; pick a transition to soften it.'
              : transition.kind === 'fade'
                ? 'The incoming clip rises from the background.'
                : transition.kind === 'slide'
                  ? 'The incoming clip slides in over the held last frame.'
                  : transition.kind === 'flash'
                    ? 'A white flash clears into the picture.'
                    : 'The previous last frame is held while this clip appears.'}
          </p>
        </section>
      ) : null}
    </>
  );
}