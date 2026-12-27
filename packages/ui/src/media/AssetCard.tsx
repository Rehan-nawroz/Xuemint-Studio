import type { Asset } from '@xuemint/schema';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { ASSET_DRAG_TEXT, assetDragType } from './asset-drag.js';

export function AssetCard({
  asset,
  dir,
  disabled,
  selected,
  onSelect,
  onAdd,
  onCanvas,
  onRemove,
}: {
  asset: Asset;
  dir: string;
  disabled: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onAdd: () => void;
  /** Optional hand-off to the canvas; hidden when the workspace has no board. */
  onCanvas?: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const name = asset.path.split('/').at(-1) ?? asset.id;
  return (
    <article
      className="asset-card"
      data-testid="asset-card"
      aria-label={name}
      data-selected={selected === true ? 'true' : undefined}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(assetDragType(asset.kind), asset.id);
        event.dataTransfer.setData(ASSET_DRAG_TEXT, `xuemint:${asset.id}`);
        event.dataTransfer.effectAllowed = 'copy';
      }}
    >
      {asset.kind === 'audio' ? (
        <div className="asset-card__icon" aria-hidden="true"><Icon name="volume" size={18} /></div>
      ) : asset.kind === 'model' ? (
        <div className="asset-card__icon" aria-hidden="true"><Icon name="cube" size={18} /></div>
      ) : (
        <img
          className="asset-card__thumb"
          src={`api/projects/${encodeURIComponent(dir)}/assets/${asset.id}/thumb`}
          alt=""
          loading="lazy"
          draggable={false}
        />
      )}
      <label className="asset-card__select" title={`Select ${name}`}>
        <input
          type="checkbox"
          checked={selected === true}
          disabled={disabled || onSelect === undefined}
          aria-label={`Select ${name}`}
          onChange={onSelect}
        />
      </label>
      <div className="asset-card__body">
        <span className="asset-card__name" title={name}>{name}</span>
        <span className="asset-card__meta">{asset.kind}{asset.duration === null ? '' : ` · ${asset.duration.toFixed(1)}s`}</span>
      </div>
      <div className="asset-card__actions">
        <button type="button" className="asset-card__add" disabled={disabled} aria-label={t('media.addToTimeline', { name })} title={t('media.addToTimeline', { name })} onClick={onAdd}>
          <Icon name="plus" size={12} />
          {t('common.add')}
        </button>
        {onCanvas === undefined ? null : (
          <button type="button" className="icon-button" disabled={disabled} aria-label={`Send ${name} to canvas`} title={`Send ${name} to canvas`} onClick={onCanvas}>
            <Icon name="canvas" size={12} />
          </button>
        )}
        <button type="button" className="icon-button icon-button--danger" disabled={disabled} aria-label={`Delete ${name}`} title={`Delete ${name}`} onClick={onRemove}>
          <Icon name="trash" size={12} />
        </button>
      </div>
    </article>
  );
}