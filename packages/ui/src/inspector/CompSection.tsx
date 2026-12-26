import { compDuration, findComp, type Clip, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';

export function CompSection({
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
  if (clip.compId == null) return null;
  const comp = findComp(project, clip.compId);
  const locked = track.locked;
  const duration = comp === undefined ? 0 : compDuration(comp);
  const change = (compId: string): void => {
    if (compId === clip.compId) return;
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, compId } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.comp')} data-testid="inspector-comp">
      <h3>{t('inspector.comp')}</h3>
      {comp === undefined ? (
        <p className="inspector__meta">{t('inspector.compMissing', { id: clip.compId })}</p>
      ) : (
        <>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('inspector.compSource')}</span>
              <select
                className="field__input"
                aria-label={t('inspector.compSource')}
                value={clip.compId}
                disabled={locked}
                onChange={(event) => change(event.target.value)}
              >
                {(project.compositions ?? []).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="inspector__meta">
            {t('inspector.compSpan', {
              inSec: clip.in.toFixed(2),
              outSec: (clip.in + clip.duration * clip.speed).toFixed(2),
              length: duration.toFixed(2),
            })}
          </p>
          <div className="field-row">
            <button
              type="button"
              className="button"
              disabled={locked}
              onClick={() => store.getState().setEditingComp(comp.id)}
            >
              {t('inspector.compEdit')}
            </button>
          </div>
          <p className="inspector__meta">{t('inspector.compHint')}</p>
        </>
      )}
    </section>
  );
}
