import { expect, it } from 'vitest';
import { parseProject, type Project } from '@mintdit/schema';
import { applyBatch, type Author } from '../src/index.js';

const A: Author = { kind: 'agent', name: 'test' };

function fixture(): Project {
  return parseProject({
    schemaVersion: 2,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [
      { id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_2', kind: 'video', path: 'assets/ast_2.mp4', duration: 10, width: 320, height: 180 },
      { id: 'ast_3', kind: 'video', path: 'assets/ast_3.mp4', duration: 10, width: 320, height: 180 },
    ],
    tracks: [
      {
        id: 'trk_v1',
        kind: 'video',
        clips: [
          { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2 },
          { id: 'clp_b', assetId: 'ast_2', start: 2, duration: 2 },
        ],
      },
    ],
  });
}

it('refuses to remove an asset a clip still uses', () => {
  expect(() =>
    applyBatch(fixture(), { author: A, ops: [{ op: 'asset.remove', args: { assetId: 'ast_1' } }] }),
  ).toThrowError(
    expect.objectContaining({
      code: 'ASSET_IN_USE',
      details: expect.objectContaining({ assetId: 'ast_1', clipIds: ['clp_a'] }),
    }),
  );
});

it('removes the asset and every clip that used it when forced', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'asset.remove', args: { assetId: 'ast_1', force: true } }] });
  expect(out.project.assets.map((asset) => asset.id)).toEqual(['ast_2', 'ast_3']);
  expect(out.project.tracks.flatMap((track) => track.clips).map((clip) => clip.id)).toEqual(['clp_b']);
});

it('removes an unused asset without force', () => {
  const out = applyBatch(fixture(), { author: A, ops: [{ op: 'asset.remove', args: { assetId: 'ast_3' } }] });
  expect(out.project.assets.map((asset) => asset.id)).toEqual(['ast_1', 'ast_2']);
  expect(out.project.tracks[0]!.clips.map((clip) => clip.id)).toEqual(['clp_a', 'clp_b']);
});

it('refuses an unknown asset', () => {
  expect(() => applyBatch(fixture(), { author: A, ops: [{ op: 'asset.remove', args: { assetId: 'ast_none' } }] })).toThrowError(
    expect.objectContaining({ code: 'ASSET_NOT_FOUND' }),
  );
});
