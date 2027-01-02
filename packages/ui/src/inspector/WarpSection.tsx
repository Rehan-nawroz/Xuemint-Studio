import {
  LIQUIFY_MODES,
  WARP_KEYS_MAX,
  WARP_MESH_MAX,
  WARP_MESH_MIN,
  WARP_PINS_MAX,
  WARP_RADIUS_DEFAULT,
  WARP_STROKES_MAX,
  WARP_STRENGTH_DEFAULT,
  isNeutralWarp,
  regularMeshPoints,
  type Clip,
  type LiquifyMode,
  type LiquifyStroke,
  type Track,
  type WarpMesh,
  type WarpPin,
  type WarpPoint,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const MODE_KEYS: Record<LiquifyMode, MessageKey> = {
  push: 'inspector.warpModePush',
  pinch: 'inspector.warpModePinch',
  bulge: 'inspector.warpModeBulge',
  twirl: 'inspector.warpModeTwirl',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function point(x: number, y: number): WarpPoint {
  return { x: round(clamp(x, -2, 3), 4), y: round(clamp(y, -2, 3), 4) };
}

/** The next key time: 0 for the first key, else half a second after the last key (clamped to the clip). */
function nextKeyTime(keys: readonly { at: number }[], duration: number): number | null {
  if (keys.length === 0) return 0;
  const last = keys[keys.length - 1]!.at;
  const next = Math.min(duration, last + 0.5);
  return next > last + 0.001 ? round(next, 3) : null;
}

/** Keep keys strictly ascending and at least 1 ms apart so an edit never sends a refused op. */
function sortKeys<T extends { at: number }>(keys: T[]): T[] {
  const sorted = [...keys].sort((a, b) => a.at - b.at);
  const out: T[] = [];
  for (const key of sorted) {
    if (out.length > 0 && key.at - out[out.length - 1]!.at < 0.001) continue;
    out.push(key);
  }
  return out;
}

/**
 * Control-point warp (A40): puppet pins (moving-least-squares similarity), a control mesh
 * (triangular grid warp) and liquify strokes, all keyframed on the clip-local clock. Every edit
 * goes through the batch-only `warp.set` / `warp.remove` ops; the renderer bakes the deformation
 * into the clip's source frames and the Stage previews the same inverse map.
 */
export function WarpSection({
  clip,
  track,
  store,
}: {
  clip: Clip;
  track: Track;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  if (
    track.kind !== 'video' ||
    clip.text !== null ||
    clip.assetId === null ||
    clip.adjustment ||
    clip.nullObject ||
    clip.compId !== null ||
    clip.shape !== null ||
    clip.model !== null ||
    clip.particles !== null ||
    clip.waveform !== null
  ) {
    return null;
  }
  const locked = track.locked;
  const warp = clip.warp;
  const pins = warp?.pins ?? [];
  const mesh = warp?.mesh ?? null;
  const liquify = warp?.liquify ?? [];
  const duration = clip.duration;

  const commit = (next: { pins: WarpPin[]; mesh: WarpMesh | null; liquify: LiquifyStroke[] }): void => {
    if (locked) return;
    if (next.pins.length === 0 && next.mesh === null && next.liquify.length === 0) {
      if (clip.warp !== null) void store.getState().apply([{ op: 'warp.remove', args: { clipId: clip.id } }]);
      return;
    }
    void store.getState().apply([
      { op: 'warp.set', args: { clipId: clip.id, pins: next.pins, mesh: next.mesh, liquify: next.liquify } },
    ]);
  };

  const addPin = (): void => {
    if (pins.length >= WARP_PINS_MAX) return;
    commit({ pins: [...pins, { x: 0.5, y: 0.5, keyframes: [{ at: 0, x: 0.5, y: 0.5 }] }], mesh, liquify });
  };
  const setPin = (index: number, patch: Partial<WarpPin>): void => {
    commit({ pins: pins.map((pin, i) => (i === index ? { ...pin, ...patch } : pin)), mesh, liquify });
  };
  const removePin = (index: number): void => {
    commit({ pins: pins.filter((_, i) => i !== index), mesh, liquify });
  };
  const setPinKey = (pinIndex: number, keyIndex: number, patch: Partial<WarpPin['keyframes'][number]>): void => {
    commit({
      pins: pins.map((pin, i) =>
        i === pinIndex
          ? { ...pin, keyframes: sortKeys(pin.keyframes.map((key, k) => (k === keyIndex ? { ...key, ...patch } : key))) }
          : pin,
      ),
      mesh,
      liquify,
    });
  };
  const addPinKey = (pinIndex: number): void => {
    const pin = pins[pinIndex]!;
    const at = nextKeyTime(pin.keyframes, duration);
    if (at === null || pin.keyframes.length >= WARP_KEYS_MAX) return;
    const last = pin.keyframes[pin.keyframes.length - 1];
    const position = last === undefined ? { x: pin.x, y: pin.y } : { x: last.x, y: last.y };
    commit({
      pins: pins.map((candidate, i) =>
        i === pinIndex ? { ...candidate, keyframes: [...candidate.keyframes, { at, x: position.x, y: position.y }] } : candidate,
      ),
      mesh,
      liquify,
    });
  };
  const removePinKey = (pinIndex: number, keyIndex: number): void => {
    commit({
      pins: pins.map((pin, i) => (i === pinIndex ? { ...pin, keyframes: pin.keyframes.filter((_, k) => k !== keyIndex) } : pin)),
      mesh,
      liquify,
    });
  };

  const addMesh = (): void => {
    const points = regularMeshPoints(3, 3);
    commit({
      pins,
      mesh: { cols: 3, rows: 3, points, keyframes: [{ at: 0, points: points.map((p) => ({ ...p })) }] },
      liquify,
    });
  };
  const removeMesh = (): void => {
    commit({ pins, mesh: null, liquify });
  };
  const setMeshSize = (cols: number, rows: number): void => {
    const c = clamp(Math.round(cols), WARP_MESH_MIN, WARP_MESH_MAX);
    const r = clamp(Math.round(rows), WARP_MESH_MIN, WARP_MESH_MAX);
    const points = regularMeshPoints(c, r);
    commit({
      pins,
      mesh: {
        cols: c,
        rows: r,
        points,
        keyframes: mesh === null || mesh.keyframes.length === 0 ? [] : [{ at: 0, points: points.map((p) => ({ ...p })) }],
      },
      liquify,
    });
  };
  const setMeshKey = (keyIndex: number, patch: Partial<WarpMesh['keyframes'][number]>): void => {
    if (mesh === null) return;
    commit({
      pins,
      mesh: { ...mesh, keyframes: sortKeys(mesh.keyframes.map((key, k) => (k === keyIndex ? { ...key, ...patch } : key))) },
      liquify,
    });
  };
  const setMeshPoint = (keyIndex: number, pointIndex: number, patch: Partial<WarpPoint>): void => {
    if (mesh === null) return;
    commit({
      pins,
      mesh: {
        ...mesh,
        keyframes: mesh.keyframes.map((key, k) =>
          k === keyIndex ? { ...key, points: key.points.map((p, i) => (i === pointIndex ? { ...p, ...patch } : p)) } : key,
        ),
      },
      liquify,
    });
  };
  const addMeshKey = (): void => {
    if (mesh === null) return;
    const at = nextKeyTime(mesh.keyframes, duration);
    if (at === null || mesh.keyframes.length >= WARP_KEYS_MAX) return;
    const last = mesh.keyframes[mesh.keyframes.length - 1];
    const points = (last === undefined ? mesh.points : last.points).map((p) => ({ ...p }));
    commit({ pins, mesh: { ...mesh, keyframes: [...mesh.keyframes, { at, points }] }, liquify });
  };
  const removeMeshKey = (keyIndex: number): void => {
    if (mesh === null) return;
    commit({ pins, mesh: { ...mesh, keyframes: mesh.keyframes.filter((_, k) => k !== keyIndex) }, liquify });
  };

  const addStroke = (): void => {
    if (liquify.length >= WARP_STROKES_MAX) return;
    commit({
      pins,
      mesh,
      liquify: [
        ...liquify,
        { mode: 'push', x: 0.5, y: 0.5, radius: WARP_RADIUS_DEFAULT, strength: WARP_STRENGTH_DEFAULT, dx: 0.1, dy: 0, keyframes: [] },
      ],
    });
  };
  const setStroke = (index: number, patch: Partial<LiquifyStroke>): void => {
    commit({
      pins,
      mesh,
      liquify: liquify.map((stroke, i) => {
        if (i !== index) return stroke;
        const merged = { ...stroke, ...patch };
        merged.x = round(clamp(merged.x, -2, 3), 4);
        merged.y = round(clamp(merged.y, -2, 3), 4);
        merged.radius = round(clamp(merged.radius, 0.01, 1), 4);
        merged.strength = round(clamp(merged.strength, 0, 1), 4);
        merged.dx = round(clamp(merged.dx, -1, 1), 4);
        merged.dy = round(clamp(merged.dy, -1, 1), 4);
        return merged;
      }),
    });
  };
  const removeStroke = (index: number): void => {
    commit({ pins, mesh, liquify: liquify.filter((_, i) => i !== index) });
  };

  return (
    <section className="inspector__section" aria-label={t('inspector.warp')} data-testid="inspector-warp">
      <div className="finishing__head">
        <h3>{t('inspector.warp')}</h3>
      </div>
      <p className="inspector__hint">{t('inspector.warpHint')}</p>
      <p className="inspector__hint" data-testid="warp-status">
        {warp === null || isNeutralWarp(warp)
          ? t('inspector.warpNone')
          : t('inspector.warpStatus', {
              pins: pins.length,
              mesh: mesh === null ? t('inspector.warpNoMesh') : t('inspector.warpMeshStatus', { cols: mesh.cols, rows: mesh.rows }),
              strokes: liquify.length,
            })}
      </p>
      <h4>{t('inspector.warpPins')}</h4>
      {pins.map((pin, index) => (
        <div key={index} className="warp__item" data-warp-pin={index}>
          <div className="field-row">
            <Field
              label={t('inspector.warpRestX')}
              type="number"
              min={-2}
              max={3}
              step={0.01}
              value={pin.x}
              disabled={locked}
              onCommit={(value) => setPin(index, { x: point(Number(value), pin.y).x })}
            />
            <Field
              label={t('inspector.warpRestY')}
              type="number"
              min={-2}
              max={3}
              step={0.01}
              value={pin.y}
              disabled={locked}
              onCommit={(value) => setPin(index, { y: point(pin.x, Number(value)).y })}
            />
            <button type="button" className="button button--ghost" disabled={locked} onClick={() => removePin(index)}>
              {t('inspector.warpRemovePin')}
            </button>
          </div>
          {pin.keyframes.map((key, keyIndex) => (
            <div key={keyIndex} className="field-row" data-warp-pin-key={keyIndex}>
              <Field
                label={t('inspector.warpAt')}
                type="number"
                min={0}
                max={duration}
                step={0.01}
                value={key.at}
                disabled={locked}
                onCommit={(value) => setPinKey(index, keyIndex, { at: clamp(Number(value), 0, duration) })}
              />
              <Field
                label={t('inspector.warpX')}
                type="number"
                min={-2}
                max={3}
                step={0.01}
                value={key.x}
                disabled={locked}
                onCommit={(value) => setPinKey(index, keyIndex, { x: point(Number(value), key.y).x })}
              />
              <Field
                label={t('inspector.warpY')}
                type="number"
                min={-2}
                max={3}
                step={0.01}
                value={key.y}
                disabled={locked}
                onCommit={(value) => setPinKey(index, keyIndex, { y: point(key.x, Number(value)).y })}
              />
              <button type="button" className="button button--ghost" disabled={locked} onClick={() => removePinKey(index, keyIndex)}>
                {t('inspector.warpRemoveKey')}
              </button>
            </div>
          ))}
          <div className="field-row">
            <button
              type="button"
              className="button"
              data-testid={`warp-add-pin-key-${index}`}
              disabled={locked || pin.keyframes.length >= WARP_KEYS_MAX || nextKeyTime(pin.keyframes, duration) === null}
              onClick={() => addPinKey(index)}
            >
              {t('inspector.warpAddKey')}
            </button>
          </div>
        </div>
      ))}
      <div className="field-row">
        <button type="button" className="button" data-testid="warp-add-pin" disabled={locked || pins.length >= WARP_PINS_MAX} onClick={addPin}>
          {t('inspector.warpAddPin')}
        </button>
      </div>
      <h4>{t('inspector.warpMesh')}</h4>
      {mesh === null ? (
        <div className="field-row">
          <button type="button" className="button" data-testid="warp-add-mesh" disabled={locked} onClick={addMesh}>
            {t('inspector.warpAddMesh')}
          </button>
        </div>
      ) : (
        <div data-warp-mesh>
          <div className="field-row">
            <Field
              label={t('inspector.warpMeshCols')}
              type="number"
              min={WARP_MESH_MIN}
              max={WARP_MESH_MAX}
              step={1}
              value={mesh.cols}
              disabled={locked}
              onCommit={(value) => setMeshSize(Number(value), mesh.rows)}
            />
            <Field
              label={t('inspector.warpMeshRows')}
              type="number"
              min={WARP_MESH_MIN}
              max={WARP_MESH_MAX}
              step={1}
              value={mesh.rows}
              disabled={locked}
              onCommit={(value) => setMeshSize(mesh.cols, Number(value))}
            />
            <button type="button" className="button button--ghost" data-testid="warp-remove-mesh" disabled={locked} onClick={removeMesh}>
              {t('inspector.warpRemoveMesh')}
            </button>
          </div>
          {mesh.keyframes.map((key, keyIndex) => (
            <div key={keyIndex} data-warp-mesh-key={keyIndex}>
              <div className="field-row">
                <Field
                  label={t('inspector.warpAt')}
                  type="number"
                  min={0}
                  max={duration}
                  step={0.01}
                  value={key.at}
                  disabled={locked}
                  onCommit={(value) => setMeshKey(keyIndex, { at: clamp(Number(value), 0, duration) })}
                />
                <button type="button" className="button button--ghost" disabled={locked} onClick={() => removeMeshKey(keyIndex)}>
                  {t('inspector.warpRemoveMeshKey')}
                </button>
              </div>
              <div className="field-row">
                {key.points.map((p, pointIndex) => (
                  <span key={pointIndex} className="warp__point">
                    <Field
                      label={t('inspector.warpPointX', { n: pointIndex + 1 })}
                      type="number"
                      min={-2}
                      max={3}
                      step={0.01}
                      value={p.x}
                      disabled={locked}
                      onCommit={(value) => setMeshPoint(keyIndex, pointIndex, { x: point(Number(value), p.y).x })}
                    />
                    <Field
                      label={t('inspector.warpPointY', { n: pointIndex + 1 })}
                      type="number"
                      min={-2}
                      max={3}
                      step={0.01}
                      value={p.y}
                      disabled={locked}
                      onCommit={(value) => setMeshPoint(keyIndex, pointIndex, { y: point(p.x, Number(value)).y })}
                    />
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div className="field-row">
            <button
              type="button"
              className="button"
              data-testid="warp-add-mesh-key"
              disabled={locked || mesh.keyframes.length >= WARP_KEYS_MAX || nextKeyTime(mesh.keyframes, duration) === null}
              onClick={addMeshKey}
            >
              {t('inspector.warpAddMeshKey')}
            </button>
          </div>
        </div>
      )}
      <h4>{t('inspector.warpLiquify')}</h4>
      {liquify.map((stroke, index) => (
        <div key={index} className="warp__item" data-warp-stroke={index}>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('inspector.warpStrokeMode')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.warpStrokeMode')}
                value={stroke.mode}
                disabled={locked}
                onChange={(event) => setStroke(index, { mode: event.target.value as LiquifyMode })}
              >
                {LIQUIFY_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(MODE_KEYS[mode])}
                  </option>
                ))}
              </select>
            </label>
            <Field
              label={t('inspector.warpX')}
              type="number"
              min={-2}
              max={3}
              step={0.01}
              value={stroke.x}
              disabled={locked}
              onCommit={(value) => setStroke(index, { x: point(Number(value), stroke.y).x })}
            />
            <Field
              label={t('inspector.warpY')}
              type="number"
              min={-2}
              max={3}
              step={0.01}
              value={stroke.y}
              disabled={locked}
              onCommit={(value) => setStroke(index, { y: point(stroke.x, Number(value)).y })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.warpStrokeRadius')}
              type="number"
              min={0.01}
              max={1}
              step={0.01}
              value={stroke.radius}
              disabled={locked}
              onCommit={(value) => setStroke(index, { radius: clamp(Number(value), 0.01, 1) })}
            />
            <Field
              label={t('inspector.warpStrokeStrength')}
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={stroke.strength}
              disabled={locked}
              onCommit={(value) => setStroke(index, { strength: clamp(Number(value), 0, 1) })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.warpPushX')}
              type="number"
              min={-1}
              max={1}
              step={0.01}
              value={stroke.dx}
              disabled={locked || stroke.mode !== 'push'}
              onCommit={(value) => setStroke(index, { dx: clamp(Number(value), -1, 1) })}
            />
            <Field
              label={t('inspector.warpPushY')}
              type="number"
              min={-1}
              max={1}
              step={0.01}
              value={stroke.dy}
              disabled={locked || stroke.mode !== 'push'}
              onCommit={(value) => setStroke(index, { dy: clamp(Number(value), -1, 1) })}
            />
            <button type="button" className="button button--ghost" disabled={locked} onClick={() => removeStroke(index)}>
              {t('inspector.warpRemoveStroke')}
            </button>
          </div>
        </div>
      ))}
      <div className="field-row">
        <button type="button" className="button" data-testid="warp-add-stroke" disabled={locked || liquify.length >= WARP_STROKES_MAX} onClick={addStroke}>
          {t('inspector.warpAddStroke')}
        </button>
      </div>
    </section>
  );
}
