import { LOOK_IDS, type Clip, type Look, type Selective, type SelectiveRegion, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const LOOK_KEYS: Record<Look, MessageKey> = {
  none: 'common.none',
  warm: 'inspector.lookWarm',
  cool: 'inspector.lookCool',
  mono: 'inspector.lookMono',
  vintage: 'inspector.lookVintage',
  cinematic: 'inspector.lookCinematic',
  vivid: 'inspector.lookVivid',
};

const NEUTRAL = {
  look: 'none' as const,
  lookStrength: 1,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  invert: 0,
};

/*
 * A new key starts on pure blue pushed 120° toward green at full strength — the classic "green
 * eyes" move — so adding one shows an immediate, reversible change on the stage.
 */
const DEFAULT_KEY: Selective = {
  target: '#0000ff',
  tolerance: 0.3,
  softness: 0.25,
  hue: -120,
  saturation: 0.2,
  amount: 1,
  region: null,
};

const DEFAULT_REGION: SelectiveRegion = {
  x: 0.5,
  y: 0.5,
  width: 0.25,
  height: 0.25,
  shape: 'ellipse',
  feather: 0.25,
};

/** The frame just before this clip, when the two touch and both carry picture. */
function previousPicture(track: Track, clip: Clip): Clip | null {
  const ordered = [...track.clips].sort((a, b) => a.start - b.start);
  const index = ordered.findIndex((candidate) => candidate.id === clip.id);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  if (previous === undefined || previous.text !== null || previous.assetId === null) return null;
  return Math.abs(previous.start + previous.duration - clip.start) <= 0.001 ? previous : null;
}

/** Selective colour key: one target colour, pushed in hue/saturation, optionally inside a region. */
function ColourKeySection({
  clip,
  locked,
  update,
}: {
  clip: Clip;
  locked: boolean;
  update: (args: Record<string, unknown>) => void;
}) {
  const t = useT();
  const key = clip.selective;

  function setKey(patch: Partial<Selective>): void {
    if (key === null) return;
    update({ selective: { ...key, ...patch } });
  }

  const region = key?.region ?? null;

  return (
    <section className="inspector__section colorkey" aria-label={t('inspector.colourKey')}>
      <div className="finishing__head">
        <h3>{t('inspector.colourKey')}</h3>
        {key !== null ? (
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update({ selective: null })}
          >
            {t('inspector.keyClear')}
          </button>
        ) : null}
      </div>
      <p className="inspector__meta">{t('inspector.colourKeyHint')}</p>
      {key === null ? (
        <button
          type="button"
          className="button button--ghost colorkey__add"
          disabled={locked}
          onClick={() => update({ selective: DEFAULT_KEY })}
        >
          {t('inspector.keyAdd')}
        </button>
      ) : (
        <>
          <div className="field-row">
            <Field
              label={t('inspector.keyTarget')}
              type="color"
              value={key.target}
              disabled={locked}
              onCommit={(target) => setKey({ target: String(target).toLowerCase() })}
            />
            <Field
              label={t('inspector.keyAmount')}
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={key.amount}
              disabled={locked}
              onCommit={(amount) => setKey({ amount: Number(amount) })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.keyTolerance')}
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={key.tolerance}
              disabled={locked}
              onCommit={(tolerance) => setKey({ tolerance: Number(tolerance) })}
            />
            <Field
              label={t('inspector.keySoftness')}
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={key.softness}
              disabled={locked}
              onCommit={(softness) => setKey({ softness: Number(softness) })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.keyHue')}
              type="number"
              min={-180}
              max={180}
              step={1}
              value={key.hue}
              disabled={locked}
              onCommit={(hue) => setKey({ hue: Number(hue) })}
            />
            <Field
              label={t('inspector.keySaturation')}
              type="number"
              min={-1}
              max={1}
              step={0.05}
              value={key.saturation}
              disabled={locked}
              onCommit={(saturation) => setKey({ saturation: Number(saturation) })}
            />
          </div>
          <label className="finishing__toggle">
            <input
              type="checkbox"
              checked={region !== null}
              disabled={locked}
              onChange={(event) => setKey({ region: event.target.checked ? { ...DEFAULT_REGION } : null })}
            />
            {t('inspector.keyRegion')}
          </label>
          {region !== null ? (
            <>
              <label className="field">
                <span className="field__label">{t('inspector.keyShape')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.keyShape')}
                  value={region.shape}
                  disabled={locked}
                  onChange={(event) =>
                    setKey({ region: { ...region, shape: event.target.value === 'rect' ? 'rect' : 'ellipse' } })
                  }
                >
                  <option value="ellipse">{t('inspector.keyShapeEllipse')}</option>
                  <option value="rect">{t('inspector.keyShapeRect')}</option>
                </select>
              </label>
              <div className="field-row">
                <Field label={t('inspector.keyX')} type="number" min={0} max={1} step={0.01} value={region.x} disabled={locked} onCommit={(x) => setKey({ region: { ...region, x: Number(x) } })} />
                <Field label={t('inspector.keyY')} type="number" min={0} max={1} step={0.01} value={region.y} disabled={locked} onCommit={(y) => setKey({ region: { ...region, y: Number(y) } })} />
              </div>
              <div className="field-row">
                <Field label={t('inspector.keyWidth')} type="number" min={0.01} max={1} step={0.01} value={region.width} disabled={locked} onCommit={(width) => setKey({ region: { ...region, width: Number(width) } })} />
                <Field label={t('inspector.keyHeight')} type="number" min={0.01} max={1} step={0.01} value={region.height} disabled={locked} onCommit={(height) => setKey({ region: { ...region, height: Number(height) } })} />
              </div>
              <Field label={t('inspector.keyFeather')} type="number" min={0} max={1} step={0.05} value={region.feather} disabled={locked} onCommit={(feather) => setKey({ region: { ...region, feather: Number(feather) } })} />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

export function FinishingSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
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
      <section className="inspector__section" aria-label={t('inspector.colour')}>
        <div className="finishing__head">
          <h3>{t('inspector.colour')}</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update(NEUTRAL)}
          >
            {t('common.reset')}
          </button>
        </div>
        <label className="field">
          <span className="field__label">{t('inspector.look')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.look')}
            value={clip.look}
            disabled={locked}
            onChange={(event) => update({ look: event.target.value })}
          >
            {LOOK_IDS.map((id) => (
              <option key={id} value={id}>
                {t(LOOK_KEYS[id])}
              </option>
            ))}
          </select>
        </label>
        <Field
          label={t('inspector.lookStrength')}
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={clip.lookStrength}
          disabled={locked || clip.look === 'none'}
          onCommit={(lookStrength) => update({ lookStrength })}
        />
        <div className="field-row">
          <Field label={t('inspector.brightness')} type="number" min={-1} max={1} step={0.01} value={clip.brightness} disabled={locked} onCommit={(brightness) => update({ brightness })} />
          <Field label={t('inspector.contrast')} type="number" min={-0.9} max={2} step={0.01} value={clip.contrast} disabled={locked} onCommit={(contrast) => update({ contrast })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.saturation')} type="number" min={-1} max={2} step={0.01} value={clip.saturation} disabled={locked} onCommit={(saturation) => update({ saturation })} />
          <Field label={t('inspector.temperature')} type="number" min={-1} max={1} step={0.01} value={clip.temperature} disabled={locked} onCommit={(temperature) => update({ temperature })} />
        </div>
        <Field
          label={t('inspector.invert')}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={clip.invert}
          disabled={locked}
          onCommit={(invert) => update({ invert })}
        />
      </section>

      <ColourKeySection clip={clip} locked={locked} update={update} />

      <section className="inspector__section" aria-label={t('inspector.bars')}>
        <div className="finishing__head">
          <h3>{t('inspector.bars')}</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update({ bars: { top: 0, right: 0, bottom: 0, left: 0, color: '#000000' } })}
          >
            {t('common.reset')}
          </button>
        </div>
        <p className="inspector__meta">{t('inspector.barsHint')}</p>
        <div className="field-row">
          <Field label={t('inspector.barsTop')} type="number" min={0} max={0.45} step={0.01} value={clip.bars.top} disabled={locked} onCommit={(top) => update({ bars: { ...clip.bars, top } })} />
          <Field label={t('inspector.barsBottom')} type="number" min={0} max={0.45} step={0.01} value={clip.bars.bottom} disabled={locked} onCommit={(bottom) => update({ bars: { ...clip.bars, bottom } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.barsLeft')} type="number" min={0} max={0.45} step={0.01} value={clip.bars.left} disabled={locked} onCommit={(left) => update({ bars: { ...clip.bars, left } })} />
          <Field label={t('inspector.barsRight')} type="number" min={0} max={0.45} step={0.01} value={clip.bars.right} disabled={locked} onCommit={(right) => update({ bars: { ...clip.bars, right } })} />
        </div>
        <Field
          label={t('inspector.barsColor')}
          type="color"
          value={clip.bars.color}
          disabled={locked}
          onCommit={(color) => update({ bars: { ...clip.bars, color: String(color).toLowerCase() } })}
        />
      </section>

      <section className="inspector__section" aria-label={t('inspector.layerOrder')}>
        <h3>{t('inspector.layerOrder')}</h3>
        <label className="finishing__toggle">
          <input
            type="checkbox"
            checked={clip.aboveText}
            disabled={locked}
            onChange={(event) => update({ aboveText: event.target.checked })}
          />
          {t('inspector.aboveText')}
        </label>
        <p className="inspector__meta">{t('inspector.aboveTextHint')}</p>
      </section>

      <section className="inspector__section" aria-label={t('inspector.cropFlipAria')}>
        <div className="finishing__head">
          <h3>{t('inspector.cropFlip')}</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked}
            onClick={() => update({ crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false })}
          >
            {t('common.reset')}
          </button>
        </div>
        <div className="field-row">
          <Field label={t('inspector.cropLeft')} type="number" min={0} max={0.45} step={0.01} value={clip.crop.left} disabled={locked} onCommit={(left) => update({ crop: { ...clip.crop, left } })} />
          <Field label={t('inspector.cropRight')} type="number" min={0} max={0.45} step={0.01} value={clip.crop.right} disabled={locked} onCommit={(right) => update({ crop: { ...clip.crop, right } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.cropTop')} type="number" min={0} max={0.45} step={0.01} value={clip.crop.top} disabled={locked} onCommit={(top) => update({ crop: { ...clip.crop, top } })} />
          <Field label={t('inspector.cropBottom')} type="number" min={0} max={0.45} step={0.01} value={clip.crop.bottom} disabled={locked} onCommit={(bottom) => update({ crop: { ...clip.crop, bottom } })} />
        </div>
        <div className="field-row">
          <label className="finishing__toggle">
            <input type="checkbox" checked={clip.flipH} disabled={locked} onChange={(event) => update({ flipH: event.target.checked })} />
            {t('inspector.flipH')}
          </label>
          <label className="finishing__toggle">
            <input type="checkbox" checked={clip.flipV} disabled={locked} onChange={(event) => update({ flipV: event.target.checked })} />
            {t('inspector.flipV')}
          </label>
        </div>
      </section>

      <section className="inspector__section" aria-label={t('inspector.motion')}>
        <h3>{t('inspector.motion')}</h3>
        <label className="field">
          <span className="field__label">{t('inspector.camera')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.motion')}
            value={clip.motion}
            disabled={locked}
            onChange={(event) => update({ motion: event.target.value })}
          >
            <option value="none">{t('inspector.motionStill')}</option>
            <option value="zoom-in">{t('inspector.motionZoomIn')}</option>
            <option value="zoom-out">{t('inspector.motionZoomOut')}</option>
            <option value="pan-left">{t('inspector.motionPanLeft')}</option>
            <option value="pan-right">{t('inspector.motionPanRight')}</option>
            <option value="pan-up">{t('inspector.motionPanUp')}</option>
            <option value="pan-down">{t('inspector.motionPanDown')}</option>
            <option value="shake">{t('inspector.motionShake')}</option>
          </select>
        </label>
        <Field
          label={t('inspector.motionStrength')}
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
        <section className="inspector__section" aria-label={t('inspector.transitionIn')}>
          <h3>{t('inspector.transitionIn')}</h3>
          <label className="field">
            <span className="field__label">{t('inspector.fromLeftClip')}</span>
            <select
              className="field__input"
              aria-label={t('inspector.transition')}
              value={transition?.kind ?? 'none'}
              disabled={locked}
              onChange={(event) => setTransition(event.target.value)}
            >
              <option value="none">{t('common.none')}</option>
              <option value="dissolve">{t('inspector.transDissolve')}</option>
              <option value="fade">{t('inspector.transFadeBg')}</option>
              <option value="slide">{t('inspector.transSlide')}</option>
              <option value="flash">{t('inspector.transFlash')}</option>
            </select>
          </label>
          <Field
            label={t('inspector.transitionLength')}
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
              ? t('inspector.transHintCut')
              : transition.kind === 'fade'
                ? t('inspector.transHintFadeBg')
                : transition.kind === 'slide'
                  ? t('inspector.transHintSlide')
                  : transition.kind === 'flash'
                    ? t('inspector.transHintFlash')
                    : t('inspector.transHintDissolve')}
          </p>
        </section>
      ) : null}
    </>
  );
}