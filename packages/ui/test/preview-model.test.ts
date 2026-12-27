import { rotationCoverZoom } from '@xuemint/schema';
import { describe, expect, it } from 'vitest';
import { effectiveCaptionStyle, motionAt, stageAudio, stageModel } from '../src/preview/model.js';
import { makeClip, makeProject, makeTrack, projectWithCaption } from './project-fixtures.js';

describe('motionAt', () => {
  it('travels the same camera the renderer uses', () => {
    const clip = makeClip({ motion: 'zoom-in', motionStrength: 1 });
    expect(motionAt(clip, clip.start)).toMatchObject({ zoom: 1, dx: 0, dy: 0 });
    expect(motionAt(clip, clip.start + clip.duration / 2).zoom).toBeCloseTo(1.05);
    expect(motionAt(clip, clip.start + clip.duration).zoom).toBeCloseTo(1.1);
    /* Past the clip the pose holds, so a dissolved tail keeps its end. */
    expect(motionAt(clip, clip.start + clip.duration + 5).zoom).toBeCloseTo(1.1);
    expect(motionAt(makeClip({ motion: 'pan-right' }), 1).dx).toBeCloseTo(0.03);
    expect(motionAt(makeClip({ motion: 'shake' }), 1).dx).not.toBe(0);
    expect(motionAt(makeClip({ motion: 'zoom-out' }), 0).zoom).toBeCloseTo(1.1);
  });
});

describe('A49 motion edge fill in the stage model', () => {
  const layerFor = (overrides: Parameters<typeof makeClip>[0]) => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip(overrides)] })] });
    return stageModel(project, 0.5, { width: 320, height: 180 }).layers[0]!;
  };

  it('sizes the stage plate with the same pad the renderer builds', () => {
    const layer = layerFor({ motion: 'pan-right', motionStrength: 2, motionEdge: 'mirror' });
    expect(layer.edgeFill).toMatchObject({ mode: 'mirror' });
    expect(layer.edgeFill!.padX).toBeCloseTo(0.12, 6);
    expect(layer.edgeFill!.padY).toBeCloseTo(0, 6);
    /* A clip with the default `none` mode has no plate. */
    expect(layerFor({ motion: 'pan-right', motionStrength: 2 }).edgeFill).toBeNull();
    /* A move that cannot uncover the edge builds no plate, even with a mode chosen. */
    expect(layerFor({ motion: 'zoom-in', motionStrength: 2, motionEdge: 'tile' }).edgeFill).toBeNull();
    expect(layerFor({ motion: 'pan-right', motionStrength: 2, scale: 0.5, motionEdge: 'mirror' }).edgeFill).toBeNull();
  });

  it('keeps the pad a fraction of the picture box for tiled and stretched fills', () => {
    const tile = layerFor({ motion: 'earthquake', motionStrength: 1, motionEdge: 'tile' });
    expect(tile.edgeFill).toMatchObject({ mode: 'tile' });
    expect(tile.edgeFill!.padX).toBeCloseTo(0.048, 6);
    expect(tile.edgeFill!.padY).toBeCloseTo(0.048, 6);
    const stretch = layerFor({ motion: 'wobble', motionStrength: 2, motionEdge: 'stretch' });
    expect(stretch.edgeFill).toMatchObject({ mode: 'stretch' });
    expect(stretch.edgeFill!.padX).toBeCloseTo(0.5 / 0.9 - 0.5, 6);
  });
});

describe('stageModel', () => {
  it('places a half-scale clip by its centre', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeTrack().clips[0]! && { ...makeTrack().clips[0]!, scale: 0.5, x: 0.25 }] })] });
    const { layers } = stageModel(project, 0.5, { width: 640, height: 360 });
    expect(layers[0]).toMatchObject({ width: 320, height: 180, left: 0, top: 90, opacity: 1 });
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

  it('cuts from one clip to the next with no dip to the background', () => {
    const canvas = { width: 320, height: 180 };
    const seam = (extra: Partial<ReturnType<typeof makeClip>> = {}) =>
      makeProject({
        tracks: [
          makeTrack({
            clips: [makeClip({ id: 'clp_a', start: 0, duration: 2 }), makeClip({ id: 'clp_b', start: 2, duration: 2, in: 2, ...extra })],
          }),
        ],
      });
    /* Both sides of a plain cut stand at full strength; only a fade the clip asked for darkens it. */
    expect(stageModel(seam(), 1.99, canvas).layers).toMatchObject([{ opacity: 1 }]);
    expect(stageModel(seam(), 2, canvas).layers).toMatchObject([{ clipId: 'clp_b', opacity: 1 }]);
    expect(stageModel(seam({ fadeIn: 0.5 }), 2, canvas).layers).toMatchObject([{ clipId: 'clp_b', opacity: 0 }]);
    expect(stageModel(seam({ fadeIn: 0.5 }), 2.25, canvas).layers).toMatchObject([{ clipId: 'clp_b', opacity: 0.5 }]);
  });

  it('transitions onto a clip from the clip that touches its cut, even with an overlap in the row', () => {
    const canvas = { width: 320, height: 180 };
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_a', start: 0, duration: 2 }),
            makeClip({ id: 'clp_over', start: 1, duration: 1.5 }),
            makeClip({ id: 'clp_b', start: 2, duration: 2, in: 2, transition: { kind: 'dissolve', duration: 0.5 } }),
          ],
        }),
      ],
    });
    const { layers } = stageModel(project, 2.25, canvas);
    /* clp_over is on top at the cut, but clp_a ends there, so clp_a is the clip that dissolves out. */
    expect(layers.map((layer) => layer.clipId)).toContain('clp_a');
    expect(layers.find((layer) => layer.clipId === 'clp_b')).toMatchObject({ opacity: 0.5 });
    expect(layers.find((layer) => layer.clipId === 'clp_b')?.transition).toMatchObject({ kind: 'dissolve', progress: 0.5 });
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

describe('A46 template values in the stage model', () => {
  const project = (values: Record<string, string | number> = { title: 'World', bar: '#00FF00' }) =>
    makeProject({
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [makeClip({ id: 'clp_inst', assetId: null, compId: 'cmp_title', templateValues: values })],
        }),
      ],
      compositions: [
        {
          id: 'cmp_title',
          name: 'Title',
          tracks: [
            makeTrack({
              id: 'trk_c',
              clips: [
                makeClip({ id: 'clp_title', assetId: null, text: { value: 'AAAA', color: '#FFFFFF', fontSize: 64 } as never }),
                makeClip({
                  id: 'clp_bar',
                  assetId: null,
                  shape: {
                    shapes: [
                      {
                        kind: 'rect',
                        center: { x: 0.5, y: 0.8 },
                        size: { w: 0.6, h: 0.08 },
                        fill: { enabled: true, color: '#FF0000', opacity: 1, gradient: null },
                      },
                    ],
                  } as never,
                }),
              ],
            }),
          ],
        },
      ],
      templates: [
        {
          id: 'tpl_title',
          name: 'Title package',
          compId: 'cmp_title',
          properties: [
            { id: 'title', label: 'Title', target: { clipId: 'clp_title', property: 'text' }, default: 'AAAA' },
            { id: 'bar', label: 'Bar', target: { clipId: 'clp_bar', property: 'fill' }, default: '#FF0000' },
            { id: 'length', label: 'Length', target: { clipId: 'clp_bar', property: 'duration' }, default: 2, minimum: 0.5, maximum: 10 },
          ],
        },
      ],
    });

  it('previews a template instance with its own exposed values', () => {
    const model = stageModel(project(), 0.5, { width: 320, height: 180 });
    expect(model.compCaptions[0]!.cues[0]!.text).toBe('World');
    const bar = model.layers.find((layer) => layer.clipId === 'clp_inst/clp_bar');
    expect(bar?.shape?.shapes[0]?.fill.color).toBe('#00FF00');
    /* Without values the instance previews the template defaults. */
    const defaults = stageModel(project({}), 0.5, { width: 320, height: 180 });
    expect(defaults.compCaptions[0]!.cues[0]!.text).toBe('AAAA');
    expect(defaults.layers.find((layer) => layer.clipId === 'clp_inst/clp_bar')?.shape?.shapes[0]?.fill.color).toBe('#FF0000');
  });

  it('shortens the previewed instance when the exposed duration is overridden', () => {
    const model = stageModel(project({ title: 'World', bar: '#00FF00', length: 1 }), 1.5, { width: 320, height: 180 });
    expect(model.layers).toHaveLength(0);
    expect(model.compCaptions[0]!.cues[0]!.text).toBe('World');
    expect(stageModel(project({ title: 'World', bar: '#00FF00', length: 1 }), 0.5, { width: 320, height: 180 }).layers).toHaveLength(1);
  });
});

describe('stageAudio', () => {
  const sound = { id: 'ast_a', kind: 'audio' as const, path: 'assets/ast_a.m4a', duration: 10, width: null, height: null };
  const project = makeProject({
    assets: [sound, { ...sound, id: 'ast_b' }],
    tracks: [
      makeTrack({ id: 'trk_a1', kind: 'audio', clips: [makeClip({ id: 'clp_l', assetId: 'ast_a', start: 1, duration: 2, in: 3, volume: 0.4 })] }),
      makeTrack({ id: 'trk_a2', kind: 'audio', muted: true, clips: [makeClip({ id: 'clp_m', assetId: 'ast_b' })] }),
      makeTrack({ id: 'trk_a3', kind: 'audio', hidden: true, clips: [makeClip({ id: 'clp_h', assetId: 'ast_b' })] }),
      makeTrack({ id: 'trk_v1', clips: [makeClip({ id: 'clp_v', assetId: 'ast_v' })] }),
    ],
  });

  it('collects sound-only clips from audible tracks only', () => {
    expect(stageAudio(project)).toEqual([
      { clipId: 'clp_l', assetId: 'ast_a', start: 1, duration: 2, in: 3, speed: 1, volume: 0.4 },
    ]);
  });
});

describe('motionAt (A16 primitives)', () => {
  it('auto-covers rotation-motion layers by the same zoom as the renderer', () => {
    const clip = makeClip({ motion: 'dutch-right', motionStrength: 1.5, rotation: 4 });
    const project = makeProject({ width: 360, height: 400, tracks: [makeTrack({ clips: [clip] })] });
    const at = clip.start + clip.duration * 0.8;
    const pose = motionAt(clip, at);
    const cover = rotationCoverZoom(4 + pose.rotateDeg, 360, 400, pose.zoom, 1, pose.dx, pose.dy);
    expect(cover).toBeGreaterThan(1);
    const layer = stageModel(project, at, { width: 360, height: 400 }).layers[0]!;
    expect(layer.width).toBeCloseTo(360 * pose.zoom * cover, 6);
    expect(layer.height).toBeCloseTo(400 * pose.zoom * cover, 6);
    expect(layer.rotation).toBeCloseTo(4 + pose.rotateDeg, 6);
    expect(layer.left).toBeCloseTo(180 - layer.width / 2 + pose.dx * 360, 6);
  });

  it('leaves zoom-only, static-rotation and PIP layers without full-canvas auto-cover', () => {
    const canvas = { width: 360, height: 400 };
    const layerOf = (extra: Parameters<typeof makeClip>[0]) => {
      const clip = makeClip(extra);
      const project = makeProject({ width: 360, height: 400, tracks: [makeTrack({ clips: [clip] })] });
      const at = clip.start + clip.duration * 0.8;
      return { clip, at, layer: stageModel(project, at, canvas).layers[0]! };
    };
    const zoomOnly = layerOf({ motion: 'zoom-in', motionStrength: 1.2 });
    const zoomPose = motionAt(zoomOnly.clip, zoomOnly.at);
    expect(zoomOnly.layer.width).toBeCloseTo(360 * zoomPose.zoom, 6);

    const staticRotation = layerOf({ rotation: 20 });
    expect(staticRotation.layer.width).toBeCloseTo(360, 6);
    expect(staticRotation.layer.rotation).toBe(20);

    const pip = layerOf({ motion: 'dutch-right', motionStrength: 1.5, scale: 0.45 });
    const pipPose = motionAt(pip.clip, pip.at);
    const ownCover = rotationCoverZoom(pipPose.rotateDeg, 360, 400, pipPose.zoom, 0.45);
    expect(pip.layer.width).toBeCloseTo(360 * 0.45 * pipPose.zoom * ownCover, 6);
    expect(pip.layer.width).toBeLessThan(360);
  });

  it('evaluates dutch tilt, snap zoom and orbit and folds rotateDeg into stage layer rotation', () => {
    const dutch = makeClip({ motion: 'dutch-right', motionStrength: 1.5, rotation: 5 });
    const sampleAt = dutch.start + dutch.duration * 0.8;
    const atSample = motionAt(dutch, sampleAt);
    expect(atSample.rotateDeg).toBeGreaterThan(0);

    const project = makeProject({ tracks: [makeTrack({ clips: [dutch] })] });
    const model = stageModel(project, sampleAt, { width: 1280, height: 720 });
    expect(model.layers[0]!.rotation).toBeCloseTo(5 + atSample.rotateDeg, 4);

    const snap = makeClip({ motion: 'snap-zoom-in', motionStrength: 1 });
    expect(motionAt(snap, snap.start + snap.duration * 0.25).zoom).toBeGreaterThan(1.1);

    const orbit = makeClip({ motion: 'orbit-left', motionStrength: 1 });
    const orbitMid = motionAt(orbit, orbit.start + orbit.duration * 0.25);
    expect(Math.hypot(orbitMid.dx, orbitMid.dy)).toBeGreaterThan(0.01);
  });
});
