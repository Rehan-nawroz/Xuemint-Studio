import { MintditError } from '@mintdit/schema';
import { z } from 'zod';
import { findAsset } from './lookup.js';
import { defineOp } from './registry.js';

export const assetRemoveArgs = z.object({ assetId: z.string().min(1), force: z.boolean().optional() }).strict();

export type AssetRemoveArgs = z.infer<typeof assetRemoveArgs>;

/**
 * Removing an asset is refused while clips still point at it; `force` removes those clips in the
 * same pass, so the document never holds a dangling `assetId`.
 */
export const assetRemove = defineOp<AssetRemoveArgs>({
  name: 'asset.remove',
  description: 'Delete an asset, refusing while clips still use it unless forced; force removes those clips too.',
  schema: assetRemoveArgs,
  readOnly: false,
  destructive: true,
  apply(project, args) {
    const asset = findAsset(project, args.assetId);
    const clipIds = project.tracks.flatMap((track) =>
      track.clips.filter((clip) => clip.assetId === asset.id).map((clip) => clip.id),
    );
    if (clipIds.length > 0 && !args.force) {
      throw new MintditError(
        'ASSET_IN_USE',
        `Asset ${asset.id} is used by ${clipIds.length} clip(s); remove them or pass force.`,
        { assetId: asset.id, clipIds },
      );
    }
    return {
      ...project,
      assets: project.assets.filter((candidate) => candidate.id !== asset.id),
      tracks: project.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((clip) => clip.assetId !== asset.id),
      })),
    };
  },
});
