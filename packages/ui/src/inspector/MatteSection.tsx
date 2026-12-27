import { compOfTrack, matteTargetsOf, type Clip, type MatteMode, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';

const MODES: readonly MatteMode[] = ['alpha', 'alpha-inverted', 'luma', 'luma-inverted'];

/**
 * Track matte controls for a picture clip: pick another picture clip on the same timeline as the
 * matte layer and choose alpha or luma (straight or inverted). A clip used as a matte layer shows
 * a note instead, because matte layers are hidden from the picture and cannot have a matte of
 * their own.
 */
export function MatteSection({
  clip,
  track,
  project,
  store,
}: {
  clip: Clip;
  track: Track;
  project: Project;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  if (clip.text !== null || clip.adjustment) return null;
  const parent = project.compositions === undefined ? null : compOfTrack(project, track.id);
  const tracks = parent === null ? project.tracks : parent.tracks;
  const usedBy = matteTargetsOf(tracks, clip.id);
  if (usedBy.length > 0) {
    return (
      <section className="inspector__section" aria-label={t('inspector.matte')} data-testid="inspector-matte">
        <h3>{t('inspector.matte')}</h3>
        <p className="inspector__meta">{t('inspector.matteSourceNote', { count: usedBy.length })}</p>
      </section>
    );
  }
  if (clip.assetId === null && clip.compId == null) return null;
  const matte = clip.matte ?? null;
  const locked = track.locked;
  const eligible = tracks.flatMap((candidateTrack) =>
    candidateTrack.clips
      .filter(
        (candidate) =>
          candidate.id !== clip.id &&
          candidate.assetId !== null &&
          candidate.text === null &&
          !candidate.adjustment &&
          candidate.compId == null &&
          candidate.matte == null,
      )
      .map((candidate) => ({ clip: candidate, track: candidateTrack })),
  );
  const sourceTrack =
    matte === null ? undefined : tracks.find((candidate) => candidate.clips.some((c) => c.id === matte.clipId));
  const sourceClip =
    matte === null ? undefined : tracks.flatMap((candidate) => candidate.clips).find((c) => c.id === matte.clipId);
  const labelFor = (candidate: Clip, candidateTrack: Track): string => {
    const asset = project.assets.find((a) => a.id === candidate.assetId);
    const name = asset === undefined ? candidate.id : (asset.path.split('/').pop() ?? asset.path);
    const trackName = candidateTrack.name !== '' ? candidateTrack.name : candidateTrack.kind;
    return `${name} · ${trackName}`;
  };
  const setMatte = (next: { clipId: string; mode: MatteMode } | null): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, matte: next } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.matte')} data-testid="inspector-matte">
      <h3>{t('inspector.matte')}</h3>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.matteLayer')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.matteLayer')}
            value={matte?.clipId ?? ''}
            disabled={locked}
            onChange={(event) => {
              const value = event.target.value;
              if (value === '') setMatte(null);
              else setMatte({ clipId: value, mode: matte?.mode ?? 'alpha' });
            }}
          >
            <option value="">{t('inspector.matteNone')}</option>
            {eligible.map(({ clip: candidate, track: candidateTrack }) => (
              <option key={candidate.id} value={candidate.id}>
                {labelFor(candidate, candidateTrack)}
              </option>
            ))}
            {matte !== null && sourceClip === undefined ? (
              <option value={matte.clipId}>{t('inspector.matteMissing', { id: matte.clipId })}</option>
            ) : null}
          </select>
        </label>
      </div>
      {matte !== null ? (
        <>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('inspector.matteMode')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.matteMode')}
                value={matte.mode}
                disabled={locked}
                onChange={(event) => setMatte({ clipId: matte.clipId, mode: event.target.value as MatteMode })}
              >
                {MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(
                      mode === 'alpha'
                        ? 'inspector.matteAlpha'
                        : mode === 'alpha-inverted'
                          ? 'inspector.matteAlphaInverted'
                          : mode === 'luma'
                            ? 'inspector.matteLuma'
                            : 'inspector.matteLumaInverted',
                    )}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="field-row">
            <button type="button" className="button" disabled={locked} onClick={() => setMatte(null)}>
              {t('inspector.matteClear')}
            </button>
            {sourceTrack !== undefined && sourceClip !== undefined ? (
              <button
                type="button"
                className="button"
                onClick={() => store.getState().select(sourceTrack.id, sourceClip.id)}
              >
                {t('inspector.matteEdit')}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      <p className="inspector__meta">{t('inspector.matteHint')}</p>
    </section>
  );
}
