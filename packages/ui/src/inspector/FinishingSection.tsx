import { useEffect, useRef, useState } from 'react';
import {
  BLEND_MODES,
  GRADE_NONE,
  HSL_BANDS,
  LOOK_IDS,
  MASK_MODES,
  MASK_MIN_SIZE,
  MAX_CLIP_EFFECTS,
  MAX_MASKS,
  MIN_TRANSITION_DURATION,
  MOTIONS,
  MOTION_EDGES,
  TRANSITIONS,
  VFX_IDS,
  curveProblem,
  motionEdgeLabelKey,
  motionExposesEdges,
  transitionCategory,
  vfxLabel,
  type Blend,
  type Clip,
  type ClipMask,
  type CurvePoint,
  type GradePatch,
  type HslBand,
  type Look,
  type MaskMode,
  type Motion,
  type Project,
  type Selective,
  type SelectiveRegion,
  type Track,
  type TransitionKind,
  type VfxId,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';
import type { StudioApi } from '../api/client.js';
import type { PluginVfx, PluginVfxParam } from '../plugins/types.js';

export const MOTION_KEYS: Record<Motion, MessageKey> = {
  none: 'inspector.motionStill',
  'zoom-in': 'inspector.motionZoomIn',
  'zoom-out': 'inspector.motionZoomOut',
  'zoom-in-ease': 'inspector.motionZoomInEase',
  'zoom-out-ease': 'inspector.motionZoomOutEase',
  'snap-zoom-in': 'inspector.motionSnapZoomIn',
  'snap-zoom-out': 'inspector.motionSnapZoomOut',
  'punch-in': 'inspector.motionPunchIn',
  'punch-out': 'inspector.motionPunchOut',
  'crash-zoom': 'inspector.motionCrashZoom',
  'dolly-zoom-in': 'inspector.motionDollyZoomIn',
  'dolly-zoom-out': 'inspector.motionDollyZoomOut',
  breathe: 'inspector.motionBreathe',
  pulse: 'inspector.motionPulse',
  heartbeat: 'inspector.motionHeartbeat',
  'zoom-bounce': 'inspector.motionZoomBounce',
  'pan-left': 'inspector.motionPanLeft',
  'pan-right': 'inspector.motionPanRight',
  'pan-up': 'inspector.motionPanUp',
  'pan-down': 'inspector.motionPanDown',
  'pan-left-ease': 'inspector.motionPanLeftEase',
  'pan-right-ease': 'inspector.motionPanRightEase',
  'pan-up-ease': 'inspector.motionPanUpEase',
  'pan-down-ease': 'inspector.motionPanDownEase',
  'drift-diag-tl': 'inspector.motionDriftDiagTl',
  'drift-diag-tr': 'inspector.motionDriftDiagTr',
  'drift-diag-bl': 'inspector.motionDriftDiagBl',
  'drift-diag-br': 'inspector.motionDriftDiagBr',
  'whip-left': 'inspector.motionWhipLeft',
  'whip-right': 'inspector.motionWhipRight',
  'whip-up': 'inspector.motionWhipUp',
  'whip-down': 'inspector.motionWhipDown',
  shake: 'inspector.motionShake',
  handheld: 'inspector.motionHandheld',
  'handheld-heavy': 'inspector.motionHandheldHeavy',
  'camera-bump': 'inspector.motionCameraBump',
  'bass-hit': 'inspector.motionBassHit',
  'impact-slam': 'inspector.motionImpactSlam',
  earthquake: 'inspector.motionEarthquake',
  jitter: 'inspector.motionJitter',
  shiver: 'inspector.motionShiver',
  'glitch-shake': 'inspector.motionGlitchShake',
  'dutch-left': 'inspector.motionDutchLeft',
  'dutch-right': 'inspector.motionDutchRight',
  'roll-cw': 'inspector.motionRollCw',
  'roll-ccw': 'inspector.motionRollCcw',
  pendulum: 'inspector.motionPendulum',
  sway: 'inspector.motionSway',
  wobble: 'inspector.motionWobble',
  'orbit-left': 'inspector.motionOrbitLeft',
  'orbit-right': 'inspector.motionOrbitRight',
  'swirl-in': 'inspector.motionSwirlIn',
};

export const LOOK_KEYS: Record<Look, MessageKey> = {
  none: 'common.none',
  warm: 'inspector.lookWarm',
  cool: 'inspector.lookCool',
  mono: 'inspector.lookMono',
  vintage: 'inspector.lookVintage',
  cinematic: 'inspector.lookCinematic',
  vivid: 'inspector.lookVivid',
};

const MASK_MODE_KEYS: Record<MaskMode, MessageKey> = {
  blur: 'inspector.maskModeBlur',
  paint: 'inspector.maskModePaint',
  pixelate: 'inspector.maskModePixelate',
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

const BAND_KEYS: Record<HslBand, MessageKey> = {
  red: 'inspector.gradeBandRed',
  orange: 'inspector.gradeBandOrange',
  yellow: 'inspector.gradeBandYellow',
  green: 'inspector.gradeBandGreen',
  aqua: 'inspector.gradeBandAqua',
  blue: 'inspector.gradeBandBlue',
  purple: 'inspector.gradeBandPurple',
  magenta: 'inspector.gradeBandMagenta',
};

const CURVE_CHANNELS: { channel: 'master' | 'red' | 'green' | 'blue'; key: MessageKey }[] = [
  { channel: 'master', key: 'inspector.gradeCurveMaster' },
  { channel: 'red', key: 'inspector.gradeCurveRed' },
  { channel: 'green', key: 'inspector.gradeCurveGreen' },
  { channel: 'blue', key: 'inspector.gradeCurveBlue' },
];

const WHEELS: { wheel: 'lift' | 'gamma' | 'gain'; key: MessageKey }[] = [
  { wheel: 'lift', key: 'inspector.gradeWheelLift' },
  { wheel: 'gamma', key: 'inspector.gradeWheelGamma' },
  { wheel: 'gain', key: 'inspector.gradeWheelGain' },
];

const WHEEL_CHANNELS: { channel: 'r' | 'g' | 'b'; label: string }[] = [
  { channel: 'r', label: 'R' },
  { channel: 'g', label: 'G' },
  { channel: 'b', label: 'B' },
];

function curveText(points: readonly CurvePoint[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(' ');
}

/** Read `x,y x,y …` back into curve points; empty is identity, anything malformed is refused. */
function parseCurveText(text: string): CurvePoint[] | null {
  const tokens = text.trim().split(/[\s;]+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const points: CurvePoint[] = [];
  for (const token of tokens) {
    const [xs, ys] = token.split(/[,:]/);
    if (xs === undefined || ys === undefined || xs === '' || ys === '') return null;
    const x = Number(xs);
    const y = Number(ys);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push({ x, y });
  }
  return curveProblem(points) === null ? points : null;
}

/** A curve channel edited as a small table of points; an invalid table shows a hint and is not sent. */
function CurveField({
  label,
  points,
  disabled,
  badHint,
  onCommit,
}: {
  label: string;
  points: readonly CurvePoint[];
  disabled: boolean;
  badHint: string;
  onCommit: (points: CurvePoint[]) => void;
}) {
  const text = curveText(points);
  const [draft, setDraft] = useState(text);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setDraft(text);
    setBad(false);
  }, [text]);
  function commit(): void {
    if (disabled) return;
    const parsed = parseCurveText(draft);
    if (parsed === null) {
      setBad(true);
      return;
    }
    setBad(false);
    if (curveText(parsed) === text) return;
    onCommit(parsed);
  }
  return (
    <label className="field grade-curve">
      <span className="field__label">{label}</span>
      <input
        className="field__input grade-curve__input"
        aria-label={label}
        aria-invalid={bad}
        type="text"
        value={draft}
        disabled={disabled}
        placeholder="0,0 0.5,0.5 1,1"
        onChange={(event) => {
          setDraft(event.target.value);
          setBad(false);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            setDraft(text);
            setBad(false);
            event.currentTarget.blur();
          }
        }}
      />
      {bad ? <span className="field__hint grade-curve__bad">{badHint}</span> : null}
    </label>
  );
}

/** The full editor: light, levels, curves, wheels, HSL secondaries, split tone, LUT and effects. */
function AdvancedGradeSection({
  clip,
  locked,
  update,
  project,
  dir,
  store,
}: {
  clip: Clip;
  locked: boolean;
  update: (args: Record<string, unknown>) => void;
  project: Project;
  dir: string;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  const grade = clip.grade;
  const [lutBusy, setLutBusy] = useState(false);
  const [lutError, setLutError] = useState<string | null>(null);
  const lutInput = useRef<HTMLInputElement | null>(null);
  const setGrade = (patch: GradePatch): void => update({ grade: patch });

  async function addLut(file: File): Promise<void> {
    setLutError(null);
    setLutBusy(true);
    try {
      const response = await fetch(
        `api/projects/${encodeURIComponent(dir)}/luts?name=${encodeURIComponent(file.name)}`,
        {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'x-xuemint-studio': '1', 'content-type': 'application/octet-stream' },
          body: file,
        },
      );
      const payload = (await response.json().catch(() => null)) as
        | { lut?: { id: string }; error?: { message?: string } }
        | null;
      if (!response.ok || payload?.lut === undefined) {
        throw new Error(payload?.error?.message ?? t('inspector.gradeLutError'));
      }
      await store.getState().reload();
      setGrade({ lut: { id: payload.lut.id, intensity: grade.lut?.intensity ?? 1 } });
    } catch (error) {
      setLutError(error instanceof Error ? error.message : t('inspector.gradeLutError'));
    } finally {
      setLutBusy(false);
    }
  }

  function removeLut(lutId: string): void {
    const ops: { op: string; args: Record<string, unknown> }[] = [];
    if (grade.lut?.id === lutId) ops.push({ op: 'clip.update', args: { clipId: clip.id, grade: { lut: null } } });
    ops.push({ op: 'lut.remove', args: { lutId } });
    void store.getState().apply(ops);
  }

  const levels = grade.levels;

  return (
    <section className="inspector__section grade" aria-label={t('inspector.grade')} data-testid="grade-editor">
      <div className="finishing__head">
        <h3>{t('inspector.grade')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked}
          onClick={() => update({ grade: GRADE_NONE })}
        >
          {t('inspector.gradeReset')}
        </button>
      </div>
      <p className="inspector__meta">{t('inspector.gradeHint')}</p>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeLight')}>
        <h4 className="grade-group__title">{t('inspector.gradeLight')}</h4>
        <div className="field-row">
          <Field label={t('inspector.gradeExposure')} type="number" min={-4} max={4} step={0.1} value={grade.exposure} disabled={locked} onCommit={(exposure) => setGrade({ exposure: Number(exposure) })} />
          <Field label={t('inspector.gradeHue')} type="number" min={-180} max={180} step={1} value={grade.hue} disabled={locked} onCommit={(hue) => setGrade({ hue: Number(hue) })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeHighlights')} type="number" min={-1} max={1} step={0.05} value={grade.highlights} disabled={locked} onCommit={(highlights) => setGrade({ highlights: Number(highlights) })} />
          <Field label={t('inspector.gradeShadows')} type="number" min={-1} max={1} step={0.05} value={grade.shadows} disabled={locked} onCommit={(shadows) => setGrade({ shadows: Number(shadows) })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeWhites')} type="number" min={-1} max={1} step={0.05} value={grade.whites} disabled={locked} onCommit={(whites) => setGrade({ whites: Number(whites) })} />
          <Field label={t('inspector.gradeBlacks')} type="number" min={-1} max={1} step={0.05} value={grade.blacks} disabled={locked} onCommit={(blacks) => setGrade({ blacks: Number(blacks) })} />
        </div>
        <Field label={t('inspector.gradeVibrance')} type="number" min={-1} max={1} step={0.05} value={grade.vibrance} disabled={locked} onCommit={(vibrance) => setGrade({ vibrance: Number(vibrance) })} />
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeLevels')}>
        <h4 className="grade-group__title">{t('inspector.gradeLevels')}</h4>
        <div className="field-row">
          <Field label={t('inspector.gradeInBlack')} type="number" min={0} max={Math.max(0, levels.inWhite - 0.01)} step={0.01} value={levels.inBlack} disabled={locked} onCommit={(inBlack) => setGrade({ levels: { inBlack: Number(inBlack) } })} />
          <Field label={t('inspector.gradeInWhite')} type="number" min={Math.min(1, levels.inBlack + 0.01)} max={1} step={0.01} value={levels.inWhite} disabled={locked} onCommit={(inWhite) => setGrade({ levels: { inWhite: Number(inWhite) } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeGamma')} type="number" min={0.1} max={10} step={0.05} value={levels.gamma} disabled={locked} onCommit={(gamma) => setGrade({ levels: { gamma: Number(gamma) } })} />
          <Field label={t('inspector.gradeOutBlack')} type="number" min={0} max={Math.max(0, levels.outWhite - 0.01)} step={0.01} value={levels.outBlack} disabled={locked} onCommit={(outBlack) => setGrade({ levels: { outBlack: Number(outBlack) } })} />
        </div>
        <Field label={t('inspector.gradeOutWhite')} type="number" min={Math.min(1, levels.outBlack + 0.01)} max={1} step={0.01} value={levels.outWhite} disabled={locked} onCommit={(outWhite) => setGrade({ levels: { outWhite: Number(outWhite) } })} />
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeCurves')}>
        <h4 className="grade-group__title">{t('inspector.gradeCurves')}</h4>
        <p className="inspector__meta">{t('inspector.gradeCurveHint')}</p>
        {CURVE_CHANNELS.map(({ channel, key }) => (
          <CurveField
            key={channel}
            label={t(key)}
            points={grade.curves[channel]}
            disabled={locked}
            badHint={t('inspector.gradeCurveBad')}
            onCommit={(points) => setGrade({ curves: { [channel]: points } })}
          />
        ))}
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeWheels')}>
        <h4 className="grade-group__title">{t('inspector.gradeWheels')}</h4>
        {WHEELS.map(({ wheel, key }) => (
          <div key={wheel} className="grade-wheel" data-wheel={wheel}>
            <span className="grade-wheel__name">{t(key)}</span>
            <div className="field-row">
              {WHEEL_CHANNELS.map(({ channel, label }) => (
                <Field
                  key={channel}
                  label={`${t(key)} ${label}`}
                  type="number"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={grade.wheels[wheel][channel]}
                  disabled={locked}
                  onCommit={(value) => setGrade({ wheels: { [wheel]: { [channel]: Number(value) } } })}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeHsl')}>
        <h4 className="grade-group__title">{t('inspector.gradeHsl')}</h4>
        {HSL_BANDS.map((band) => (
          <div key={band} className="grade-band" data-band={band}>
            <span className="grade-band__name">{t(BAND_KEYS[band])}</span>
            <div className="field-row grade-band__row">
              <Field label={`${t(BAND_KEYS[band])} ${t('inspector.gradeHslHue')}`} type="number" min={-1} max={1} step={0.05} value={grade.hsl[band].hue} disabled={locked} onCommit={(hue) => setGrade({ hsl: { [band]: { hue: Number(hue) } } })} />
              <Field label={`${t(BAND_KEYS[band])} ${t('inspector.gradeHslSaturation')}`} type="number" min={-1} max={1} step={0.05} value={grade.hsl[band].saturation} disabled={locked} onCommit={(saturation) => setGrade({ hsl: { [band]: { saturation: Number(saturation) } } })} />
              <Field label={`${t(BAND_KEYS[band])} ${t('inspector.gradeHslLuminance')}`} type="number" min={-1} max={1} step={0.05} value={grade.hsl[band].luminance} disabled={locked} onCommit={(luminance) => setGrade({ hsl: { [band]: { luminance: Number(luminance) } } })} />
            </div>
          </div>
        ))}
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeSplit')}>
        <h4 className="grade-group__title">{t('inspector.gradeSplit')}</h4>
        <div className="field-row">
          <Field label={t('inspector.gradeSplitShadows')} type="color" value={grade.split.shadows} disabled={locked} onCommit={(shadows) => setGrade({ split: { shadows: String(shadows).toLowerCase() } })} />
          <Field label={t('inspector.gradeSplitHighlights')} type="color" value={grade.split.highlights} disabled={locked} onCommit={(highlights) => setGrade({ split: { highlights: String(highlights).toLowerCase() } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeSplitAmount')} type="number" min={0} max={1} step={0.05} value={grade.split.amount} disabled={locked} onCommit={(amount) => setGrade({ split: { amount: Number(amount) } })} />
          <Field label={t('inspector.gradeSplitBalance')} type="number" min={-1} max={1} step={0.05} value={grade.split.balance} disabled={locked} onCommit={(balance) => setGrade({ split: { balance: Number(balance) } })} />
        </div>
      </div>

      <div className="grade-group grade-lut" role="group" aria-label={t('inspector.gradeLut')}>
        <h4 className="grade-group__title">{t('inspector.gradeLut')}</h4>
        <label className="field">
          <span className="field__label">{t('inspector.gradeLut')}</span>
          <select
            className="field__input"
            data-testid="grade-lut-select"
            aria-label={t('inspector.gradeLut')}
            value={grade.lut?.id ?? ''}
            disabled={locked}
            onChange={(event) => {
              const id = event.target.value;
              setGrade({ lut: id === '' ? null : { id, intensity: grade.lut?.intensity ?? 1 } });
            }}
          >
            <option value="">{t('inspector.gradeLutNone')}</option>
            {project.luts.map((lut) => (
              <option key={lut.id} value={lut.id}>
                {lut.name}
              </option>
            ))}
          </select>
        </label>
        <Field
          label={t('inspector.gradeLutIntensity')}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={grade.lut?.intensity ?? 1}
          disabled={locked || grade.lut === null}
          onCommit={(intensity) => {
            if (grade.lut !== null) setGrade({ lut: { id: grade.lut.id, intensity: Number(intensity) } });
          }}
        />
        <input
          ref={lutInput}
          type="file"
          accept=".cube"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="grade-lut-upload"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) void addLut(file);
          }}
        />
        <button
          type="button"
          className="button grade-lut__add"
          disabled={locked || lutBusy || dir === ''}
          onClick={() => lutInput.current?.click()}
        >
          {t('inspector.gradeLutUpload')}
        </button>
        {project.luts.length > 0 ? (
          <ul className="grade-lut__list" aria-label={t('inspector.gradeLutProject')}>
            {project.luts.map((lut) => (
              <li key={lut.id} className="grade-lut__item">
                <span className="grade-lut__name">{lut.name}</span>
                <button
                  type="button"
                  className="button button--ghost grade-lut__remove"
                  aria-label={`${t('inspector.gradeLutRemove')} ${lut.name}`}
                  disabled={locked}
                  onClick={() => removeLut(lut.id)}
                >
                  {t('inspector.gradeLutRemove')}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {lutError !== null ? <p className="inspector__meta grade-lut__error" role="alert">{lutError}</p> : null}
        <p className="inspector__meta">{t('inspector.gradeLutHint')}</p>
      </div>

      <div className="grade-group" role="group" aria-label={t('inspector.gradeEffects')}>
        <h4 className="grade-group__title">{t('inspector.gradeEffects')}</h4>
        <div className="field-row">
          <Field label={t('inspector.gradeVignette')} type="number" min={0} max={1} step={0.05} value={grade.effects.vignette} disabled={locked} onCommit={(vignette) => setGrade({ effects: { vignette: Number(vignette) } })} />
          <Field label={t('inspector.gradeGrain')} type="number" min={0} max={1} step={0.05} value={grade.effects.grain} disabled={locked} onCommit={(grain) => setGrade({ effects: { grain: Number(grain) } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeGlow')} type="number" min={0} max={1} step={0.05} value={grade.effects.glow} disabled={locked} onCommit={(glow) => setGrade({ effects: { glow: Number(glow) } })} />
          <Field label={t('inspector.gradeGlowRadius')} type="number" min={1} max={60} step={1} value={grade.effects.glowRadius} disabled={locked} onCommit={(glowRadius) => setGrade({ effects: { glowRadius: Number(glowRadius) } })} />
        </div>
        <div className="field-row">
          <Field label={t('inspector.gradeSharpen')} type="number" min={0} max={1} step={0.05} value={grade.effects.sharpen} disabled={locked} onCommit={(sharpen) => setGrade({ effects: { sharpen: Number(sharpen) } })} />
          <Field label={t('inspector.gradeBlur')} type="number" min={0} max={1} step={0.05} value={grade.effects.blur} disabled={locked} onCommit={(blur) => setGrade({ effects: { blur: Number(blur) } })} />
        </div>
      </div>
    </section>
  );
}

function pluginParamDefault(spec: PluginVfxParam): number | string | boolean {
  if (spec.default !== undefined) return spec.default;
  if (spec.type === 'boolean') return false;
  if (spec.type === 'string') return spec.enum?.[0] ?? '';
  return spec.minimum ?? 0;
}

export function FinishingSection({
  clip,
  track,
  store,
  dir = '',
  project,
  client,
}: {
  clip: Clip;
  track: Track;
  store: StoreApi<EditorState>;
  dir?: string;
  project: Project;
  client?: StudioApi;
}) {
  const t = useT();
  const [pluginVfx, setPluginVfx] = useState<PluginVfx[]>([]);
  useEffect(() => {
    if (client === undefined) return;
    let live = true;
    client
      .get<{ vfx: PluginVfx[] }>('api/vfx')
      .then((data) => {
        if (live) setPluginVfx(data.vfx);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client]);
  if (track.kind !== 'video' || clip.text !== null) return null;
  const locked = track.locked;
  const adjustment = clip.adjustment;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const sourceAsset = clip.assetId === null ? undefined : project.assets.find((asset) => asset.id === clip.assetId);
  const sourceWidth = sourceAsset?.width ?? project.width;
  const sourceHeight = sourceAsset?.height ?? project.height;
  const canAutoFill =
    !locked && ((sourceAsset?.width !== null && sourceAsset?.width !== undefined && sourceAsset.height !== null && sourceAsset.height !== undefined) || clip.compId !== null);
  /* A null object has no picture: only its controller motion is editable here. */
  if (clip.nullObject) {
    return (
      <section className="inspector__section" aria-label={t('inspector.motion')} data-testid="inspector-null-motion">
        <h3>{t('inspector.motion')}</h3>
        <label className="field">
          <span className="field__label">{t('inspector.motion')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.motion')}
            value={clip.motion}
            disabled={locked}
            onChange={(event) => update({ motion: event.target.value })}
          >
            {MOTIONS.map((motion) => (
              <option key={motion} value={motion}>
                {t(MOTION_KEYS[motion])}
              </option>
            ))}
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
        <p className="inspector__meta">{t('inspector.nullMotionHint')}</p>
      </section>
    );
  }
  /* A bypassed adjustment layer is an empty picture clip; keep its toggle reachable. */
  if (clip.assetId === null && !adjustment) {
    return (
      <section className="inspector__section inspector__section--adjustment" aria-label={t('inspector.adjustment')}>
        <h3>{t('inspector.adjustment')}</h3>
        <label className="finishing__toggle">
          <input type="checkbox" checked={false} disabled={locked} onChange={(event) => update({ adjustment: event.target.checked })} />
          {t('inspector.adjustmentToggle')}
        </label>
        <p className="inspector__meta">{t('inspector.adjustmentHint')}</p>
      </section>
    );
  }
  const previous = previousPicture(track, clip);
  const transition = clip.transition;
  const limit = previous === null ? 0 : Math.min(previous.duration, clip.duration, 5);
  const canTransition = !adjustment && previous !== null && limit >= MIN_TRANSITION_DURATION;
  const duration = transition?.duration ?? Math.min(0.5, limit);

  function setTransition(kind: string): void {
    if (kind === 'none') {
      update({ transition: null });
      return;
    }
    update({ transition: { kind, duration: Math.max(MIN_TRANSITION_DURATION, Math.min(duration, limit)) } });
  }

  function addVfx(id: VfxId): void {
    const current = clip.effects ?? [];
    if (current.length >= MAX_CLIP_EFFECTS) return;
    update({ effects: [...current, { id, strength: 1 }] });
  }

  function setVfxStrength(index: number, strength: number): void {
    const next = (clip.effects ?? []).map((item, i) => (i === index ? { ...item, strength } : item));
    update({ effects: next });
  }

  function removeVfx(index: number): void {
    update({ effects: (clip.effects ?? []).filter((_, i) => i !== index) });
  }

  function addPluginVfx(contribution: PluginVfx): void {
    const current = clip.pluginEffects ?? [];
    if (current.length >= MAX_CLIP_EFFECTS) return;
    const params: Record<string, number | string | boolean> = {};
    for (const [name, spec] of Object.entries(contribution.params)) params[name] = pluginParamDefault(spec);
    update({ pluginEffects: [...current, { plugin: contribution.pluginId, effect: contribution.id, strength: 1, params }] });
  }

  function setPluginVfxStrength(index: number, strength: number): void {
    update({ pluginEffects: (clip.pluginEffects ?? []).map((item, i) => (i === index ? { ...item, strength } : item)) });
  }

  function setPluginVfxParam(index: number, name: string, value: number | string | boolean): void {
    update({
      pluginEffects: (clip.pluginEffects ?? []).map((item, i) => (i === index ? { ...item, params: { ...item.params, [name]: value } } : item)),
    });
  }

  function removePluginVfx(index: number): void {
    update({ pluginEffects: (clip.pluginEffects ?? []).filter((_, i) => i !== index) });
  }

  function addMask(): void {
    if (clip.masks.length >= MAX_MASKS) return;
    update({
      masks: [...clip.masks, { x: 0.6, y: 0.8, width: 0.4, height: 0.2, mode: 'paint' as MaskMode, color: '#000000', strength: 12 }],
    });
  }

  /* Keep the region inside the clip box so an edit never sends an op the schema refuses. */
  function setMask(index: number, patch: Partial<ClipMask>): void {
    const next = clip.masks.map((mask, i) => {
      if (i !== index) return mask;
      const merged = { ...mask, ...patch };
      merged.width = Math.min(1, Math.max(MASK_MIN_SIZE, merged.width));
      merged.height = Math.min(1, Math.max(MASK_MIN_SIZE, merged.height));
      merged.x = Math.min(1 - merged.width, Math.max(0, merged.x));
      merged.y = Math.min(1 - merged.height, Math.max(0, merged.y));
      merged.strength = Math.min(100, Math.max(1, merged.strength));
      return merged;
    });
    update({ masks: next });
  }

  function removeMask(index: number): void {
    update({ masks: clip.masks.filter((_, i) => i !== index) });
  }

  const labelFor = (slug: string): string =>
    slug
      .split('-')
      .map((part) => (part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
      .join(' ');

  const transitionGroups: Array<{ label: string; kinds: TransitionKind[] }> = [
    { label: 'Fades & Dissolves', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'fades') },
    { label: 'Slides & Covers', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'slides') },
    { label: 'Wipes & Geometry', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'wipes') },
    { label: 'Zoom & Slices', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'zoom') },
    { label: 'Energy & Glitch', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'energy') },
    { label: 'Mattes & Cutouts', kinds: TRANSITIONS.filter((k) => transitionCategory(k) === 'matte') },
  ];

  return (
    <>
      <section className="inspector__section inspector__section--adjustment" aria-label={t('inspector.adjustment')}>
        <h3>{t('inspector.adjustment')}</h3>
        <label className="finishing__toggle">
          <input
            type="checkbox"
            checked={clip.adjustment}
            disabled={locked}
            onChange={(event) => update({ adjustment: event.target.checked })}
          />
          {t('inspector.adjustmentToggle')}
        </label>
        <p className="inspector__meta">{t('inspector.adjustmentHint')}</p>
      </section>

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

      <AdvancedGradeSection clip={clip} locked={locked} update={update} project={project} dir={dir} store={store} />

      <ColourKeySection clip={clip} locked={locked} update={update} />

      {adjustment ? null : (
        <>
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

      <section className="inspector__section" aria-label={t('inspector.masks')}>
        <div className="finishing__head">
          <h3>{t('inspector.masks')}</h3>
          <button
            type="button"
            className="button button--ghost finishing__reset"
            disabled={locked || clip.masks.length >= MAX_MASKS}
            onClick={addMask}
          >
            {t('inspector.masksAdd')}
          </button>
        </div>
        <p className="inspector__meta">{t('inspector.masksHint')}</p>
        {clip.masks.map((mask, index) => (
          <div key={index} className="masks__item" data-mask-index={index}>
            <div className="masks__row">
              <label className="field">
                <span className="field__label">{t('inspector.maskMode')}</span>
                <select
                  className="field__input"
                  aria-label={`${t('inspector.maskMode')} ${index + 1}`}
                  value={mask.mode}
                  disabled={locked}
                  onChange={(event) => setMask(index, { mode: event.target.value as MaskMode })}
                >
                  {MASK_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {t(MASK_MODE_KEYS[mode])}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button button--ghost finishing__reset"
                aria-label={`${t('inspector.masksRemove')} ${index + 1}`}
                disabled={locked}
                onClick={() => removeMask(index)}
              >
                {t('inspector.masksRemove')}
              </button>
            </div>
            <div className="field-row">
              <Field label={t('inspector.maskX')} type="number" min={0} max={0.99} step={0.01} value={mask.x} disabled={locked} onCommit={(x) => setMask(index, { x: Number(x) })} />
              <Field label={t('inspector.maskY')} type="number" min={0} max={0.99} step={0.01} value={mask.y} disabled={locked} onCommit={(y) => setMask(index, { y: Number(y) })} />
            </div>
            <div className="field-row">
              <Field label={t('inspector.maskWidth')} type="number" min={MASK_MIN_SIZE} max={1} step={0.01} value={mask.width} disabled={locked} onCommit={(width) => setMask(index, { width: Number(width) })} />
              <Field label={t('inspector.maskHeight')} type="number" min={MASK_MIN_SIZE} max={1} step={0.01} value={mask.height} disabled={locked} onCommit={(height) => setMask(index, { height: Number(height) })} />
            </div>
            <div className="field-row">
              <Field
                label={t('inspector.maskColor')}
                type="color"
                value={mask.color}
                disabled={locked || mask.mode !== 'paint'}
                onCommit={(color) => setMask(index, { color: String(color).toLowerCase() })}
              />
              <Field
                label={t('inspector.maskStrength')}
                type="number"
                min={1}
                max={100}
                step={1}
                value={mask.strength}
                disabled={locked || mask.mode === 'paint'}
                onCommit={(strength) => setMask(index, { strength: Number(strength) })}
              />
            </div>
          </div>
        ))}
      </section>
        </>
      )}

      <section className="inspector__section" aria-label={t('inspector.layerOrder')}>
        <h3>{t('inspector.layerOrder')}</h3>
        {adjustment ? null : (
          <label className="field">
            <span className="field__label">{t('inspector.blendMode')}</span>
            <select
              className="field__input"
              aria-label={t('inspector.blendMode')}
              value={clip.blend}
              disabled={locked}
              onChange={(event) => update({ blend: event.target.value as Blend })}
            >
              {BLEND_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {labelFor(mode)}
                </option>
              ))}
            </select>
          </label>
        )}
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

      {adjustment ? null : (
        <>
      <section className="inspector__section" aria-label={t('inspector.cropFlipAria')}>
        <div className="finishing__head">
          <h3>{t('inspector.cropFlip')}</h3>
          <div className="finishing__buttons">
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={!canAutoFill}
              onClick={() => update({ autoFill: true })}
            >
              {t('inspector.fillFrame')}
            </button>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked}
              onClick={() => update({ crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false })}
            >
              {t('common.reset')}
            </button>
          </div>
        </div>
        <div
          className="crop-preview"
          data-testid="crop-preview"
          aria-label={t('inspector.cropPreview')}
          style={{ width: `${Math.round(84 * Math.max(0.5, Math.min(2.5, sourceWidth / sourceHeight)))}px` }}
        >
          <div
            className="crop-preview__kept"
            style={{
              left: `${clip.crop.left * 100}%`,
              top: `${clip.crop.top * 100}%`,
              right: `${clip.crop.right * 100}%`,
              bottom: `${clip.crop.bottom * 100}%`,
            }}
          />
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
            {MOTIONS.map((motion) => (
              <option key={motion} value={motion}>
                {t(MOTION_KEYS[motion])}
              </option>
            ))}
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
        <label className="field">
          <span className="field__label">{t('inspector.motionEdge')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.motionEdge')}
            value={clip.motionEdge ?? 'none'}
            disabled={locked || clip.motion === 'none'}
            onChange={(event) => update({ motionEdge: event.target.value })}
          >
            {MOTION_EDGES.map((edge) => (
              <option key={edge} value={edge}>
                {t(motionEdgeLabelKey(edge) as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        {clip.motion !== 'none' && motionExposesEdges(clip.motion, clip.motionStrength) ? (
          <p className="inspector__meta">{t('inspector.motionEdgeHint')}</p>
        ) : null}
        <Field
          label={t('inspector.shutterAngle')}
          type="number"
          min={0}
          max={360}
          step={1}
          value={clip.shutterAngle}
          disabled={locked}
          onCommit={(value) => update({ shutterAngle: value })}
        />
        <Field
          label={t('inspector.shutterSamples')}
          type="number"
          min={2}
          max={16}
          step={1}
          value={clip.shutterSamples}
          disabled={locked || clip.shutterAngle === 0}
          onCommit={(value) => update({ shutterSamples: Math.round(Number(value)) })}
        />
        <Field
          label={t('inspector.shutterPhase')}
          type="number"
          min={-360}
          max={360}
          step={1}
          value={clip.shutterPhase}
          disabled={locked || clip.shutterAngle === 0}
          onCommit={(value) => update({ shutterPhase: value })}
        />
        {clip.shutterAngle > 0 ? <p className="inspector__meta">{t('inspector.shutterHint')}</p> : null}
      </section>
        </>
      )}

      <section className="inspector__section" aria-label={t('inspector.vfx')}>
        <div className="finishing__head">
          <h3>{t('inspector.vfx')}</h3>
          {(clip.effects ?? []).length > 0 ? (
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked}
              onClick={() => update({ effects: [] })}
            >
              {t('inspector.vfxClear')}
            </button>
          ) : null}
        </div>
        <p className="inspector__meta">{t('inspector.vfxHint')}</p>
        {(clip.effects ?? []).map((effect, index) => (
          <div key={`${effect.id}-${index}`} className="field-row">
            <Field
              label={vfxLabel(effect.id)}
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={effect.strength}
              disabled={locked}
              onCommit={(val) => setVfxStrength(index, Number(val))}
            />
            <button
              type="button"
              className="button button--ghost finishing__reset"
              disabled={locked}
              aria-label={`${t('inspector.vfxRemove')} ${vfxLabel(effect.id)}`}
              onClick={() => removeVfx(index)}
            >
              {t('inspector.vfxRemove')}
            </button>
          </div>
        ))}
        {(clip.effects ?? []).length < MAX_CLIP_EFFECTS ? (
          <label className="field">
            <span className="field__label">{t('inspector.vfxAdd')}</span>
            <select
              className="field__input"
              aria-label={t('inspector.vfxAdd')}
              value=""
              disabled={locked}
              onChange={(event) => {
                if (event.target.value !== '') addVfx(event.target.value as VfxId);
              }}
            >
              <option value="">{t('inspector.vfxChoose')}</option>
              {VFX_IDS.map((id) => (
                <option key={id} value={id}>
                  {vfxLabel(id)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="finishing__plugin-vfx">
          <div className="finishing__head">
            <h4>{t('inspector.pluginVfx')}</h4>
            {(clip.pluginEffects ?? []).length > 0 ? (
              <button
                type="button"
                className="button button--ghost finishing__reset"
                disabled={locked}
                onClick={() => update({ pluginEffects: [] })}
              >
                {t('inspector.vfxClear')}
              </button>
            ) : null}
          </div>
          <p className="inspector__meta">{t('inspector.pluginVfxHint')}</p>
          {(clip.pluginEffects ?? []).map((ref, index) => {
            const contribution = pluginVfx.find((item) => item.pluginId === ref.plugin && item.id === ref.effect);
            const title = contribution?.title ?? `${ref.plugin}/${ref.effect}`;
            const params = contribution?.params ?? {};
            return (
              <div key={`${ref.plugin}/${ref.effect}-${index}`} className="finishing__plugin-effect">
                <div className="field-row">
                  <Field
                    label={`${title} ${t('inspector.pluginVfxStrength')}`}
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={ref.strength}
                    disabled={locked}
                    onCommit={(val) => setPluginVfxStrength(index, Number(val))}
                  />
                  <button
                    type="button"
                    className="button button--ghost finishing__reset"
                    disabled={locked}
                    aria-label={`${t('inspector.pluginVfxRemove')} ${title}`}
                    onClick={() => removePluginVfx(index)}
                  >
                    {t('inspector.vfxRemove')}
                  </button>
                </div>
                {Object.entries(params).map(([name, spec]) => {
                  const value = ref.params[name] ?? pluginParamDefault(spec);
                  if (spec.type === 'boolean') {
                    return (
                      <label key={name} className="field field--check">
                        <input
                          type="checkbox"
                          checked={value === true}
                          disabled={locked}
                          onChange={(event) => setPluginVfxParam(index, name, event.target.checked)}
                        />
                        <span>{name}</span>
                      </label>
                    );
                  }
                  if (spec.type === 'string' && spec.enum !== undefined) {
                    return (
                      <label key={name} className="field">
                        <span className="field__label">{name}</span>
                        <select
                          className="field__input"
                          aria-label={`${title} ${name}`}
                          value={String(value)}
                          disabled={locked}
                          onChange={(event) => setPluginVfxParam(index, name, event.target.value)}
                        >
                          {spec.enum.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  }
                  if (spec.type === 'string') {
                    return (
                      <Field
                        key={name}
                        label={`${title} ${name}`}
                        value={String(value)}
                        disabled={locked}
                        onCommit={(val) => setPluginVfxParam(index, name, String(val))}
                      />
                    );
                  }
                  return (
                    <Field
                      key={name}
                      label={`${title} ${name}`}
                      type="number"
                      min={spec.minimum}
                      max={spec.maximum}
                      step={spec.type === 'integer' ? 1 : 0.1}
                      value={Number(value)}
                      disabled={locked}
                      onCommit={(val) => setPluginVfxParam(index, name, spec.type === 'integer' ? Math.round(Number(val)) : Number(val))}
                    />
                  );
                })}
              </div>
            );
          })}
          {pluginVfx.length > 0 && (clip.pluginEffects ?? []).length < MAX_CLIP_EFFECTS ? (
            <label className="field">
              <span className="field__label">{t('inspector.pluginVfxAdd')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.pluginVfxAdd')}
                value=""
                disabled={locked}
                onChange={(event) => {
                  const found = pluginVfx.find((item) => `${item.pluginId}/${item.id}` === event.target.value);
                  if (found !== undefined) addPluginVfx(found);
                }}
              >
                <option value="">{t('inspector.pluginVfxChoose')}</option>
                {pluginVfx.map((item) => (
                  <option key={`${item.pluginId}/${item.id}`} value={`${item.pluginId}/${item.id}`}>
                    {`${item.pluginName}: ${item.title}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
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
              {transitionGroups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.kinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {labelFor(kind)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <Field
            label={t('inspector.transitionLength')}
            type="number"
            min={MIN_TRANSITION_DURATION}
            max={Math.max(MIN_TRANSITION_DURATION, limit)}
            step={0.01}
            value={duration}
            disabled={locked || transition === null}
            onCommit={(next) =>
              update({
                transition: {
                  kind: transition!.kind,
                  duration: Math.max(MIN_TRANSITION_DURATION, Math.min(Number(next), limit)),
                },
              })
            }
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