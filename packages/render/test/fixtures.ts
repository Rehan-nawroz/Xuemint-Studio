import { parseProject, type Asset, type Project, type Track } from '@mintdit/schema';

export const videoAsset: Asset = { id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 4, width: 320, height: 180 };

export function makeProject(options: { tracks: Track[]; assets?: Asset[]; fps?: number; width?: number; height?: number }): Project {
  return parseProject({
    schemaVersion: 1,
    id: 'prj_abc12345',
    name: 'Demo',
    width: options.width ?? 320,
    height: options.height ?? 180,
    fps: options.fps ?? 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    tracks: options.tracks,
    assets: options.assets ?? [],
  });
}

export function caption(value: string, start = 1, duration = 2.5): Track {
  return {
    id: 'trk_c1',
    kind: 'caption',
    clips: [{ id: 'clp_cap', assetId: null, start, duration, in: 0, speed: 1, volume: 1, text: { value, align: 'center', fontSize: 48, color: '#FFFFFF' } }],
  };
}

/** Two clips of one video asset back to back: one input, two overlay windows. */
export const twoClipProject: Project = makeProject({
  assets: [videoAsset],
  tracks: [
    {
      id: 'trk_v1',
      kind: 'video',
      clips: [
        { id: 'clp_1', assetId: 'ast_a', start: 0, duration: 2, in: 0, speed: 1, volume: 1, text: null },
        { id: 'clp_2', assetId: 'ast_a', start: 2, duration: 2, in: 2, speed: 1, volume: 1, text: null },
      ],
    },
  ],
});

export const twoAudioProject: Project = makeProject({
  assets: [
    { id: 'ast_m1', kind: 'audio', path: 'assets/ast_m1.m4a', duration: 10, width: null, height: null },
    { id: 'ast_m2', kind: 'audio', path: 'assets/ast_m2.m4a', duration: 10, width: null, height: null },
  ],
  tracks: [
    {
      id: 'trk_a1',
      kind: 'audio',
      clips: [
        { id: 'clp_m1', assetId: 'ast_m1', start: 0, duration: 3, in: 0, speed: 1, volume: 0.8, text: null },
        { id: 'clp_m2', assetId: 'ast_m2', start: 4, duration: 4, in: 0, speed: 1, volume: 1, text: null },
      ],
    },
  ],
});

export const captionedProject: Project = makeProject({ tracks: [caption('Hello')] });

export const fourAndAHalfSeconds: Project = makeProject({
  assets: [videoAsset],
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_1', assetId: 'ast_a', start: 0, duration: 4.5, in: 0, speed: 1, volume: 1, text: null }] }],
});
