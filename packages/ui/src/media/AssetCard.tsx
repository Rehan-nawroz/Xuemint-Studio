import type { Asset } from '@mintdit/schema';
import { Icon } from '../components/Icon.js';
import { ASSET_DRAG_TEXT, assetDragType } from './asset-drag.js';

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
    <article
      className="asset-card"
      data-testid="asset-card"
      aria-label={name}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(assetDragType(asset.kind), asset.id);
        event.dataTransfer.setData(ASSET_DRAG_TEXT, `mintdit:${asset.id}`);
        event.dataTransfer.effectAllowed = 'copy';
      }}
    >
      {asset.kind === 'audio' ? (
        <div className="asset-card__icon" aria-hidden="true"><Icon name="volume" size={18} /></div>
      ) : (
        <img
          className="asset-card__thumb"
          src={`api/projects/${encodeURIComponent(dir)}/assets/${asset.id}/thumb`}
          alt=""
          loading="lazy"
          draggable={false}
        />
      )}
      <div className="asset-card__body">
        <span className="asset-card__name" title={name}>{name}</span>
        <span className="asset-card__meta">{asset.kind}{asset.duration === null ? '' : ` · ${asset.duration.toFixed(1)}s`}</span>
      </div>
      <div className="asset-card__actions">
        <button type="button" className="asset-card__add" disabled={disabled} aria-label={`Add ${name} to timeline`} title={`Add ${name} to timeline`} onClick={onAdd}>
          <Icon name="plus" size={12} />
          Add
        </button>
        <button type="button" className="icon-button icon-button--danger" disabled={disabled} aria-label={`Delete ${name}`} title={`Delete ${name}`} onClick={onRemove}>
          <Icon name="trash" size={12} />
        </button>
      </div>
    </article>
  );
}
