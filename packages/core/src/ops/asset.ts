import { XuemintError } from '@xuemint/schema';
import { z } from 'zod';
import { assertLinksValid, clearLinkReferences, findAsset } from './lookup.js';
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
    const tracks = [...project.tracks, ...project.compositions.flatMap((comp) => comp.tracks)];
    const clipIds = tracks.flatMap((track) =>
      track.clips.filter((clip) => clip.assetId === asset.id).map((clip) => clip.id),
    );
    if (clipIds.length > 0 && !args.force) {
      throw new XuemintError(
        'ASSET_IN_USE',
        `Asset ${asset.id} is used by ${clipIds.length} clip(s); remove them or pass force.`,
        { assetId: asset.id, clipIds },
      );
    }
    const strip = (list: typeof project.tracks) =>
      list.map((track) => ({
        ...track,
        clips: track.clips.filter((clip) => clip.assetId !== asset.id),
      }));
    const next = {
      ...project,
      assets: project.assets.filter((candidate) => candidate.id !== asset.id),
      tracks: strip(project.tracks),
      compositions: project.compositions.map((comp) => ({ ...comp, tracks: strip(comp.tracks) })),
      audio: project.audio.filter((entry) => entry.assetId !== asset.id),
    };
    const cleaned = clearLinkReferences(next, new Set(clipIds));
    assertLinksValid(cleaned);
    return cleaned;
  },
});
