import { describe, expect, it } from 'vitest';
import { effectiveCaptionStyle, stageModel } from '../src/preview/model.js';
import { makeProject, makeTrack, projectWithCaption } from './project-fixtures.js';

describe('stageModel', () => {
  it('places a half-scale clip by its centre', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeTrack().clips[0]! && { ...makeTrack().clips[0]!, scale: 0.5, x: 0.25 }] })] });
    const { layers } = stageModel(project, 0.5, { width: 640, height: 360 });
    expect(layers[0]).toMatchObject({ width: 320, height: 180, left: 80, top: 90, opacity: 1 });
  });

  it('turns a text clip into a caption and skips hidden tracks', () => {
    const model = stageModel(projectWithCaption({ hidden: false }), 0.5, { width: 320, height: 180 });
    expect(model.captions).toHaveLength(1);
    expect(model.captions[0]!.style.fontSize).toBe(48);
    expect(stageModel(projectWithCaption({ hidden: true }), 0.5, { width: 320, height: 180 }).captions).toHaveLength(0);
  });

  it('keeps only clips under the playhead', () => {
    expect(stageModel(makeProject(), 3, { width: 320, height: 180 }).layers).toHaveLength(0);
    expect(stageModel(makeProject(), 0, { width: 320, height: 180 }).layers).toHaveLength(1);
  });

  it('lets a clip text block override the track style', () => {
    const track = projectWithCaption().tracks[1]!;
    const style = effectiveCaptionStyle(track, track.clips[0]!);
    expect(style).toMatchObject({ fontFamily: 'Arial', fontSize: 48, position: 'bottom' });
  });
});
