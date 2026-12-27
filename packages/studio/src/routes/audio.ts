import { resolve } from 'node:path';
import type { ProjectStore } from '@xuemint/core';
import { detectBeats } from '@xuemint/render';
import { XuemintError, type ProjectPayload } from '@xuemint/schema';
import { z } from 'zod';
import { applyOps } from './ops.js';

const ANALYZE = z.object({ assetId: z.string().min(1) }).strict();

/**
 * Analyse one sound-bearing asset of the project and store its beat grid, onsets and energy
 * envelope on the project, so audio-driven links read it in the stage and the renderer.
 */
export async function analyzeAudio(store: ProjectStore, projectDir: string, input: unknown): Promise<ProjectPayload> {
  const parsed = ANALYZE.safeParse(input);
  if (!parsed.success) {
    throw new XuemintError('INVALID_ARGS', 'audio/analyze needs {assetId}.', { issues: parsed.error.issues });
  }
  const asset = store.read().assets.find((candidate) => candidate.id === parsed.data.assetId);
  if (asset === undefined) {
    throw new XuemintError('ASSET_NOT_FOUND', `No asset ${parsed.data.assetId} in this project.`, { assetId: parsed.data.assetId });
  }
  if (asset.kind === 'image' || (asset.kind === 'video' && asset.hasAudio !== true)) {
    throw new XuemintError('INVALID_ARGS', `Asset ${asset.id} has no sound to analyse.`, { assetId: asset.id });
  }
  const report = await detectBeats({ file: resolve(projectDir, asset.path), energy: true });
  return applyOps(store, {
    ops: [
      {
        op: 'audio.analyze',
        args: {
          assetId: asset.id,
          bpm: report.bpm,
          beatInterval: report.beatInterval,
          beats: report.beats,
          onsets: report.onsets,
          energy: report.energy ?? null,
        },
      },
    ],
  });
}
