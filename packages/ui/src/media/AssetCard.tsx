import type { Asset } from '@mintdit/schema';

export function AssetCard({
  asset,
  dir,
  disabled,
  onAdd,
  onRemove,
}: {
  asset: Asset;
  dir: string;
  disabled: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const name = asset.path.split('/').at(-1) ?? asset.id;
  return (
    <article className="asset-card" data-testid="asset-card" aria-label={name}>
      {asset.kind === 'audio' ? (
        <div className="asset-card__icon" aria-hidden="true">♪</div>
      ) : (
        <img
          className="asset-card__thumb"
          src={`api/projects/${encodeURIComponent(dir)}/assets/${asset.id}/thumb`}
          alt=""
          loading="lazy"
        />
      )}
      <div className="asset-card__body">
        <span className="asset-card__name" title={name}>{name}</span>
        <span className="asset-card__meta">{asset.kind}{asset.duration === null ? '' : ` · ${asset.duration.toFixed(1)}s`}</span>
      </div>
      <div className="asset-card__actions">
        <button type="button" disabled={disabled} aria-label={`Add ${name} to timeline`} onClick={onAdd}>Add</button>
        <button type="button" disabled={disabled} aria-label={`Delete ${name}`} onClick={onRemove}>Delete</button>
      </div>
    </article>
  );
}
