import type { Asset } from '@xuemint/schema';

const BASE = 'application/x-xuemint-asset';
export const ASSET_DRAG_VIDEO = `${BASE}+video`;
export const ASSET_DRAG_AUDIO = `${BASE}+audio`;
export const ASSET_DRAG_TEXT = 'text/plain';

export function assetDragType(kind: Asset['kind']): string {
  return kind === 'audio' ? ASSET_DRAG_AUDIO : ASSET_DRAG_VIDEO;
}

export function draggedAssetKind(types: readonly string[]): 'video' | 'audio' | null {
  if (types.includes(ASSET_DRAG_AUDIO)) return 'audio';
  if (types.includes(ASSET_DRAG_VIDEO)) return 'video';
  return null;
}

/** Browsers hide custom data during dragover, so the kind rides in the MIME type itself. */
export function draggedAssetId(data: Pick<DataTransfer, 'getData'>): string | null {
  const custom = data.getData(ASSET_DRAG_VIDEO) || data.getData(ASSET_DRAG_AUDIO);
  if (custom !== '') return custom;
  const text = data.getData(ASSET_DRAG_TEXT);
  return text.startsWith('xuemint:') ? text.slice('xuemint:'.length) : null;
}
