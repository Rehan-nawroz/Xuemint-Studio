import { childrenOf, compOfTrack, findComp, parentChain, type Clip, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';

/**
 * Parenting controls: pick another picture, composition or null object clip on the same timeline
 * as the parent whose position, scale and rotation this clip inherits, see the chain and the
 * clips this one drives, and turn an empty clip into a null object controller (or back).
 */
export function ParentSection({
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
  const container = project.compositions === undefined ? null : compOfTrack(project, track.id);
  const tracks = container === null ? project.tracks : container.tracks;
  const locked = track.locked;
  const children = childrenOf(tracks, clip.id);
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const labelFor = (candidate: Clip, candidateTrack: Track): string => {
    if (candidate.nullObject) return `${t('timeline.nullLabel')} · ${candidate.id}`;
    if (candidate.compId != null) {
      return `${findComp(project, candidate.compId)?.name ?? candidate.compId} · ${candidateTrack.name !== '' ? candidateTrack.name : candidateTrack.kind}`;
    }
    const asset = project.assets.find((candidateAsset) => candidateAsset.id === candidate.assetId);
    const name = asset === undefined ? candidate.id : (asset.path.split('/').pop() ?? asset.path);
    return `${name} · ${candidateTrack.name !== '' ? candidateTrack.name : candidateTrack.kind}`;
  };
  const trackOf = (clipId: string): Track | undefined =>
    tracks.find((candidateTrack) => candidateTrack.clips.some((candidate) => candidate.id === clipId));

  /* An empty clip is not a layer yet: offer to turn it into a null object controller. */
  if (clip.assetId === null && clip.compId == null && !clip.nullObject) {
    return (
      <section className="inspector__section" aria-label={t('inspector.parent')} data-testid="inspector-parent">
        <h3>{t('inspector.parent')}</h3>
        <button
          type="button"
          className="button button--ghost"
          data-testid="make-null-object"
          disabled={locked}
          onClick={() => update({ nullObject: true })}
        >
          {t('inspector.nullMake')}
        </button>
        <p className="inspector__meta">{t('inspector.nullHint')}</p>
      </section>
    );
  }

  const candidates = tracks.flatMap((candidateTrack) =>
    candidateTrack.kind !== 'video'
      ? []
      : candidateTrack.clips
          .filter(
            (candidate) =>
              candidate.id !== clip.id &&
              (candidate.nullObject || candidate.assetId !== null || candidate.compId != null) &&
              !parentChain(tracks, candidate).some((ancestor) => ancestor.id === clip.id),
          )
          .map((candidate) => ({ clip: candidate, track: candidateTrack })),
  );
  const chain = parentChain(tracks, clip);
  const chainLabel = chain
    .map((ancestor) => {
      const ancestorTrack = trackOf(ancestor.id);
      return ancestorTrack === undefined ? ancestor.id : labelFor(ancestor, ancestorTrack);
    })
    .join(' → ');
  const childrenLabel = children
    .map((child) => {
      const childTrack = trackOf(child.id);
      return childTrack === undefined ? child.id : labelFor(child, childTrack);
    })
    .join(', ');
  const parentMissing = clip.parentId != null && !chain.some((ancestor) => ancestor.id === clip.parentId);

  return (
    <section className="inspector__section" aria-label={t('inspector.parent')} data-testid="inspector-parent">
      <h3>{t('inspector.parent')}</h3>
      {clip.nullObject ? (
        <>
          <p className="inspector__meta">{t('inspector.nullHint')}</p>
          {children.length === 0 ? (
            <button
              type="button"
              className="button button--ghost"
              data-testid="unmake-null-object"
              disabled={locked}
              onClick={() => update({ nullObject: false })}
            >
              {t('inspector.nullUnmake')}
            </button>
          ) : null}
        </>
      ) : null}
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.parentLayer')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.parentLayer')}
            value={clip.parentId ?? ''}
            disabled={locked}
            onChange={(event) => {
              const value = event.target.value;
              update({ parentId: value === '' ? null : value });
            }}
          >
            <option value="">{t('common.none')}</option>
            {candidates.map(({ clip: candidate, track: candidateTrack }) => (
              <option key={candidate.id} value={candidate.id}>
                {labelFor(candidate, candidateTrack)}
              </option>
            ))}
            {parentMissing && clip.parentId != null ? (
              <option value={clip.parentId}>{t('inspector.parentMissing', { id: clip.parentId })}</option>
            ) : null}
          </select>
        </label>
      </div>
      {chain.length > 0 ? (
        <p className="inspector__meta" data-testid="parent-chain">
          {t('inspector.parentChain', { chain: chainLabel })}
        </p>
      ) : null}
      {children.length > 0 ? (
        <p className="inspector__meta" data-testid="parent-children">
          {t('inspector.parentChildren', { count: children.length, names: childrenLabel })}
        </p>
      ) : null}
      <p className="inspector__meta">{t('inspector.parentHint')}</p>
    </section>
  );
}
