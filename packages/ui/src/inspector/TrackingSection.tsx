import { useState } from 'react';
import { TRACK_KINDS, TRACK_PROPERTIES, type Clip, type MotionTrack, type Project, type Track, type TrackKind, type TrackProperty } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { describeError } from '../api/client.js';
import { Field } from './Field.js';

const KIND_KEYS: Record<TrackKind, 'inspector.trackKind_point' | 'inspector.trackKind_planar' | 'inspector.trackKind_face' | 'inspector.trackKind_camera'> = {
  point: 'inspector.trackKind_point',
  planar: 'inspector.trackKind_planar',
  face: 'inspector.trackKind_face',
  camera: 'inspector.trackKind_camera',
};

/**
 * Motion tracking (A36): track a picture clip's media — a point, a planar patch, a face or the
 * whole frame (camera) — into a stored motion track, then attach the clip's x/y to a track with
 * a link, bake a track into keyframes, or remove it. Tracking runs on the Studio server through
 * POST /api/projects/:dir/track; the stored track is plain project data.
 */
export function TrackingSection({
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
  const [kind, setKind] = useState<TrackKind>('point');
  const [region, setRegion] = useState({ x: '0.4', y: '0.4', width: '0.2', height: '0.2' });
  const [regionTouched, setRegionTouched] = useState(false);
  const [bake, setBake] = useState(false);
  const [busy, setBusy] = useState(false);
  const asset = clip.assetId === null ? undefined : project.assets.find((candidate) => candidate.id === clip.assetId);
  if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) return null;
  const locked = track.locked;
  const num = (value: string, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const sendRegion = regionTouched || kind === 'point' || kind === 'planar';
  const tracks = project.motionTracks;
  const linkedProperties = new Set(
    project.links
      .filter((link) => link.target.kind === 'clip' && link.target.clipId === clip.id)
      .map((link) => (link.target.kind === 'clip' ? link.target.property : '')),
  );
  const runTrack = async (): Promise<void> => {
    if (dir === '') return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { clipId: clip.id, kind };
      if (sendRegion) {
        body.region = {
          x: Math.min(1, Math.max(0, num(region.x, 0.4))),
          y: Math.min(1, Math.max(0, num(region.y, 0.4))),
          width: Math.min(1, Math.max(0.01, num(region.width, 0.2))),
          height: Math.min(1, Math.max(0.01, num(region.height, 0.2))),
        };
      }
      if (bake) body.apply = 'position';
      const result = await store.getState().client.post<{ track: MotionTrack | null }>(`api/projects/${encodeURIComponent(dir)}/track`, body);
      await store.getState().reload();
      const count = result.track?.samples.length ?? 0;
      store.getState().notify('info', t('inspector.trackDone', { count }));
    } catch (error) {
      store.getState().notify('error', describeError(error));
    } finally {
      setBusy(false);
    }
  };
  const attach = (trackId: string, property: TrackProperty): void => {
    void store.getState().apply([
      {
        op: 'link.add',
        args: {
          target: { kind: 'clip', clipId: clip.id, property },
          source: { kind: 'track', trackId, property },
        },
      },
    ]);
  };
  const bakeTrack = (trackId: string): void => {
    void store.getState().apply([{ op: 'motionTrack.apply', args: { trackId, clipId: clip.id, property: 'position' } }]);
  };
  const remove = (trackId: string): void => {
    void store.getState().apply([{ op: 'motionTrack.remove', args: { trackId } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.tracking')} data-testid="inspector-tracking">
      <div className="finishing__head">
        <h3>{t('inspector.tracking')}</h3>
      </div>
      <p className="inspector__hint">{t('inspector.trackingHint')}</p>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.trackKind')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.trackKind')}
            value={kind}
            disabled={locked || busy}
            onChange={(event) => setKind(event.target.value as TrackKind)}
          >
            {TRACK_KINDS.map((candidate) => (
              <option key={candidate} value={candidate}>
                {t(KIND_KEYS[candidate])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <Field label={t('inspector.trackRegionX')} type="number" min={0} max={1} step={0.01} value={num(region.x, 0.4)} disabled={locked || busy} onCommit={(value) => { setRegion((current) => ({ ...current, x: String(value) })); setRegionTouched(true); }} />
        <Field label={t('inspector.trackRegionY')} type="number" min={0} max={1} step={0.01} value={num(region.y, 0.4)} disabled={locked || busy} onCommit={(value) => { setRegion((current) => ({ ...current, y: String(value) })); setRegionTouched(true); }} />
        <Field label={t('inspector.trackRegionW')} type="number" min={0.01} max={1} step={0.01} value={num(region.width, 0.2)} disabled={locked || busy} onCommit={(value) => { setRegion((current) => ({ ...current, width: String(value) })); setRegionTouched(true); }} />
        <Field label={t('inspector.trackRegionH')} type="number" min={0.01} max={1} step={0.01} value={num(region.height, 0.2)} disabled={locked || busy} onCommit={(value) => { setRegion((current) => ({ ...current, height: String(value) })); setRegionTouched(true); }} />
      </div>
      <div className="field-row">
        <label className="field link-form__check">
          <input type="checkbox" aria-label={t('inspector.trackBake')} checked={bake} disabled={locked || busy} onChange={(event) => setBake(event.target.checked)} />
          <span>{t('inspector.trackBake')}</span>
        </label>
        <button type="button" className="button" data-testid="track-clip" disabled={locked || busy || dir === ''} onClick={() => void runTrack()}>
          {busy ? t('inspector.trackBusy') : t('inspector.trackClip')}
        </button>
      </div>
      <h4>{t('inspector.trackStored')}</h4>
      {tracks.length === 0 ? (
        <p className="inspector__hint">{t('inspector.trackNone')}</p>
      ) : (
        <ul className="link-list">
          {tracks.map((entry) => (
            <li key={entry.id} className="link-row" data-testid={`track-row-${entry.id}`} data-track-id={entry.id}>
              <span className="link-row__text">
                {entry.name} · {t(KIND_KEYS[entry.kind])} · {entry.samples.length}
              </span>
              <button type="button" className="button button--ghost" aria-label={`${t('inspector.trackAttachX')} ${entry.name}`} disabled={locked || linkedProperties.has('x')} onClick={() => attach(entry.id, 'x')}>
                {t('inspector.trackAttachX')}
              </button>
              <button type="button" className="button button--ghost" aria-label={`${t('inspector.trackAttachY')} ${entry.name}`} disabled={locked || linkedProperties.has('y')} onClick={() => attach(entry.id, 'y')}>
                {t('inspector.trackAttachY')}
              </button>
              <button type="button" className="button button--ghost" aria-label={`${t('inspector.trackBakePosition')} ${entry.name}`} disabled={locked} onClick={() => bakeTrack(entry.id)}>
                {t('inspector.trackBakePosition')}
              </button>
              <button type="button" className="button button--ghost link-row__remove" aria-label={`${t('inspector.trackRemove')} ${entry.name}`} disabled={locked} onClick={() => remove(entry.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
