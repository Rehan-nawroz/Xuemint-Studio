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

  it('carries free position, timing and entrance into the caption cue', () => {
    const project = projectWithCaption({ style: { fontFamily: 'Georgia', bold: true } });
    const track = project.tracks[1]!;
    track.clips[0]!.text = {
      ...track.clips[0]!.text!,
      fontSize: 72,
      x: 0.2,
      y: 0.8,
      animation: 'rise',
    };
    const cue = stageModel(project, 0.5, { width: 320, height: 180 }).captions[0]!;
    expect(cue).toMatchObject({
      clipId: 'clp_c',
      trackId: 'trk_cap',
      text: 'Hello',
      align: 'center',
      start: 0,
      duration: 1,
      elapsed: 0.5,
      fadeIn: 0,
      fadeOut: 0,
      scale: 1,
      rotation: 0,
      opacity: 1,
    });
    expect(cue.style).toMatchObject({
      fontFamily: 'Georgia',
      fontSize: 72,
      bold: true,
      x: 0.2,
      y: 0.8,
      animation: 'rise',
    });
  });
});
