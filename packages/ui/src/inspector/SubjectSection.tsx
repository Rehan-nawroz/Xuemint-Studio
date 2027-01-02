import { useState } from 'react';
import {
  SUBJECT_EDGE_DEFAULT,
  SUBJECT_FEATHER_DEFAULT,
  SUBJECT_MODES,
  SUBJECT_POINTS_DEFAULT,
  SUBJECT_TOLERANCE_DEFAULT,
  type Clip,
  type Project,
  type Subject,
  type SubjectMode,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { describeError } from '../api/client.js';
import { Field } from './Field.js';

const MODE_KEYS: Record<SubjectMode, 'inspector.subjectModeShow' | 'inspector.subjectModeHide'> = {
  show: 'inspector.subjectModeShow',
  hide: 'inspector.subjectModeHide',
};

/**
 * Automatic subject isolation (A38, Roto Brush equivalent): segment a picture clip's subject
 * across its duration and store the outline on the clip. The Studio server runs the segmenter
 * through POST /api/projects/:dir/subject; the renderer cuts the picture with the per-frame mask
 * sequence and the Stage previews the outline as a polygon roto mask.
 */
export function SubjectSection({
  clip,
  track,
  project,
  store,
  dir = '',
}: {
  clip: Clip;
  track: Track;
  project: Project;
  store: StoreApi<EditorState>;
  dir?: string;
}) {
  const t = useT();
  const stored = clip.subject;
  const [seedX, setSeedX] = useState(stored?.seed === null || stored === null ? '' : String(stored.seed.x));
  const [seedY, setSeedY] = useState(stored?.seed === null || stored === null ? '' : String(stored.seed.y));
  const [tolerance, setTolerance] = useState(String(stored?.tolerance ?? SUBJECT_TOLERANCE_DEFAULT));
  const [feather, setFeather] = useState(String(stored?.feather ?? SUBJECT_FEATHER_DEFAULT));
  const [edgeSnap, setEdgeSnap] = useState(String(stored?.edgeSnap ?? SUBJECT_EDGE_DEFAULT));
  const [mode, setMode] = useState<SubjectMode>(stored?.mode ?? 'show');
  const [points, setPoints] = useState(String(stored?.points ?? SUBJECT_POINTS_DEFAULT));
  const [busy, setBusy] = useState(false);
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) return null;
  if (clip.text !== null || clip.shape !== null || clip.model !== null || clip.particles !== null || clip.waveform !== null) return null;
  if (clip.adjustment || clip.nullObject || clip.compId !== null) return null;
  const locked = track.locked;
  const num = (value: string, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const seed = (): { x: number; y: number } | null => {
    if (seedX.trim() === '' || seedY.trim() === '') return null;
    const x = Number(seedX);
    const y = Number(seedY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  };
  const run = async (): Promise<void> => {
    if (dir === '') return;
    setBusy(true);
    try {
      const result = await store.getState().client.post<{ subject: Subject | null }>(
        `api/projects/${encodeURIComponent(dir)}/subject`,
        {
          clipId: clip.id,
          seed: seed(),
          tolerance: Math.min(1, Math.max(0, num(tolerance, SUBJECT_TOLERANCE_DEFAULT))),
          feather: Math.min(0.5, Math.max(0, num(feather, SUBJECT_FEATHER_DEFAULT))),
          edgeSnap: Math.min(1, Math.max(0, num(edgeSnap, SUBJECT_EDGE_DEFAULT))),
          mode,
          points: Math.min(64, Math.max(3, Math.round(num(points, SUBJECT_POINTS_DEFAULT)))),
        },
      );
      await store.getState().reload();
      store.getState().notify('info', t('inspector.subjectDone', { count: result.subject?.sampleCount ?? 0 }));
    } catch (error) {
      store.getState().notify('error', describeError(error));
    } finally {
      setBusy(false);
    }
  };
  const remove = (): void => {
    void store.getState().apply([{ op: 'subject.remove', args: { clipId: clip.id } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.subject')} data-testid="inspector-subject">
      <div className="finishing__head">
        <h3>{t('inspector.subject')}</h3>
      </div>
      <p className="inspector__hint">{t('inspector.subjectHint')}</p>
      <div className="field-row">
        <Field
          label={t('inspector.subjectSeedX')}
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={seedX === '' ? '' : num(seedX, 0.5)}
          disabled={locked || busy}
          onCommit={(value) => setSeedX(String(value))}
        />
        <Field
          label={t('inspector.subjectSeedY')}
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={seedY === '' ? '' : num(seedY, 0.5)}
          disabled={locked || busy}
          onCommit={(value) => setSeedY(String(value))}
        />
      </div>
      <div className="field-row">
        <Field
          label={t('inspector.subjectTolerance')}
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={num(tolerance, SUBJECT_TOLERANCE_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setTolerance(String(value))}
        />
        <Field
          label={t('inspector.subjectFeather')}
          type="number"
          min={0}
          max={0.5}
          step={0.01}
          value={num(feather, SUBJECT_FEATHER_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setFeather(String(value))}
        />
      </div>
      <div className="field-row">
        <Field
          label={t('inspector.subjectEdgeSnap')}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={num(edgeSnap, SUBJECT_EDGE_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setEdgeSnap(String(value))}
        />
        <Field
          label={t('inspector.subjectPoints')}
          type="number"
          min={3}
          max={64}
          step={1}
          value={num(points, SUBJECT_POINTS_DEFAULT)}
          disabled={locked || busy}
          onCommit={(value) => setPoints(String(value))}
        />
      </div>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.subjectMode')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.subjectMode')}
            value={mode}
            disabled={locked || busy}
            onChange={(event) => setMode(event.target.value as SubjectMode)}
          >
            {SUBJECT_MODES.map((candidate) => (
              <option key={candidate} value={candidate}>
                {t(MODE_KEYS[candidate])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <button
          type="button"
          className="button"
          data-testid="subject-isolate"
          disabled={locked || busy || dir === ''}
          onClick={() => void run()}
        >
          {busy ? t('inspector.subjectBusy') : t('inspector.subjectIsolate')}
        </button>
        {stored === null ? null : (
          <button
            type="button"
            className="button button--ghost"
            data-testid="subject-remove"
            disabled={locked}
            onClick={remove}
          >
            {t('inspector.subjectRemove')}
          </button>
        )}
      </div>
      <p className="inspector__hint" data-testid="subject-status">
        {stored === null
          ? t('inspector.subjectNone')
          : t('inspector.subjectStatus', {
              mode: t(MODE_KEYS[stored.mode]),
              count: stored.sampleCount,
              coverage: Math.round(stored.coverage * 100),
              points: stored.points,
            })}
      </p>
    </section>
  );
}
