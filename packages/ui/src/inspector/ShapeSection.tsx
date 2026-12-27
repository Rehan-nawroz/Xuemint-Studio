import { useState } from 'react';
import {
  defaultShapeItem,
  SHAPE_KINDS,
  SHAPE_MAX_ITEMS,
  SHAPE_MAX_KEYS,
  SHAPE_MAX_OPERATORS,
  shapeItemNodesAt,
  type Clip,
  type ShapeItem,
  type ShapeKey,
  type ShapeKind,
  type ShapeLayer,
  type ShapeOperator,
  type ShapePoint,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

const OPERATOR_KINDS: ShapeOperator['kind'][] = ['trim', 'repeater', 'round', 'offset', 'wiggle', 'merge'];
const MERGE_MODES = ['add', 'subtract', 'intersect', 'exclude'] as const;

function defaultOperator(kind: ShapeOperator['kind']): ShapeOperator {
  if (kind === 'trim') return { kind, start: 0, end: 100, offset: 0, keys: [] };
  if (kind === 'repeater') return { kind, copies: 3, offsetX: 0.1, offsetY: 0, rotation: 0, scale: 1, opacity: 1 };
  if (kind === 'round') return { kind, radius: 0.05 };
  if (kind === 'offset') return { kind, distance: 0.05 };
  if (kind === 'wiggle') return { kind, frequency: 2, amplitude: 0.02, seed: 1 };
  return { kind, mode: 'subtract' };
}

/**
 * Vector shape layer editor (A31): add and remove shapes, switch kind, edit geometry, fill,
 * gradient, stroke, path operators (trim, repeater, round, offset, wiggle, boolean merge) and
 * path keys. Every change is one `clip.setShape` batch, so undo/redo and collaboration see it
 * like any other edit.
 */
export function ShapeSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const locked = track.locked;
  const [keyEdit, setKeyEdit] = useState<Record<number, number>>({});
  const shape = clip.shape;
  if (shape === null) return null;

  const update = (next: ShapeLayer): void => {
    if (locked) return;
    void store.getState().apply([{ op: 'clip.setShape', args: { clipId: clip.id, shape: next } }]);
  };
  const editItem = (index: number, patch: (item: ShapeItem) => ShapeItem): void => {
    update({ shapes: shape.shapes.map((item, i) => (i === index ? patch(item) : item)) });
  };
  const addItem = (kind: ShapeKind): void => {
    if (shape.shapes.length >= SHAPE_MAX_ITEMS) return;
    update({ shapes: [...shape.shapes, defaultShapeItem(kind)] });
  };
  const removeItem = (index: number): void => {
    if (shape.shapes.length <= 1) return;
    update({ shapes: shape.shapes.filter((_, i) => i !== index) });
  };
  const changeKind = (index: number, kind: ShapeKind): void => {
    setKeyEdit((current) => ({ ...current, [index]: -1 }));
    editItem(index, (item) => {
      if (item.kind === kind) return item;
      const fresh = defaultShapeItem(kind);
      return {
        ...fresh,
        fill: item.fill,
        stroke: item.stroke,
        ...(item.id === undefined ? {} : { id: item.id }),
      };
    });
  };
  const setPoint = (index: number, pointIndex: number, patch: Partial<ShapePoint>): void => {
    editItem(index, (item) => {
      const active = keyEdit[index] ?? -1;
      if (active >= 0 && active < item.keys.length) {
        const keys = item.keys.map((key, i) =>
          i === active
            ? { ...key, nodes: key.nodes.map((node, j) => (j === pointIndex ? { ...node, ...patch } : node)) }
            : key,
        );
        return { ...item, keys };
      }
      if (item.kind === 'polygon') {
        const points = (item.points ?? []).map((point, i) => (i === pointIndex ? { ...point, ...patch } : point));
        return { ...item, points };
      }
      const nodes = (item.nodes ?? []).map((node, i) => (i === pointIndex ? { ...node, ...patch } : node));
      return { ...item, nodes };
    });
  };
  const editOperator = (index: number, opIndex: number, patch: Record<string, unknown>): void => {
    editItem(index, (item) => ({
      ...item,
      operators: item.operators.map((op, i) => (i === opIndex ? ({ ...op, ...patch } as ShapeOperator) : op)),
    }));
  };
  const addOperator = (index: number, kind: ShapeOperator['kind']): void => {
    editItem(index, (item) =>
      item.operators.length >= SHAPE_MAX_OPERATORS ? item : { ...item, operators: [...item.operators, defaultOperator(kind)] },
    );
  };
  const removeOperator = (index: number, opIndex: number): void => {
    editItem(index, (item) => ({ ...item, operators: item.operators.filter((_, i) => i !== opIndex) }));
  };
  const addKey = (index: number): void => {
    const playhead = store.getState().playhead;
    editItem(index, (item) => {
      if (item.kind === 'rect' || item.kind === 'ellipse' || item.keys.length >= SHAPE_MAX_KEYS) return item;
      const at = Math.round(Math.max(0, Math.min(clip.duration, playhead - clip.start)) * 100) / 100;
      const nodes = shapeItemNodesAt(item, at).map((node) => ({ ...node }));
      const added: ShapeKey = { at, nodes, ease: 'linear' };
      const keys: ShapeKey[] = [...item.keys.filter((key) => Math.abs(key.at - at) > 1e-6), added].sort(
        (a, b) => a.at - b.at,
      );
      return { ...item, keys };
    });
  };
  const editKeyAt = (index: number, keyIndex: number, at: number): void => {
    editItem(index, (item) => {
      const clamped = Math.round(Math.max(0, Math.min(clip.duration, at)) * 100) / 100;
      if (item.keys.some((key, i) => i !== keyIndex && Math.abs(key.at - clamped) < 1e-6)) return item;
      const keys = item.keys
        .map((key, i) => (i === keyIndex ? { ...key, at: clamped } : key))
        .sort((a, b) => a.at - b.at);
      return { ...item, keys };
    });
  };
  const removeKey = (index: number, keyIndex: number): void => {
    setKeyEdit((current) => ({ ...current, [index]: -1 }));
    editItem(index, (item) => ({ ...item, keys: item.keys.filter((_, i) => i !== keyIndex) }));
  };

  const operatorFields = (index: number, opIndex: number, op: ShapeOperator) => {
    const patch = (values: Record<string, unknown>): void => editOperator(index, opIndex, values);
    if (op.kind === 'trim') {
      return (
        <div className="field-row">
          <Field label={t('inspector.shapeTrimStart')} type="number" min={0} max={100} step={1} value={op.start} disabled={locked} onCommit={(start) => patch({ start })} />
          <Field label={t('inspector.shapeTrimEnd')} type="number" min={0} max={100} step={1} value={op.end} disabled={locked} onCommit={(end) => patch({ end })} />
          <Field label={t('inspector.shapeTrimOffset')} type="number" min={-100} max={100} step={1} value={op.offset} disabled={locked} onCommit={(offset) => patch({ offset })} />
        </div>
      );
    }
    if (op.kind === 'repeater') {
      return (
        <>
          <div className="field-row">
            <Field label={t('inspector.shapeCopies')} type="number" min={1} max={32} step={1} value={op.copies} disabled={locked} onCommit={(copies) => patch({ copies: Math.round(copies as number) })} />
            <Field label={t('inspector.shapeOffsetX')} type="number" min={-2} max={2} step={0.01} value={op.offsetX} disabled={locked} onCommit={(offsetX) => patch({ offsetX })} />
            <Field label={t('inspector.shapeOffsetY')} type="number" min={-2} max={2} step={0.01} value={op.offsetY} disabled={locked} onCommit={(offsetY) => patch({ offsetY })} />
          </div>
          <div className="field-row">
            <Field label={t('inspector.shapeRepeatRotation')} type="number" min={-360} max={360} step={1} value={op.rotation} disabled={locked} onCommit={(rotation) => patch({ rotation })} />
            <Field label={t('inspector.shapeRepeatScale')} type="number" min={0.1} max={4} step={0.01} value={op.scale} disabled={locked} onCommit={(scale) => patch({ scale })} />
            <Field label={t('inspector.shapeOpacity')} type="number" min={0} max={1} step={0.01} value={op.opacity} disabled={locked} onCommit={(opacity) => patch({ opacity })} />
          </div>
        </>
      );
    }
    if (op.kind === 'round') {
      return (
        <Field label={t('inspector.shapeRoundRadius')} type="number" min={0} max={0.5} step={0.01} value={op.radius} disabled={locked} onCommit={(radius) => patch({ radius })} />
      );
    }
    if (op.kind === 'offset') {
      return (
        <Field label={t('inspector.shapeOffsetDistance')} type="number" min={-0.5} max={0.5} step={0.01} value={op.distance} disabled={locked} onCommit={(distance) => patch({ distance })} />
      );
    }
    if (op.kind === 'wiggle') {
      return (
        <div className="field-row">
          <Field label={t('inspector.shapeWiggleFrequency')} type="number" min={0.01} max={20} step={0.1} value={op.frequency} disabled={locked} onCommit={(frequency) => patch({ frequency })} />
          <Field label={t('inspector.shapeWiggleAmplitude')} type="number" min={0} max={0.5} step={0.01} value={op.amplitude} disabled={locked} onCommit={(amplitude) => patch({ amplitude })} />
          <Field label={t('inspector.shapeWiggleSeed')} type="number" min={0} max={9999} step={1} value={op.seed} disabled={locked} onCommit={(seed) => patch({ seed: Math.round(seed as number) })} />
        </div>
      );
    }
    return (
      <label className="field">
        <span className="field__label">{t('inspector.shapeMergeMode')}</span>
        <select
          className="field__input"
          aria-label={t('inspector.shapeMergeMode')}
          value={op.mode}
          disabled={locked}
          onChange={(event) => patch({ mode: event.target.value })}
        >
          {MERGE_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`inspector.shapeMerge_${mode}`)}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <section className="inspector__section" aria-label={t('inspector.shape')} data-testid="shape-section">
      <h3>{t('inspector.shape')}</h3>
      {locked ? <p className="inspector__locked">{t('inspector.trackLocked')}</p> : null}
      {shape.shapes.map((item, index) => {
        const activeKey = keyEdit[index] ?? -1;
        const editingKey = activeKey >= 0 && activeKey < item.keys.length ? activeKey : -1;
        const shownPoints: ShapePoint[] =
          editingKey >= 0
            ? item.keys[editingKey]!.nodes
            : item.kind === 'polygon'
              ? (item.points ?? [])
              : (item.nodes ?? []);
        return (
        <div key={item.id ?? index} className="shape-item" data-testid={`shape-item-${index}`}>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('inspector.shapeKind')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.shapeKind')}
                value={item.kind}
                disabled={locked}
                onChange={(event) => changeKind(index, event.target.value as ShapeKind)}
              >
                {SHAPE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`inspector.shapeKind_${kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button--small"
              disabled={locked || shape.shapes.length <= 1}
              onClick={() => removeItem(index)}
            >
              {t('inspector.shapeRemove')}
            </button>
          </div>
          {item.kind === 'rect' || item.kind === 'ellipse' ? (
            <>
              <div className="field-row">
                <Field label={t('inspector.shapeCenterX')} type="number" min={-1} max={2} step={0.01} value={item.center!.x} disabled={locked} onCommit={(x) => editItem(index, (current) => ({ ...current, center: { ...current.center!, x: x as number } }))} />
                <Field label={t('inspector.shapeCenterY')} type="number" min={-1} max={2} step={0.01} value={item.center!.y} disabled={locked} onCommit={(y) => editItem(index, (current) => ({ ...current, center: { ...current.center!, y: y as number } }))} />
              </div>
              <div className="field-row">
                <Field label={t('inspector.shapeWidth')} type="number" min={0.001} max={4} step={0.01} value={item.size!.w} disabled={locked} onCommit={(w) => editItem(index, (current) => ({ ...current, size: { ...current.size!, w: w as number } }))} />
                <Field label={t('inspector.shapeHeight')} type="number" min={0.001} max={4} step={0.01} value={item.size!.h} disabled={locked} onCommit={(h) => editItem(index, (current) => ({ ...current, size: { ...current.size!, h: h as number } }))} />
              </div>
              {item.kind === 'rect' ? (
                <Field label={t('inspector.shapeRoundness')} type="number" min={0} max={0.5} step={0.01} value={item.roundness} disabled={locked} onCommit={(roundness) => editItem(index, (current) => ({ ...current, roundness: roundness as number }))} />
              ) : null}
            </>
          ) : (
            <>
              <p className="inspector__meta">
                {editingKey >= 0
                  ? t('inspector.shapeEditingKey', { n: editingKey + 1 })
                  : item.kind === 'polygon'
                    ? t('inspector.shapePoints', { n: (item.points ?? []).length })
                    : t('inspector.shapeNodes', { n: (item.nodes ?? []).length })}
              </p>
              {shownPoints.map((point, pointIndex) => (
                <div key={pointIndex} className="field-row">
                  <Field label={`${t('inspector.shapePointX')} ${pointIndex + 1}`} type="number" min={-1} max={2} step={0.01} value={point.x} disabled={locked} onCommit={(x) => setPoint(index, pointIndex, { x: x as number })} />
                  <Field label={`${t('inspector.shapePointY')} ${pointIndex + 1}`} type="number" min={-1} max={2} step={0.01} value={point.y} disabled={locked} onCommit={(y) => setPoint(index, pointIndex, { y: y as number })} />
                </div>
              ))}
              <label className="field field--check">
                <input
                  type="checkbox"
                  aria-label={t('inspector.shapeClosed')}
                  checked={item.closed}
                  disabled={locked}
                  onChange={(event) => editItem(index, (current) => ({ ...current, closed: event.target.checked }))}
                />
                <span className="field__label">{t('inspector.shapeClosed')}</span>
              </label>
            </>
          )}
          <div className="shape-group">
            <h4>{t('inspector.shapeFill')}</h4>
            <label className="field field--check">
              <input
                type="checkbox"
                aria-label={t('inspector.shapeFillEnabled')}
                checked={item.fill.enabled}
                disabled={locked}
                onChange={(event) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, enabled: event.target.checked } }))}
              />
              <span className="field__label">{t('inspector.shapeFillEnabled')}</span>
            </label>
            <div className="field-row">
              <Field label={t('inspector.shapeColor')} type="color" value={item.fill.color} disabled={locked} onCommit={(color) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, color: String(color) } }))} />
              <Field label={t('inspector.shapeOpacity')} type="number" min={0} max={1} step={0.01} value={item.fill.opacity} disabled={locked} onCommit={(opacity) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, opacity: opacity as number } }))} />
            </div>
            <label className="field field--check">
              <input
                type="checkbox"
                aria-label={t('inspector.shapeGradient')}
                checked={item.fill.gradient !== null}
                disabled={locked}
                onChange={(event) =>
                  editItem(index, (current) => ({
                    ...current,
                    fill: {
                      ...current.fill,
                      gradient: event.target.checked
                        ? { type: 'linear', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, color2: '#000000' }
                        : null,
                    },
                  }))
                }
              />
              <span className="field__label">{t('inspector.shapeGradient')}</span>
            </label>
            {item.fill.gradient !== null ? (
              <>
                <div className="field-row">
                  <label className="field">
                    <span className="field__label">{t('inspector.shapeGradientType')}</span>
                    <select
                      className="field__input"
                      aria-label={t('inspector.shapeGradientType')}
                      value={item.fill.gradient.type}
                      disabled={locked}
                      onChange={(event) =>
                        editItem(index, (current) => ({
                          ...current,
                          fill: {
                            ...current.fill,
                            gradient: { ...current.fill.gradient!, type: event.target.value as 'linear' | 'radial' },
                          },
                        }))
                      }
                    >
                      <option value="linear">{t('inspector.shapeGradientLinear')}</option>
                      <option value="radial">{t('inspector.shapeGradientRadial')}</option>
                    </select>
                  </label>
                  <Field label={t('inspector.shapeGradientColor')} type="color" value={item.fill.gradient.color2} disabled={locked} onCommit={(color2) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, gradient: { ...current.fill.gradient!, color2: String(color2) } } }))} />
                </div>
                <div className="field-row">
                  <Field label={t('inspector.shapeGradientFromX')} type="number" min={-1} max={2} step={0.01} value={item.fill.gradient.from.x} disabled={locked} onCommit={(x) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, gradient: { ...current.fill.gradient!, from: { ...current.fill.gradient!.from, x: x as number } } } }))} />
                  <Field label={t('inspector.shapeGradientFromY')} type="number" min={-1} max={2} step={0.01} value={item.fill.gradient.from.y} disabled={locked} onCommit={(y) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, gradient: { ...current.fill.gradient!, from: { ...current.fill.gradient!.from, y: y as number } } } }))} />
                </div>
                <div className="field-row">
                  <Field label={t('inspector.shapeGradientToX')} type="number" min={-1} max={2} step={0.01} value={item.fill.gradient.to.x} disabled={locked} onCommit={(x) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, gradient: { ...current.fill.gradient!, to: { ...current.fill.gradient!.to, x: x as number } } } }))} />
                  <Field label={t('inspector.shapeGradientToY')} type="number" min={-1} max={2} step={0.01} value={item.fill.gradient.to.y} disabled={locked} onCommit={(y) => editItem(index, (current) => ({ ...current, fill: { ...current.fill, gradient: { ...current.fill.gradient!, to: { ...current.fill.gradient!.to, y: y as number } } } }))} />
                </div>
              </>
            ) : null}
          </div>
          <div className="shape-group">
            <h4>{t('inspector.shapeStroke')}</h4>
            <label className="field field--check">
              <input
                type="checkbox"
                aria-label={t('inspector.shapeStrokeEnabled')}
                checked={item.stroke.enabled}
                disabled={locked}
                onChange={(event) => editItem(index, (current) => ({ ...current, stroke: { ...current.stroke, enabled: event.target.checked } }))}
              />
              <span className="field__label">{t('inspector.shapeStrokeEnabled')}</span>
            </label>
            <div className="field-row">
              <Field label={t('inspector.shapeColor')} type="color" value={item.stroke.color} disabled={locked} onCommit={(color) => editItem(index, (current) => ({ ...current, stroke: { ...current.stroke, color: String(color) } }))} />
              <Field label={t('inspector.shapeStrokeWidth')} type="number" min={0.0005} max={0.5} step={0.001} value={item.stroke.width} disabled={locked} onCommit={(width) => editItem(index, (current) => ({ ...current, stroke: { ...current.stroke, width: width as number } }))} />
            </div>
            <div className="field-row">
              <Field label={t('inspector.shapeOpacity')} type="number" min={0} max={1} step={0.01} value={item.stroke.opacity} disabled={locked} onCommit={(opacity) => editItem(index, (current) => ({ ...current, stroke: { ...current.stroke, opacity: opacity as number } }))} />
              <label className="field">
                <span className="field__label">{t('inspector.shapeStrokeCap')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.shapeStrokeCap')}
                  value={item.stroke.cap}
                  disabled={locked}
                  onChange={(event) => editItem(index, (current) => ({ ...current, stroke: { ...current.stroke, cap: event.target.value as 'butt' | 'round' | 'square' } }))}
                >
                  <option value="butt">{t('inspector.shapeCap_butt')}</option>
                  <option value="round">{t('inspector.shapeCap_round')}</option>
                  <option value="square">{t('inspector.shapeCap_square')}</option>
                </select>
              </label>
            </div>
          </div>
          <div className="shape-group">
            <h4>{t('inspector.shapeOperators')}</h4>
            {item.operators.map((op, opIndex) => (
              <div key={opIndex} className="shape-operator" data-testid={`shape-operator-${index}-${opIndex}`}>
                <div className="field-row">
                  <strong>{t(`inspector.shapeOp_${op.kind}`)}</strong>
                  <button type="button" className="button button--small" disabled={locked} onClick={() => removeOperator(index, opIndex)}>
                    {t('inspector.shapeRemove')}
                  </button>
                </div>
                {operatorFields(index, opIndex, op)}
              </div>
            ))}
            <label className="field">
              <span className="field__label">{t('inspector.shapeAddOperator')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.shapeAddOperator')}
                value=""
                disabled={locked || item.operators.length >= SHAPE_MAX_OPERATORS}
                onChange={(event) => {
                  if (event.target.value !== '') addOperator(index, event.target.value as ShapeOperator['kind']);
                }}
              >
                <option value="">—</option>
                {OPERATOR_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`inspector.shapeOp_${kind}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {item.kind === 'rect' || item.kind === 'ellipse' ? null : (
            <div className="shape-group">
              <h4>{t('inspector.shapeKeys')}</h4>
              {item.keys.length > 0 ? (
                <label className="field">
                  <span className="field__label">{t('inspector.shapeEditKey')}</span>
                  <select
                    className="field__input"
                    aria-label={t('inspector.shapeEditKey')}
                    value={String(editingKey)}
                    disabled={locked}
                    onChange={(event) =>
                      setKeyEdit((current) => ({ ...current, [index]: Number(event.target.value) }))
                    }
                  >
                    <option value="-1">{t('inspector.shapeBaseShape')}</option>
                    {item.keys.map((key, keyIndex) => (
                      <option key={keyIndex} value={String(keyIndex)}>
                        {t('inspector.shapeKeyOption', { n: keyIndex + 1, at: key.at })}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {item.keys.map((key, keyIndex) => (
                <div key={keyIndex} className="field-row" data-testid={`shape-key-${index}-${keyIndex}`}>
                  <Field label={t('inspector.shapeKeyAt')} type="number" min={0} max={clip.duration} step={0.01} value={key.at} disabled={locked} onCommit={(at) => editKeyAt(index, keyIndex, at as number)} />
                  <button type="button" className="button button--small" disabled={locked} onClick={() => removeKey(index, keyIndex)}>
                    {t('inspector.shapeRemove')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="button button--small"
                disabled={locked || item.keys.length >= SHAPE_MAX_KEYS}
                onClick={() => addKey(index)}
              >
                {t('inspector.shapeAddKey')}
              </button>
            </div>
          )}
        </div>
        );
      })}
      <div className="field-row">
        {SHAPE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className="button button--small"
            disabled={locked || shape.shapes.length >= SHAPE_MAX_ITEMS}
            onClick={() => addItem(kind)}
          >
            {t('inspector.shapeAdd', { kind: t(`inspector.shapeKind_${kind}`) })}
          </button>
        ))}
      </div>
    </section>
  );
}
