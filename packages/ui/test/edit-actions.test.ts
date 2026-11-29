import { describe, expect, it } from 'vitest';
import { closeGapOps, pasteClipArgs, rippleDeleteOps } from '../src/app/edit-actions.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function projectWithGaps() {
  return makeProject({
    tracks: [
      makeTrack({
        clips: [
          makeClip({ id: 'a', start: 0, duration: 2 }),
          makeClip({ id: 'b', start: 4, duration: 2 }),
          makeClip({ id: 'c', start: 7, duration: 1 }),
        ],
      }),
      makeTrack({ id: 'trk_a', kind: 'audio', clips: [makeClip({ id: 'd', start: 8, duration: 1, assetId: 'ast_a' })] }),
    ],
  });
}

describe('edit lifecycle operations', () => {
  it('ripple deletes one clip and pulls every later clip back on every track', () => {
    const ops = rippleDeleteOps(projectWithGaps(), 'a');
    expect(ops).toEqual([
      { op: 'clip.remove', args: { clipId: 'a' } },
      { op: 'clip.move', args: { clipId: 'b', start: 2 } },
      { op: 'clip.move', args: { clipId: 'c', start: 5 } },
      { op: 'clip.move', args: { clipId: 'd', start: 6 } },
    ]);
  });

  it('closes the gap before the selected clip on every track', () => {
    const ops = closeGapOps(projectWithGaps(), 'b');
    expect(ops).toEqual([
      { op: 'clip.move', args: { clipId: 'b', start: 2 } },
      { op: 'clip.move', args: { clipId: 'c', start: 5 } },
      { op: 'clip.move', args: { clipId: 'd', start: 6 } },
    ]);
  });

  it('leaves clips on a locked track where they are', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [makeClip({ id: 'a', start: 0, duration: 2 }), makeClip({ id: 'b', start: 4, duration: 2 })],
        }),
        makeTrack({ id: 'trk_a', kind: 'audio', locked: true, clips: [makeClip({ id: 'd', start: 8, duration: 1, assetId: 'ast_a' })] }),
      ],
    });
    expect(rippleDeleteOps(project, 'a')).toEqual([
      { op: 'clip.remove', args: { clipId: 'a' } },
      { op: 'clip.move', args: { clipId: 'b', start: 2 } },
    ]);
    expect(closeGapOps(project, 'b')).toEqual([{ op: 'clip.move', args: { clipId: 'b', start: 2 } }]);
  });

  it('does nothing when the selected clip already touches its neighbour', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ id: 'a', start: 0, duration: 2 }), makeClip({ id: 'b', start: 2, duration: 2 })] })] });
    expect(closeGapOps(project, 'b')).toEqual([]);
  });

  it('pastes every timing, speed and visual field', () => {
    const clip = makeClip({
      id: 'source',
      speed: 1.5,
      volume: 0.4,
      x: 0.3,
      y: 0.7,
      scale: 0.8,
      rotation: 12,
      opacity: 0.6,
      fadeIn: 0.2,
      fadeOut: 0.3,
    });
    expect(pasteClipArgs(clip, 'trk_b', 5, 'copy')).toEqual({
      id: 'copy',
      trackId: 'trk_b',
      assetId: 'ast_v',
      start: 5,
      duration: 2,
      in: 0,
      speed: 1.5,
      volume: 0.4,
      x: 0.3,
      y: 0.7,
      scale: 0.8,
      rotation: 12,
      opacity: 0.6,
      fadeIn: 0.2,
      fadeOut: 0.3,
    });
  });
});
