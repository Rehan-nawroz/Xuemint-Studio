import { describe, expect, it } from 'vitest';
import {
  SCHEMA_VERSION,
  WAVEFORM_BAR_MAX,
  WAVEFORM_BLENDS,
  WAVEFORM_STYLES,
  WaveformLayerSchema,
  parseProject,
  rasterizeWaveformLayer,
  waveformLayerProblem,
  type Project,
  type WaveformLayer,
  type WaveformRaster,
} from '../src/index.js';

const audioAsset = { id: 'ast_a', kind: 'audio', path: 'assets/a.wav', duration: 8, width: null, height: null, hasAudio: true };
const videoAsset = { id: 'ast_v', kind: 'video', path: 'assets/v.mp4', duration: 8, width: 320, height: 180, hasAudio: true };
const silentAsset = { id: 'ast_s', kind: 'video', path: 'assets/s.mp4', duration: 8, width: 320, height: 180, hasAudio: false };
const imageAsset = { id: 'ast_i', kind: 'image', path: 'assets/i.png', duration: null, width: 320, height: 180, hasAudio: false };
const modelAsset = { id: 'ast_m', kind: 'model', path: 'assets/m.obj', duration: null, width: null, height: null, hasAudio: false };
const htmlAsset = { id: 'ast_h', kind: 'html', path: 'assets/h.html', duration: 8, width: 320, height: 180, hasAudio: false };

const audioClip = { id: 'clp_audio', assetId: 'ast_a', start: 0, duration: 6 };

function baseDoc(extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_waveform1',
    name: 'Waveform',
    width: 200,
    height: 100,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [audioAsset, videoAsset, silentAsset, imageAsset, modelAsset, htmlAsset],
    audio: [{ assetId: 'ast_a', energy: { start: 0, hop: 1, values: [0, 1, 0, 1, 0, 1] } }],
    tracks: [
      { id: 'trk_a', kind: 'audio', clips: [audioClip] },
      { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 6, waveform: { sourceClipId: 'clp_audio' } }] },
    ],
    ...extra,
  };
}

function waveformProject(clipPatch: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Project {
  return parseProject(
    baseDoc({
      ...extra,
      tracks: [
        { id: 'trk_a', kind: 'audio', clips: [audioClip] },
        {
          id: 'trk_v',
          kind: 'video',
          clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 6, waveform: { sourceClipId: 'clp_audio' }, ...clipPatch }],
        },
      ],
    }),
  );
}

function layer(patch: Partial<WaveformLayer> = {}): WaveformLayer {
  return { ...WaveformLayerSchema.parse({ sourceClipId: 'clp_audio' }), ...patch };
}

function countOpaque(raster: WaveformRaster): number {
  let n = 0;
  for (let i = 3; i < raster.data.length; i += 4) if (raster.data[i]! > 0) n += 1;
  return n;
}

function pixel(raster: WaveformRaster, x: number, y: number): number[] {
  const o = (y * raster.width + x) * 4;
  return [raster.data[o]!, raster.data[o + 1]!, raster.data[o + 2]!, raster.data[o + 3]!];
}

describe('waveform layer schema (BP8)', () => {
  it('defaults a waveform layer and refuses out-of-range or unknown fields', () => {
    expect(WaveformLayerSchema.parse({ sourceClipId: 'clp_audio' })).toEqual({
      sourceClipId: 'clp_audio',
      style: 'bars',
      bars: 64,
      gap: 0.35,
      height: 0.22,
      minHeight: 0.04,
      slant: -30,
      variation: 0.35,
      pulse: 1.2,
      seed: 1,
      centerGap: 0,
      color: '#ffffff',
      color2: '#ffffff',
      opacity: 1,
      blend: 'normal',
      glow: 0,
    });
    expect(WAVEFORM_STYLES).toEqual(['bars', 'dots', 'dashes', 'line']);
    expect(WAVEFORM_BLENDS).toEqual(['normal', 'add', 'screen']);
    expect(WaveformLayerSchema.safeParse({}).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: '' }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', style: 'wave' }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', bars: 1 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', bars: WAVEFORM_BAR_MAX + 1 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', bars: 3.5 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', gap: 0.95 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', height: 0 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', height: 1.1 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', minHeight: 1.1 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', slant: 90 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', variation: 2 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', pulse: 11 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', seed: -1 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', centerGap: 0.95 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', color: 'red' }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', opacity: 2 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', blend: 'multiply' }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', glow: 2 }).success).toBe(false);
    expect(WaveformLayerSchema.safeParse({ sourceClipId: 'clp_audio', unknown: 1 }).success).toBe(false);
  });

  it('validates the audio source against root clips and media assets', () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          {
            id: 'trk_a',
            kind: 'audio',
            clips: [audioClip, { id: 'clp_silent', assetId: 'ast_s', start: 0, duration: 4 }],
          },
          {
            id: 'trk_v',
            kind: 'video',
            clips: [
              { id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 },
              { id: 'clp_i', assetId: 'ast_i', start: 0, duration: 4 },
              { id: 'clp_m', assetId: 'ast_m', start: 0, duration: 4, model: {} },
              { id: 'clp_h', assetId: 'ast_h', start: 0, duration: 4 },
              { id: 'clp_blank', assetId: null, start: 0, duration: 1, nullObject: true },
            ],
          },
        ],
      }),
    );
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_audio' })).toBeNull();
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_v' })).toBeNull();
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_missing' })).toMatch(/was not found on the film timeline/i);
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_blank' })).toMatch(/has no media asset/i);
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_silent' })).toMatch(/has no sound to analyse/i);
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_i' })).toMatch(/has no sound to analyse/i);
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_m' })).toMatch(/has no sound to analyse/i);
    expect(waveformLayerProblem(project, { sourceClipId: 'clp_h' })).toMatch(/has no sound to analyse/i);
  });

  it('accepts a valid waveform clip and defaults the layer', () => {
    const project = waveformProject();
    const clip = project.tracks[1]!.clips[0]!;
    expect(clip.waveform).toEqual(WaveformLayerSchema.parse({ sourceClipId: 'clp_audio' }));
    expect(clip.assetId).toBeNull();
    expect(clip.particles).toBeNull();
    expect(clip.shape).toBeNull();
  });

  it('accepts a video source with sound and overrides', () => {
    const project = parseProject(
      baseDoc({
        tracks: [
          { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_v', assetId: 'ast_v', start: 0, duration: 4 }] },
          {
            id: 'trk_w',
            kind: 'video',
            clips: [
              {
                id: 'clp_w',
                assetId: null,
                start: 0,
                duration: 4,
                waveform: { sourceClipId: 'clp_v', style: 'dashes', bars: 32, color: '#FF0000', color2: '#00FF00', blend: 'screen', glow: 0.5 },
              },
            ],
          },
        ],
      }),
    );
    const layer = project.tracks[1]!.clips[0]!.waveform!;
    expect(layer.style).toBe('dashes');
    expect(layer.bars).toBe(32);
    expect(layer.color).toBe('#ff0000');
    expect(layer.color2).toBe('#00ff00');
    expect(layer.blend).toBe('screen');
    expect(layer.glow).toBe(0.5);
  });

  it('refuses a waveform clip whose source is missing, silent, an image or not a media clip', () => {
    expect(() => parseProject(baseDoc({ tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_missing' } }] }] }))).toThrow(/not found on the film timeline/i);
    const withSilent = baseDoc({
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_s', assetId: 'ast_s', start: 0, duration: 4 }] },
        { id: 'trk_w', kind: 'video', clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_s' } }] },
      ],
    });
    expect(() => parseProject(withSilent)).toThrow(/has no sound to analyse/i);
    const withImage = baseDoc({
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_i', assetId: 'ast_i', start: 0, duration: 4 }] },
        { id: 'trk_w', kind: 'video', clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_i' } }] },
      ],
    });
    expect(() => parseProject(withImage)).toThrow(/has no sound to analyse/i);
    const withNull = baseDoc({
      tracks: [
        { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_n', assetId: null, start: 0, duration: 4, nullObject: true }] },
        { id: 'trk_w', kind: 'video', clips: [{ id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_n' } }] },
      ],
    });
    expect(() => parseProject(withNull)).toThrow(/has no media asset/i);
  });

  it('refuses a waveform layer with media, text, shape, model, particles, adjustment or null object, or on an audio track', () => {
    expect(() => parseProject(baseDoc({ tracks: [{ id: 'trk_v', kind: 'video', clips: [{ id: 'clp_w', assetId: 'ast_v', start: 0, duration: 4, waveform: { sourceClipId: 'clp_audio' } }] }] }))).toThrow(/it has no media asset/i);
    expect(() => waveformProject({ text: { value: 'hi' } })).toThrow(/either a text layer or a waveform layer/i);
    expect(() => waveformProject({ shape: { shapes: [{ kind: 'rect', center: { x: 0.5, y: 0.5 }, size: { w: 0.2, h: 0.2 } }] } })).toThrow(/either a shape layer or a waveform layer/i);
    expect(() => waveformProject({ particles: {} })).toThrow(/either a waveform layer or a particle layer/i);
    expect(() => waveformProject({ adjustment: true })).toThrow(/adjustment layer or a waveform layer/i);
    expect(() => waveformProject({ nullObject: true })).toThrow(/null object or a waveform layer/i);
    expect(() =>
      parseProject(
        baseDoc({
          tracks: [
            { id: 'trk_a', kind: 'audio', clips: [audioClip, { id: 'clp_w', assetId: null, start: 0, duration: 4, waveform: { sourceClipId: 'clp_audio' } }] },
          ],
        }),
      ),
    ).toThrow(/can only sit on a video track/i);
    expect(() =>
      parseProject(
        baseDoc({
          tracks: [
            { id: 'trk_a', kind: 'audio', clips: [audioClip] },
            { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_w', assetId: 'ast_v', start: 0, duration: 4, model: {}, waveform: { sourceClipId: 'clp_audio' } }] },
          ],
        }),
      ),
    ).toThrow(/either a model layer or a waveform layer/i);
  });

  it('refuses waveform layers inside compositions', () => {
    expect(() =>
      parseProject(
        baseDoc({
          compositions: [
            {
              id: 'cmp_1',
              name: 'Comp',
              tracks: [{ id: 'trk_c', kind: 'video', clips: [{ id: 'clp_cw', assetId: null, start: 0, duration: 2, waveform: { sourceClipId: 'clp_audio' } }] }],
            },
          ],
          tracks: [
            { id: 'trk_a', kind: 'audio', clips: [audioClip] },
            { id: 'trk_v', kind: 'video', clips: [{ id: 'clp_comp', compId: 'cmp_1', start: 0, duration: 2 }] },
          ],
        }),
      ),
    ).toThrow(/inside a composition/i);
  });

  it('refuses media-only sound and timing fields on a waveform layer', () => {
    expect(() => waveformProject({ in: 1 })).toThrow(/in stays 0/i);
    expect(() => waveformProject({ speed: 2 })).toThrow(/speed stays 1/i);
    expect(() => waveformProject({ volume: 0.5 })).toThrow(/sound controls are for media clips/i);
    expect(() => waveformProject({ pitch: 2 })).toThrow(/sound controls are for media clips/i);
    expect(() => waveformProject({ eq: { low: 3 } })).toThrow(/sound controls are for media clips/i);
    expect(() => waveformProject({ duck: { by: 'trk_a' } })).toThrow(/sound controls are for media clips/i);
    expect(() => waveformProject({ audioFadeIn: 1 })).toThrow(/sound fades are for media clips/i);
  });
});

describe('waveform rasteriser (BP8)', () => {
  const W = 200;
  const H = 100;
  const project = waveformProject();

  it('follows the stored energy envelope of the source clip', () => {
    const base = layer({ style: 'bars', bars: 10, gap: 0.2, height: 0.6, minHeight: 0.1, variation: 0, pulse: 0 });
    const silent = rasterizeWaveformLayer(project, base, 0, W, H);
    const loud = rasterizeWaveformLayer(project, base, 1, W, H);
    const middle = rasterizeWaveformLayer(project, base, 0.5, W, H);
    expect(countOpaque(silent)).toBeGreaterThan(0);
    expect(countOpaque(loud)).toBeGreaterThan(countOpaque(silent) * 3);
    expect(countOpaque(middle)).toBeGreaterThan(countOpaque(silent));
    expect(countOpaque(middle)).toBeLessThan(countOpaque(loud));
    expect(pixel(loud, 10, 20)[3]).toBe(255);
    expect(pixel(silent, 10, 20)[3]).toBe(0);
    expect(pixel(silent, 10, 50)[3]).toBe(255);
    expect(rasterizeWaveformLayer(project, base, 2, W, H).data).toEqual(silent.data);
  });

  it('draws bars, dots, slanted dashes and a continuous line', () => {
    const base = layer({ bars: 12, gap: 0.2, height: 0.5, variation: 0, pulse: 0, slant: -30 });
    const rasters = WAVEFORM_STYLES.map((style) => rasterizeWaveformLayer(project, { ...base, style }, 1, W, H));
    for (const raster of rasters) expect(countOpaque(raster)).toBeGreaterThan(0);
    const [bars, dots, dashes, line] = rasters;
    expect(bars!.data).not.toEqual(dots!.data);
    expect(bars!.data).not.toEqual(dashes!.data);
    expect(dots!.data).not.toEqual(dashes!.data);
    expect(line!.data).not.toEqual(bars!.data);
  });

  it('leaves the centre clear when centerGap is set', () => {
    const open = layer({ bars: 20, gap: 0.2, height: 0.5, variation: 0, pulse: 0, centerGap: 0 });
    const gapped = layer({ bars: 20, gap: 0.2, height: 0.5, variation: 0, pulse: 0, centerGap: 0.4 });
    const centralOpaque = (raster: WaveformRaster): number => {
      let n = 0;
      for (let y = 0; y < H; y += 1) {
        for (let x = Math.floor(W * 0.4); x < Math.ceil(W * 0.6); x += 1) {
          if (pixel(raster, x, y)[3]! > 0) n += 1;
        }
      }
      return n;
    };
    expect(centralOpaque(rasterizeWaveformLayer(project, open, 1, W, H))).toBeGreaterThan(0);
    expect(centralOpaque(rasterizeWaveformLayer(project, gapped, 1, W, H))).toBe(0);
  });

  it('blends the left-to-right colour gradient and adds glow', () => {
    const base = layer({ bars: 10, gap: 0.2, height: 0.6, minHeight: 0, variation: 0, pulse: 0, color: '#ff0000', color2: '#0000ff' });
    const raster = rasterizeWaveformLayer(project, base, 1, W, H);
    const left = pixel(raster, 5, 50);
    const right = pixel(raster, 195, 50);
    expect(left[0]).toBeGreaterThan(200);
    expect(left[2]).toBeLessThan(60);
    expect(right[2]).toBeGreaterThan(200);
    expect(right[0]).toBeLessThan(60);
    expect(left[3]).toBe(255);
    const plain = rasterizeWaveformLayer(project, { ...base, glow: 0 }, 1, W, H);
    const glowing = rasterizeWaveformLayer(project, { ...base, glow: 0.8 }, 1, W, H);
    expect(countOpaque(glowing)).toBeGreaterThan(countOpaque(plain));
    const transparent = rasterizeWaveformLayer(project, { ...base, opacity: 0 }, 1, W, H);
    expect(countOpaque(transparent)).toBe(0);
  });

  it('is deterministic for a seed and varies slots for another seed', () => {
    const base = layer({ bars: 24, gap: 0.2, height: 0.6, variation: 1, pulse: 2, seed: 3 });
    const a = rasterizeWaveformLayer(project, base, 1, W, H);
    const b = rasterizeWaveformLayer(project, base, 1, W, H);
    const other = rasterizeWaveformLayer(project, { ...base, seed: 4 }, 1, W, H);
    expect(a.data).toEqual(b.data);
    expect(a.data).not.toEqual(other.data);
    const earlier = rasterizeWaveformLayer(project, base, 1.2, W, H);
    expect(a.data).not.toEqual(earlier.data);
  });

  it('returns an empty raster for a zero canvas', () => {
    const zero = rasterizeWaveformLayer(project, layer(), 1, 0, 0);
    expect(zero.data.length).toBe(0);
    expect(zero.width).toBe(0);
  });
});
