import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import {
  applyGradeLutRgba,
  applyGradeSpatialRgba,
  applyInvertRgba,
  applyRotoRgba,
  applyWarpRgba,
  applySelectiveRgba,
  buildGradeLut,
  durationOf,
  hasGradeSpatial,
  isNeutralAdvancedGrade,
  isNeutralBars,
  isNeutralMasks,
  isNeutralRoto,
  isNeutralWarp,
  maskEffectPx,
  matteValue,
  MAX_ROTO_POINTS,
  modelFormatOf,
  modelLayerIsStatic,
  parseCube,
  parseModel,
  particleLayerIsStatic,
  rasterizeModelLayer,
  rasterizeParticleLayer,
  rasterizeShapeLayer,
  rasterizeWaveformLayer,
  ROTO_POINT_MIN_SIZE,
  rotoShapeAt,
  shapeLayerIsStatic,
  type CubeLut,
  type Grade,
  type Mat3,
  type ModelFormat,
  type ModelGeometry,
  type ParticleSprite,
  type Project,
  type RotoMask,
  type RotoPoint,
  type Track,
} from '@xuemint/schema';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import {
  audioRateAt,
  audioTimeAt,
  audioVolumeAt,
  playbackRateAt,
  sourceSpan,
  sourceTimeAt,
  speedAt,
  stageAudio,
  stageModel,
  stageVisuals,
  type StageAdjustment,
  type StageController,
  type StageLayer,
  type StageScene3d,
} from './model.js';
import { CaptionLayer } from './CaptionLayer.js';

type Canvas = { width: number; height: number };
type Drag = { clipId: string; left: number; top: number; width: number; height: number; startX: number; startY: number; dx: number; dy: number };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/* How far a playing element may drift before it is corrected. */
const DRIFT = 0.1;

/* How long before its entrance a clip is warmed to its first frame, so a cut lands on a decoded picture. */
const WARM = 2;

/**
 * Point an element at its target time. A seek already in flight must be allowed to land:
 * retargeting it every frame keeps the element seeking forever, so the picture stays black
 * while the clock keeps running. Scrubbing still retargets freely — the playhead is the intent.
 */
function syncTo(element: HTMLMediaElement, target: number, retarget: boolean, playing: boolean): void {
  if (!retarget) return;
  if (playing && element.seeking) return;
  element.currentTime = target;
}

/* The crop viewport is a fraction of the full frame, so it is an inset of the fitted picture. */
function cropPath(crop: StageLayer['crop']): string | undefined {
  if (crop.left === 0 && crop.top === 0 && crop.right === 0 && crop.bottom === 0) return undefined;
  return `inset(${crop.top * 100}% ${crop.right * 100}% ${crop.bottom * 100}% ${crop.left * 100}%)`;
}

function flipStyle(layer: StageLayer): { filter?: string; transform?: string } {
  const style: { filter?: string; transform?: string } = {};
  if (layer.filter !== null) style.filter = layer.filter;
  if (layer.flipH || layer.flipV) style.transform = `scale(${layer.flipH ? -1 : 1}, ${layer.flipV ? -1 : 1})`;
  return style;
}

/* A 3×3 homography as a CSS matrix3d: x' = (a x + b y + c)/(g x + h y + i), y' = (d x + e y + f)/(g x + h y + i). */
function matrix3dCss(m: Mat3): string {
  return `matrix3d(${m[0]}, ${m[3]}, 0, ${m[6]}, ${m[1]}, ${m[4]}, 0, ${m[7]}, 0, 0, 1, 0, ${m[2]}, ${m[5]}, 0, ${m[8]})`;
}

/* Point lights as screen-blended radial glows over the layer box. */
function lightsBackground(lights: StageScene3d['lights']): string {
  return lights
    .map((light) => {
      const alpha = Math.min(0.85, 0.55 * light.strength);
      const r = parseInt(light.color.slice(1, 3), 16);
      const g = parseInt(light.color.slice(3, 5), 16);
      const b = parseInt(light.color.slice(5, 7), 16);
      const stop = Math.max(0.05, light.radius) * 100;
      return `radial-gradient(circle at ${(light.x * 100).toFixed(2)}% ${(light.y * 100).toFixed(2)}%, rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)}) 0%, rgba(${r}, ${g}, ${b}, 0) ${stop.toFixed(2)}%)`;
    })
    .join(', ');
}

/* A canvas already has the grade baked into its pixels, so only the flip is CSS. */
function flipOnly(layer: StageLayer): { transform?: string } | undefined {
  if (!layer.flipH && !layer.flipV) return undefined;
  return { transform: `scale(${layer.flipH ? -1 : 1}, ${layer.flipV ? -1 : 1})` };
}

type Picture = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

function pictureSize(source: Picture): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) return { width: source.videoWidth, height: source.videoHeight };
  if (source instanceof HTMLCanvasElement) return { width: source.width, height: source.height };
  return { width: source.naturalWidth, height: source.naturalHeight };
}

function pictureReady(source: Picture): boolean {
  if (source instanceof HTMLVideoElement) return source.readyState >= 2;
  if (source instanceof HTMLCanvasElement) return source.width > 0 && source.height > 0;
  return source.complete && source.naturalWidth > 0;
}

/* The keyed copy never needs more pixels than this; the stage is a monitor, not an export. */
const KEY_MAX_WIDTH = 960;

/* Parsed `.cube` tables by `${lut.id}:${lut.sha256}`, filled by the fetch effect in Stage. */
const cubeCache = new Map<string, CubeLut>();

function cubeFor(project: Project | null, lutId: string): CubeLut | null {
  const lut = project?.luts.find((candidate) => candidate.id === lutId);
  if (lut === undefined) return null;
  return cubeCache.get(`${lut.id}:${lut.sha256}`) ?? null;
}

/* Built 33³ grade tables, kept small; the grade and whether its LUT cube is loaded key them. */
const gradeLutCache = new Map<string, CubeLut>();

function builtGradeLut(grade: Grade, cube: CubeLut | null): CubeLut {
  const key = `${JSON.stringify(grade)}|${cube === null ? 'none' : `cube:${cube.size}:${cube.data.length}`}`;
  const cached = gradeLutCache.get(key);
  if (cached !== undefined) return cached;
  if (gradeLutCache.size >= 24) gradeLutCache.clear();
  const built = buildGradeLut(grade, cube);
  gradeLutCache.set(key, built);
  return built;
}

/**
 * Paint one grade/keyed frame: the source fitted into the clip's box with its legacy CSS grade,
 * then the advanced grade (shared 3D LUT + spatial effects), the selective colour key and invert
 * as pixel maths from @xuemint/schema — the same numbers the renderer's chain computes, so what
 * the stage shows is what the export writes.
 */
/**
 * Apply a track matte to a keyed frame: paint the matte layer (its own picture, grade, effects,
 * roto masks, opacity and transform) into a full stage canvas, sample it in the target canvas's
 * box coordinates, and multiply the target's alpha by the matte's alpha or luma value.
 */
function applyMatteToFrame(
  frame: ImageData,
  outWidth: number,
  outHeight: number,
  layer: StageLayer,
  project: Project | null,
  mediaFor: ((clipId: string) => Picture | undefined) | undefined,
  stageCanvas: Canvas | undefined,
): void {
  const matte = layer.matte;
  if (matte === null) return;
  const source = matte.source;
  const media = source === null || mediaFor === undefined ? undefined : mediaFor(source.clipId);
  if (source === null || media === undefined || stageCanvas === undefined) {
    frame.data.fill(0);
    return;
  }
  const matteCanvas = document.createElement('canvas');
  matteCanvas.width = Math.max(2, Math.round(stageCanvas.width));
  matteCanvas.height = Math.max(2, Math.round(stageCanvas.height));
  const mctx = matteCanvas.getContext('2d', { willReadFrequently: true });
  const sourceCanvas = document.createElement('canvas');
  const sctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (mctx === null || sctx === null) {
    frame.data.fill(0);
    return;
  }
  paintKeyed(sctx, sourceCanvas, media, source, project, mediaFor, stageCanvas);
  const sourceCx = source.left + source.width / 2;
  const sourceCy = source.top + source.height / 2;
  mctx.save();
  mctx.globalAlpha = Math.min(1, Math.max(0, source.opacity));
  mctx.translate(sourceCx, sourceCy);
  mctx.rotate((source.rotation * Math.PI) / 180);
  mctx.drawImage(
    sourceCanvas,
    source.visual.left - source.width / 2,
    source.visual.top - source.height / 2,
    source.visual.width,
    source.visual.height,
  );
  mctx.restore();
  const sample = document.createElement('canvas');
  sample.width = outWidth;
  sample.height = outHeight;
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
  if (sampleCtx === null) {
    frame.data.fill(0);
    return;
  }
  const layerWidth = layer.width > 0 ? layer.width : 1;
  const layerHeight = layer.height > 0 ? layer.height : 1;
  const visualW = layer.visual.width > 0 ? layer.visual.width : 1;
  const visualH = layer.visual.height > 0 ? layer.visual.height : 1;
  const sx = outWidth / visualW;
  const sy = outHeight / visualH;
  const cx = layer.left + layerWidth / 2;
  const cy = layer.top + layerHeight / 2;
  const theta = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const vx = layer.visual.left - layerWidth / 2;
  const vy = layer.visual.top - layerHeight / 2;
  sampleCtx.save();
  sampleCtx.setTransform(
    sx * cos,
    sx * sin,
    -sy * sin,
    sy * cos,
    sx * (vx * cos - vy * sin + cx),
    sy * (vx * sin + vy * cos + cy),
  );
  sampleCtx.drawImage(matteCanvas, 0, 0);
  sampleCtx.restore();
  const matteFrame = sampleCtx.getImageData(0, 0, outWidth, outHeight);
  const data = frame.data;
  const matteData = matteFrame.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const alpha = matteData[i + 3]! / 255;
    const luma = (0.2126 * matteData[i]! + 0.7152 * matteData[i + 1]! + 0.0722 * matteData[i + 2]!) / 255;
    data[i + 3] = Math.round(data[i + 3]! * matteValue(matte.mode, alpha, luma));
  }
}

function paintKeyed(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  source: Picture,
  layer: StageLayer,
  project: Project | null,
  mediaFor?: (clipId: string) => Picture | undefined,
  stageCanvas?: Canvas,
): void {
  const { width: sourceWidth, height: sourceHeight } = pictureSize(source);
  if (sourceWidth === 0 || sourceHeight === 0) return;
  const aspect = layer.visual.width > 0 && layer.visual.height > 0 ? layer.visual.width / layer.visual.height : 16 / 9;
  const outWidth = aspect >= 1 ? KEY_MAX_WIDTH : Math.max(2, Math.round(KEY_MAX_WIDTH * aspect));
  const outHeight = aspect >= 1 ? Math.max(2, Math.round(KEY_MAX_WIDTH / aspect)) : KEY_MAX_WIDTH;
  if (canvas.width !== outWidth || canvas.height !== outHeight) {
    canvas.width = outWidth;
    canvas.height = outHeight;
  }
  /* object-fit: contain, then the legacy grade — before the advanced grade and key, as rendered. */
  const fit = Math.min(outWidth / sourceWidth, outHeight / sourceHeight);
  const drawWidth = sourceWidth * fit;
  const drawHeight = sourceHeight * fit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outWidth, outHeight);
  ctx.filter = layer.canvasFilter ?? layer.filter ?? 'none';
  ctx.drawImage(source, (outWidth - drawWidth) / 2, (outHeight - drawHeight) / 2, drawWidth, drawHeight);
  ctx.filter = 'none';
  ctx.restore();
  const frame = ctx.getImageData(0, 0, outWidth, outHeight);
  if (layer.warp !== null && !isNeutralWarp(layer.warp)) {
    /* The canvas holds the kept picture: tell the warp maths where that sub-rect sits in the layer box. */
    const layerWidth = layer.width > 0 ? layer.width : 1;
    const layerHeight = layer.height > 0 ? layer.height : 1;
    applyWarpRgba(frame.data, outWidth, outHeight, layer.warp, layer.local, {
      x: layer.visual.left / layerWidth,
      y: layer.visual.top / layerHeight,
      width: layer.visual.width / layerWidth,
      height: layer.visual.height / layerHeight,
    });
  }
  if (!isNeutralAdvancedGrade(layer.grade)) {
    const cube = layer.grade.lut === null ? null : cubeFor(project, layer.grade.lut.id);
    applyGradeLutRgba(frame.data, builtGradeLut(layer.grade, cube));
    if (hasGradeSpatial(layer.grade)) applyGradeSpatialRgba(frame.data, outWidth, outHeight, layer.grade);
  }
  applySelectiveRgba(frame.data, outWidth, outHeight, layer.selective);
  applyInvertRgba(frame.data, layer.invert);
  /* Adjustment layers above this picture: advanced grade, colour key and invert as pixel maths. */
  for (const adjustment of layer.adjustments) {
    if (!isNeutralAdvancedGrade(adjustment.grade)) {
      const cube = adjustment.grade.lut === null ? null : cubeFor(project, adjustment.grade.lut.id);
      applyGradeLutRgba(frame.data, builtGradeLut(adjustment.grade, cube));
      if (hasGradeSpatial(adjustment.grade)) {
        applyGradeSpatialRgba(frame.data, outWidth, outHeight, adjustment.grade);
      }
    }
    applySelectiveRgba(frame.data, outWidth, outHeight, adjustment.selective);
    applyInvertRgba(frame.data, adjustment.invert);
  }
  const rotoMasks = layer.subjectMask === null ? layer.mask : [...layer.mask, layer.subjectMask];
  if (!isNeutralRoto(rotoMasks)) {
    /* The canvas holds the kept picture: tell the mask maths where that sub-rect sits in the layer box. */
    const layerWidth = layer.width > 0 ? layer.width : 1;
    const layerHeight = layer.height > 0 ? layer.height : 1;
    applyRotoRgba(frame.data, outWidth, outHeight, rotoMasks, layer.local, {
      x: layer.visual.left / layerWidth,
      y: layer.visual.top / layerHeight,
      width: layer.visual.width / layerWidth,
      height: layer.visual.height / layerHeight,
    });
  }
  if (layer.matte !== null) applyMatteToFrame(frame, outWidth, outHeight, layer, project, mediaFor, stageCanvas);
  ctx.putImageData(frame, 0, 0);
}

/* Shape layers rasterise in the browser at preview resolution; the export rasterises at full size. */
const SHAPE_MAX_WIDTH = 640;

/**
 * A vector shape layer (A31) drawn straight into a canvas with the same rasteriser the renderer
 * uses, so the stage shows exactly the pixels the export writes. Static layers paint once; path
 * keys, wiggle and trim keys repaint as the clip-local clock moves.
 */
function ShapeCanvas({ layer, register }: { layer: StageLayer; register: (element: HTMLCanvasElement | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const painted = useRef('');
  useEffect(() => {
    const canvas = canvasRef.current;
    const current = layerRef.current;
    const shape = current.shape;
    if (canvas === null || shape === null) return;
    const aspect =
      current.visual.width > 0 && current.visual.height > 0 ? current.visual.width / current.visual.height : 16 / 9;
    const width = aspect >= 1 ? SHAPE_MAX_WIDTH : Math.max(2, Math.round(SHAPE_MAX_WIDTH * aspect));
    const height = aspect >= 1 ? Math.max(2, Math.round(SHAPE_MAX_WIDTH / aspect)) : SHAPE_MAX_WIDTH;
    const at = shapeLayerIsStatic(shape) ? 0 : current.local;
    const signature = `${width}x${height}|${at}|${JSON.stringify(shape)}`;
    if (signature === painted.current && canvas.width === width && canvas.height === height) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx === null || typeof ctx.putImageData !== 'function') return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const raster = rasterizeShapeLayer(shape, at, width, height);
    try {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), width, height), 0, 0);
      painted.current = signature;
    } catch {
      /* jsdom has no pixel pipeline; the canvas simply stays blank there. */
    }
  }, [layer]);
  return (
    <canvas
      data-testid="stage-shape"
      ref={(element) => {
        canvasRef.current = element;
        register(element);
      }}
      className="stage__media"
      aria-hidden="true"
      style={layer.needsCanvas ? { ...flipStyle(layer), visibility: 'hidden' } : flipStyle(layer)}
    />
  );
}

/* Model layers rasterise in the browser at preview resolution with the same rasteriser the renderer uses. */
const MODEL_MAX_WIDTH = 640;
const modelGeometryCache = new Map<string, Promise<ModelGeometry | null>>();

function loadModelGeometry(url: string, format: ModelFormat): Promise<ModelGeometry | null> {
  const key = `${format}|${url}`;
  const known = modelGeometryCache.get(key);
  if (known !== undefined) return known;
  const pending = (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const buffer = new Uint8Array(await response.arrayBuffer());
      return parseModel(buffer, format);
    } catch {
      return null;
    }
  })();
  modelGeometryCache.set(key, pending);
  return pending;
}

/**
 * A 3D model layer (A34) drawn straight into a canvas with the same rasteriser the renderer uses,
 * so the stage shows the pixels the export writes. The model file is fetched from the media route
 * and parsed once; static layers paint once, spin and rotation keys repaint as the clip clock moves.
 */
function ModelCanvas({ layer, src, register }: { layer: StageLayer; src: string; register: (element: HTMLCanvasElement | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const painted = useRef('');
  const [geometry, setGeometry] = useState<ModelGeometry | null>(null);
  const format = layer.modelFormat;
  useEffect(() => {
    if (format === null) return;
    let live = true;
    void loadModelGeometry(src, format).then((loaded) => {
      if (live) setGeometry(loaded);
    });
    return () => {
      live = false;
    };
  }, [src, format]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const current = layerRef.current;
    const model = current.model;
    if (canvas === null || model === null || geometry === null) return;
    const aspect =
      current.visual.width > 0 && current.visual.height > 0 ? current.visual.width / current.visual.height : 16 / 9;
    const width = aspect >= 1 ? MODEL_MAX_WIDTH : Math.max(2, Math.round(MODEL_MAX_WIDTH * aspect));
    const height = aspect >= 1 ? Math.max(2, Math.round(MODEL_MAX_WIDTH / aspect)) : MODEL_MAX_WIDTH;
    const at = modelLayerIsStatic(model) ? 0 : current.local;
    const signature = `${width}x${height}|${at}|${JSON.stringify(model)}|${geometry.triangles}`;
    if (signature === painted.current && canvas.width === width && canvas.height === height) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx === null || typeof ctx.putImageData !== 'function') return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const raster = rasterizeModelLayer(model, geometry, at, width, height);
    try {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), width, height), 0, 0);
      painted.current = signature;
    } catch {
      /* jsdom has no pixel pipeline; the canvas simply stays blank there. */
    }
  }, [layer, geometry]);
  return (
    <canvas
      data-testid="stage-model"
      ref={(element) => {
        canvasRef.current = element;
        register(element);
      }}
      className="stage__media"
      aria-hidden="true"
      style={layer.needsCanvas ? { ...flipStyle(layer), visibility: 'hidden' } : flipStyle(layer)}
    />
  );
}

/* Particle layers rasterise in the browser at preview resolution with the same rasteriser the renderer uses. */
const PARTICLE_MAX_WIDTH = 640;

/**
 * A particle layer (A35) drawn straight into a canvas with the same rasteriser the renderer uses,
 * so the stage shows the pixels the export writes. Static layers paint once; moving systems
 * repaint as the clip-local clock moves.
 */
function ParticleCanvas({
  layer,
  register,
  spriteSrc,
}: {
  layer: StageLayer;
  register: (element: HTMLCanvasElement | null) => void;
  spriteSrc?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const painted = useRef('');
  const [sprite, setSprite] = useState<ParticleSprite | null>(null);
  useEffect(() => {
    if (spriteSrc === undefined) {
      setSprite(null);
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const naturalWidth = image.naturalWidth || image.width;
      const naturalHeight = image.naturalHeight || image.height;
      if (!(naturalWidth > 0 && naturalHeight > 0)) {
        setSprite(null);
        return;
      }
      const scale = Math.min(1, 512 / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      let ctx: CanvasRenderingContext2D | null = null;
      try {
        ctx = canvas.getContext('2d');
      } catch {
        ctx = null;
      }
      if (ctx === null || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') {
        setSprite(null);
        return;
      }
      try {
        ctx.drawImage(image, 0, 0, width, height);
        const data = ctx.getImageData(0, 0, width, height).data;
        setSprite({ width, height, data });
      } catch {
        setSprite(null);
      }
    };
    image.onerror = () => {
      if (!cancelled) setSprite(null);
    };
    image.src = spriteSrc;
    return () => {
      cancelled = true;
    };
  }, [spriteSrc]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const current = layerRef.current;
    const particles = current.particles;
    if (canvas === null || particles === null) return;
    const aspect =
      current.visual.width > 0 && current.visual.height > 0 ? current.visual.width / current.visual.height : 16 / 9;
    const width = aspect >= 1 ? PARTICLE_MAX_WIDTH : Math.max(2, Math.round(PARTICLE_MAX_WIDTH * aspect));
    const height = aspect >= 1 ? Math.max(2, Math.round(PARTICLE_MAX_WIDTH / aspect)) : PARTICLE_MAX_WIDTH;
    const at = particleLayerIsStatic(particles) ? 0 : current.local;
    const signature = `${width}x${height}|${at}|${JSON.stringify(particles)}|${spriteSrc ?? ''}|${sprite === null ? '' : `${sprite.width}x${sprite.height}`}`;
    if (signature === painted.current && canvas.width === width && canvas.height === height) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx === null || typeof ctx.putImageData !== 'function') return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const raster = rasterizeParticleLayer(particles, at, width, height, sprite);
    try {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), width, height), 0, 0);
      painted.current = signature;
    } catch {
      /* jsdom has no pixel pipeline; the canvas simply stays blank there. */
    }
  }, [layer, sprite, spriteSrc]);
  return (
    <canvas
      data-testid="stage-particles"
      ref={(element) => {
        canvasRef.current = element;
        register(element);
      }}
      className="stage__media"
      aria-hidden="true"
      style={layer.needsCanvas ? { ...flipStyle(layer), visibility: 'hidden' } : flipStyle(layer)}
    />
  );
}

/* Waveform layers rasterise in the browser at preview resolution with the same rasteriser the renderer uses. */
function WaveformCanvas({
  layer,
  project,
  register,
}: {
  layer: StageLayer;
  project: Project;
  register: (element: HTMLCanvasElement | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const painted = useRef('');
  useEffect(() => {
    const canvas = canvasRef.current;
    const current = layerRef.current;
    const waveform = current.waveform;
    if (canvas === null || waveform === null) return;
    const aspect =
      current.visual.width > 0 && current.visual.height > 0 ? current.visual.width / current.visual.height : 16 / 9;
    const width = aspect >= 1 ? PARTICLE_MAX_WIDTH : Math.max(2, Math.round(PARTICLE_MAX_WIDTH * aspect));
    const height = aspect >= 1 ? Math.max(2, Math.round(PARTICLE_MAX_WIDTH / aspect)) : PARTICLE_MAX_WIDTH;
    const at = current.start + current.local;
    const signature = `${width}x${height}|${at}|${JSON.stringify(waveform)}|${project.revision}`;
    if (signature === painted.current && canvas.width === width && canvas.height === height) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx === null || typeof ctx.putImageData !== 'function') return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const raster = rasterizeWaveformLayer(project, waveform, at, width, height);
    try {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), width, height), 0, 0);
      painted.current = signature;
    } catch {
      /* jsdom has no pixel pipeline; the canvas simply stays blank there. */
    }
  }, [layer, project]);
  return (
    <canvas
      data-testid="stage-waveform"
      ref={(element) => {
        canvasRef.current = element;
        register(element);
      }}
      className="stage__media"
      aria-hidden="true"
      style={layer.needsCanvas ? { ...flipStyle(layer), visibility: 'hidden' } : flipStyle(layer)}
    />
  );
}

/**
 * A media element cannot run the advanced grade or chroma-distance key, so a canvas clip keeps
 * its element playing (hidden) for sync and sound and draws its picture here instead, repainted
 * as frames arrive.
 */
function GradeCanvas({
  source,
  layer,
  project,
  cubeTick,
  mediaFor,
  stageCanvas,
}: {
  source: () => Picture | undefined;
  layer: StageLayer;
  project: Project | null;
  cubeTick: number;
  mediaFor?: (clipId: string) => Picture | undefined;
  stageCanvas?: Canvas;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const projectRef = useRef(project);
  projectRef.current = project;
  const tickRef = useRef(cubeTick);
  tickRef.current = cubeTick;
  const mediaForRef = useRef(mediaFor);
  mediaForRef.current = mediaFor;
  const stageCanvasRef = useRef(stageCanvas);
  stageCanvasRef.current = stageCanvas;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    let context: CanvasRenderingContext2D | null = null;
    try {
      /* jsdom and odd GPUs may not offer a 2D context; the hidden media still shows the picture. */
      context = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      context = null;
    }
    if (context === null || typeof context.getImageData !== 'function' || typeof requestAnimationFrame !== 'function') {
      return;
    }
    const ctx = context;
    let raf = 0;
    let previous = '';
    const tick = (): void => {
      raf = requestAnimationFrame(tick);
      const media = sourceRef.current();
      if (media === undefined) return;
      /* Not decoded yet: clear the signature so the frame paints as soon as the pixels arrive. */
      if (!pictureReady(media)) {
        previous = '';
        return;
      }
      const current = layerRef.current;
      const video = media instanceof HTMLVideoElement ? media : null;
      const matteMedia =
        current.matte?.source != null ? mediaForRef.current?.(current.matte.source.clipId) : undefined;
      const matteTime = matteMedia instanceof HTMLVideoElement ? matteMedia.currentTime : 0;
      const busy = (video !== null && (!video.paused || video.seeking)) || (matteMedia instanceof HTMLVideoElement && (!matteMedia.paused || matteMedia.seeking));
      const signature = `${current.filter ?? ''}|${current.canvasFilter ?? ''}|${current.invert}|${JSON.stringify(current.selective)}|${JSON.stringify(current.grade)}|${JSON.stringify(current.mask)}|${JSON.stringify(current.subjectMask)}|${JSON.stringify(current.warp)}|${JSON.stringify(current.adjustments)}|${current.local}|${tickRef.current}|${video === null ? 0 : video.currentTime}|${JSON.stringify(current.matte)}|${matteTime}|${stageCanvasRef.current?.width ?? 0}x${stageCanvasRef.current?.height ?? 0}`;
      /* Paused video and still images repaint only when a seek lands, a cube arrives or the grade changes. */
      if (!busy && signature === previous) return;
      previous = signature;
      try {
        paintKeyed(ctx, canvas, media, current, projectRef.current, mediaForRef.current, stageCanvasRef.current);
      } catch {
        /* A frame that is not ready yet draws again on the next tick. */
        previous = '';
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="stage__media stage__keyed"
      data-testid="stage-keyed"
      aria-hidden="true"
      style={flipOnly(layer)}
    />
  );
}

/* The edge-fill plate never needs more pixels than this; the stage is a monitor, not an export. */
const EDGE_MAX_WIDTH = 960;

/**
 * Draw the A49 plate: the source fitted into its picture box, surrounded by reflected, tiled or
 * stretched copies of its own edges. Mirrors the renderer's three-cell horizontal then vertical
 * stack, so the corners wrap the same way.
 */
function paintEdgeFill(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  source: Picture,
  layer: StageLayer,
): void {
  const fill = layer.edgeFill;
  if (fill === null) return;
  const { width: sourceWidth, height: sourceHeight } = pictureSize(source);
  if (sourceWidth === 0 || sourceHeight === 0) return;
  const fullW = Math.max(2, Math.round(layer.width * (1 + 2 * fill.padX)));
  const fullH = Math.max(2, Math.round(layer.height * (1 + 2 * fill.padY)));
  const ratio = fullW > EDGE_MAX_WIDTH ? EDGE_MAX_WIDTH / fullW : 1;
  const pictureW = Math.max(2, Math.round(layer.width * ratio));
  const pictureH = Math.max(2, Math.round(layer.height * ratio));
  const padX = Math.max(0, Math.round(layer.width * fill.padX * ratio));
  const padY = Math.max(0, Math.round(layer.height * fill.padY * ratio));
  const outW = pictureW + 2 * padX;
  const outH = pictureH + 2 * padY;
  if (canvas.width !== outW || canvas.height !== outH) {
    canvas.width = outW;
    canvas.height = outH;
  }
  /* The picture itself: object-fit contain, flipped like the media element if the clip is flipped. */
  const snap = document.createElement('canvas');
  snap.width = pictureW;
  snap.height = pictureH;
  const sctx = snap.getContext('2d');
  if (sctx === null) return;
  const fit = Math.min(pictureW / sourceWidth, pictureH / sourceHeight);
  const drawW = sourceWidth * fit;
  const drawH = sourceHeight * fit;
  sctx.save();
  sctx.translate(layer.flipH ? pictureW : 0, layer.flipV ? pictureH : 0);
  sctx.scale(layer.flipH ? -1 : 1, layer.flipV ? -1 : 1);
  sctx.drawImage(source, (pictureW - drawW) / 2, (pictureH - drawH) / 2, drawW, drawH);
  sctx.restore();
  /* Horizontal row: left fill + picture + right fill. */
  let plate: HTMLCanvasElement = snap;
  if (padX > 0) {
    const row = document.createElement('canvas');
    row.width = pictureW + 2 * padX;
    row.height = pictureH;
    const rctx = row.getContext('2d');
    if (rctx === null) return;
    rctx.drawImage(snap, padX, 0);
    if (fill.mode === 'mirror') {
      rctx.save();
      rctx.translate(padX, 0);
      rctx.scale(-1, 1);
      rctx.drawImage(snap, 0, 0, Math.min(padX, pictureW), pictureH, 0, 0, Math.min(padX, pictureW), pictureH);
      rctx.restore();
      rctx.save();
      rctx.translate(pictureW + 2 * padX, 0);
      rctx.scale(-1, 1);
      const sw = Math.min(padX, pictureW);
      rctx.drawImage(snap, pictureW - sw, 0, sw, pictureH, 0, 0, sw, pictureH);
      rctx.restore();
    } else if (fill.mode === 'tile') {
      const sw = Math.min(padX, pictureW);
      rctx.drawImage(snap, pictureW - sw, 0, sw, pictureH, 0, 0, sw, pictureH);
      rctx.drawImage(snap, 0, 0, sw, pictureH, pictureW + padX, 0, sw, pictureH);
    } else {
      rctx.drawImage(snap, 0, 0, 1, pictureH, 0, 0, padX, pictureH);
      rctx.drawImage(snap, pictureW - 1, 0, 1, pictureH, pictureW + padX, 0, padX, pictureH);
    }
    plate = row;
  }
  /* Vertical pass over the finished row, so the corners reflect the horizontal fill too. */
  ctx.clearRect(0, 0, outW, outH);
  if (padY === 0) {
    ctx.drawImage(plate, 0, 0);
    return;
  }
  ctx.drawImage(plate, 0, padY);
  const sw = Math.min(padY, pictureH);
  if (fill.mode === 'mirror') {
    ctx.save();
    ctx.translate(0, padY);
    ctx.scale(1, -1);
    ctx.drawImage(plate, 0, 0, outW, sw, 0, 0, outW, sw);
    ctx.restore();
    ctx.save();
    ctx.translate(0, pictureH + 2 * padY);
    ctx.scale(1, -1);
    ctx.drawImage(plate, 0, pictureH - sw, outW, sw, 0, 0, outW, sw);
    ctx.restore();
  } else if (fill.mode === 'tile') {
    ctx.drawImage(plate, 0, pictureH - sw, outW, sw, 0, 0, outW, sw);
    ctx.drawImage(plate, 0, 0, outW, sw, 0, pictureH + padY, outW, sw);
  } else {
    ctx.drawImage(plate, 0, 0, outW, 1, 0, 0, outW, padY);
    ctx.drawImage(plate, 0, pictureH - 1, outW, 1, 0, pictureH + padY, outW, padY);
  }
}

/**
 * A canvas plate that fills the uncovered canvas edges of a moving clip with its own reflected,
 * tiled or stretched border. It sits behind the media/grade visual and repaints as frames arrive.
 */
function EdgeFillCanvas({ source, layer }: { source: () => Picture | undefined; layer: StageLayer }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const layerRef = useRef(layer);
  layerRef.current = layer;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      context = null;
    }
    if (context === null || typeof requestAnimationFrame !== 'function') return;
    const ctx = context;
    let raf = 0;
    let previous = '';
    const tick = (): void => {
      raf = requestAnimationFrame(tick);
      const media = sourceRef.current();
      if (media === undefined) return;
      if (!pictureReady(media)) {
        previous = '';
        return;
      }
      const current = layerRef.current;
      const fill = current.edgeFill;
      if (fill === null) return;
      const video = media instanceof HTMLVideoElement ? media : null;
      const busy = video !== null && (!video.paused || video.seeking);
      const signature = `${fill.mode}|${fill.padX}|${fill.padY}|${current.width}|${current.height}|${current.flipH}|${current.flipV}|${video === null ? 0 : video.currentTime}`;
      if (!busy && signature === previous) return;
      previous = signature;
      try {
        paintEdgeFill(ctx, canvas, media, current);
      } catch {
        previous = '';
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  const fill = layer.edgeFill;
  if (fill === null) return null;
  return (
    <canvas
      ref={canvasRef}
      className="stage__edge-fill"
      data-testid="stage-edge-fill"
      data-edge-mode={fill.mode}
      aria-hidden="true"
      style={{
        left: -fill.padX * layer.width,
        top: -fill.padY * layer.height,
        width: layer.width * (1 + 2 * fill.padX),
        height: layer.height * (1 + 2 * fill.padY),
        filter: layer.filter ?? undefined,
      }}
    />
  );
}

/* ---------------------------------------------------------------------------------------------
 * Rotoscoping overlay: outlines and draggable points for the selected clip's shape masks.
 * Coordinates are fractions of the layer box, matching the renderer's clip box.
 * ------------------------------------------------------------------------------------------- */

type RotoDrag = {
  shape: number;
  point: number;
  base: RotoPoint[];
  current: RotoPoint[];
  moved: boolean;
};

/* Map a pointer to layer-box fractions, undoing the layer's rotation around its centre. */
function rotoLocal(
  event: { clientX: number; clientY: number },
  overlay: HTMLElement,
  rotationDeg: number,
): { x: number; y: number } | null {
  const rect = overlay.getBoundingClientRect();
  const width = overlay.offsetWidth > 0 ? overlay.offsetWidth : rect.width;
  const height = overlay.offsetHeight > 0 ? overlay.offsetHeight : rect.height;
  if (width <= 0 || height <= 0) return null;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = event.clientX - cx;
  const dy = event.clientY - cy;
  const rad = (rotationDeg * Math.PI) / 180;
  const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
  const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
  return { x: 0.5 + lx / width, y: 0.5 + ly / height };
}

function RotoOverlay({ store, layer }: { store: StoreApi<EditorState>; layer: StageLayer }) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const apply = useStore(store, (state) => state.apply);
  const t = useT();
  const [preview, setPreview] = useState<{ shape: number; points: RotoPoint[] } | null>(null);
  const dragRef = useRef<RotoDrag | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  if (project === null || selection === null || layer.clipId !== selection.clipId) return null;
  const track =
    project.tracks.find((candidate) => candidate.id === selection.trackId) ??
    project.tracks.find((candidate) => candidate.clips.some((clip) => clip.id === layer.clipId));
  const clip = track?.clips.find((candidate) => candidate.id === layer.clipId);
  if (track === undefined || clip === undefined || clip.text !== null || isNeutralRoto(clip.mask)) return null;
  const masks = clip.mask;
  const locked = track.locked;
  const at = Math.min(clip.duration, Math.max(0, layer.local));

  function liveClip() {
    const live = store.getState().project;
    return live?.tracks.flatMap((candidate) => candidate.clips).find((candidate) => candidate.id === layer.clipId);
  }

  function commit(shapeIndex: number, nextPoints: RotoPoint[]): void {
    const current = liveClip();
    if (current === undefined) return;
    const copy = nextPoints.map((point) => ({
      x: Math.round(Math.min(1, Math.max(0, point.x)) * 10000) / 10000,
      y: Math.round(Math.min(1, Math.max(0, point.y)) * 10000) / 10000,
    }));
    const next = current.mask.map((mask, index) => {
      if (index !== shapeIndex) return mask;
      if (mask.keyframes.length === 0) return { ...mask, points: copy };
      /* With keys on the shape the drag edits the pose at the playhead: replace or add a key. */
      const time = Math.round(Math.min(current.duration, Math.max(0, at)) * 1000) / 1000;
      const keys = mask.keyframes.map((key) => ({ ...key, points: key.points.map((point) => ({ ...point })) }));
      const existing = keys.findIndex((key) => Math.abs(key.at - time) <= 0.002);
      if (existing >= 0) keys[existing] = { ...keys[existing]!, at: time, points: copy };
      else {
        keys.push({ at: time, points: copy, ease: 'linear' });
        keys.sort((a, b) => a.at - b.at);
        for (let k = keys.length - 1; k > 0; k -= 1) {
          if (keys[k]!.at - keys[k - 1]!.at < 0.001) {
            if (keys[k]!.points === copy) keys.splice(k - 1, 1);
            else keys.splice(k, 1);
          }
        }
      }
      return { ...mask, keyframes: keys };
    });
    void apply([{ op: 'clip.update', args: { clipId: current.id, mask: next } }]);
  }

  function insertPoint(shapeIndex: number, afterIndex: number): void {
    if (locked) return;
    const current = liveClip();
    if (current === undefined) return;
    const next = current.mask.map((mask, index) => {
      if (index !== shapeIndex || mask.shape !== 'polygon' || mask.points.length >= MAX_ROTO_POINTS) return mask;
      const insert = (points: readonly RotoPoint[]): RotoPoint[] => {
        const a = points[afterIndex % points.length]!;
        const b = points[(afterIndex + 1) % points.length]!;
        const mid = {
          x: Math.round(((a.x + b.x) / 2) * 10000) / 10000,
          y: Math.round(((a.y + b.y) / 2) * 10000) / 10000,
        };
        const out = points.map((point) => ({ ...point }));
        out.splice(afterIndex + 1, 0, mid);
        return out;
      };
      return {
        ...mask,
        points: insert(mask.points),
        keyframes: mask.keyframes.map((key) => ({ ...key, points: insert(key.points) })),
      };
    });
    void apply([{ op: 'clip.update', args: { clipId: current.id, mask: next } }]);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, shapeIndex: number, pointIndex: number): void {
    event.stopPropagation();
    event.preventDefault();
    if (locked) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const mask = masks[shapeIndex]!;
    const points = rotoShapeAt(mask, at).points;
    const base = points.map((point) => ({ ...point }));
    dragRef.current = { shape: shapeIndex, point: pointIndex, base, current: base, moved: false };
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>): void {
    const drag = dragRef.current;
    const overlay = overlayRef.current;
    if (drag === null || overlay === null) return;
    event.stopPropagation();
    const mapped = rotoLocal(event, overlay, layer.rotation);
    if (mapped === null) return;
    const mask = masks[drag.shape];
    if (mask === undefined) return;
    const points = drag.base.map((point) => ({ ...point }));
    let x = clamp(mapped.x, 0, 1);
    let y = clamp(mapped.y, 0, 1);
    if (mask.shape !== 'polygon') {
      const other = points[1 - drag.point] ?? { x: 0.5, y: 0.5 };
      const side = other.x > 0.5 ? -1 : 1;
      const sideY = other.y > 0.5 ? -1 : 1;
      if (Math.abs(x - other.x) < ROTO_POINT_MIN_SIZE) x = clamp(other.x + side * ROTO_POINT_MIN_SIZE, 0, 1);
      if (Math.abs(y - other.y) < ROTO_POINT_MIN_SIZE) y = clamp(other.y + sideY * ROTO_POINT_MIN_SIZE, 0, 1);
    }
    points[drag.point] = { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
    drag.current = points;
    drag.moved = true;
    setPreview({ shape: drag.shape, points });
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>): void {
    event.stopPropagation();
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag !== null && drag.moved) commit(drag.shape, drag.current);
    setPreview(null);
  }

  function cancelDrag(): void {
    dragRef.current = null;
    setPreview(null);
  }

  const outline = masks.map((mask, index) => {
    const sample = rotoShapeAt(mask, at);
    const points = preview !== null && preview.shape === index ? preview.points : sample.points;
    const p0 = points[0] ?? { x: 0, y: 0 };
    const p1 = points[1] ?? p0;
    const active = dragRef.current?.shape === index || preview?.shape === index;
    const className = `stage__roto-shape${active ? ' is-active' : ''}`;
    if (mask.shape === 'rect') {
      return (
        <rect
          key={index}
          className={className}
          data-shape-index={index}
          x={Math.min(p0.x, p1.x)}
          y={Math.min(p0.y, p1.y)}
          width={Math.abs(p1.x - p0.x)}
          height={Math.abs(p1.y - p0.y)}
          vectorEffect="non-scaling-stroke"
        />
      );
    }
    if (mask.shape === 'ellipse') {
      return (
        <ellipse
          key={index}
          className={className}
          data-shape-index={index}
          cx={(p0.x + p1.x) / 2}
          cy={(p0.y + p1.y) / 2}
          rx={Math.abs(p1.x - p0.x) / 2}
          ry={Math.abs(p1.y - p0.y) / 2}
          vectorEffect="non-scaling-stroke"
        />
      );
    }
    return (
      <polygon
        key={index}
        className={className}
        data-shape-index={index}
        points={points.map((point) => `${point.x},${point.y}`).join(' ')}
        vectorEffect="non-scaling-stroke"
      />
    );
  });

  const handles = masks.flatMap((mask, index) => {
    const sample = rotoShapeAt(mask, at);
    const points = preview !== null && preview.shape === index ? preview.points : sample.points;
    const nodes = points.map((point, pointIndex) => (
      <button
        key={`p-${index}-${pointIndex}`}
        type="button"
        className={`stage__roto-point${mask.shape === 'polygon' ? '' : ' stage__roto-point--corner'}`}
        data-shape-index={index}
        data-point-index={pointIndex}
        data-shape-kind={mask.shape}
        data-shape-mode={mask.mode}
        aria-label={`${t('inspector.rotoPoint')} ${pointIndex + 1}`}
        style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
        disabled={locked}
        onPointerDown={(event) => startDrag(event, index, pointIndex)}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
      />
    ));
    if (mask.shape === 'polygon' && points.length < MAX_ROTO_POINTS) {
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length]!;
        nodes.push(
          <button
            key={`m-${index}-${i}`}
            type="button"
            className="stage__roto-mid"
            data-shape-index={index}
            data-mid-index={i}
            aria-label={t('inspector.rotoMidpoint')}
            style={{ left: `${((a.x + b.x) / 2) * 100}%`, top: `${((a.y + b.y) / 2) * 100}%` }}
            disabled={locked}
            onClick={() => insertPoint(index, i)}
            onPointerDown={(event) => event.stopPropagation()}
          />,
        );
      });
    }
    return nodes;
  });

  return (
    <div ref={overlayRef} className="stage__roto" data-testid="stage-roto">
      <svg className="stage__roto-outline" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {outline}
      </svg>
      {handles}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Scopes overlay: a small histogram, waveform or vectorscope computed from the stage frame.
 * ------------------------------------------------------------------------------------------- */

export type ScopeMode = 'off' | 'histogram' | 'waveform' | 'vectorscope';

const SCOPE_WIDTH = 160;
const SCOPE_HEIGHT = 96;

/* Draw the visible stage layers into a tiny RGB buffer for the scope to measure. */
function sampleStage(box: HTMLElement): { data: Uint8ClampedArray; width: number; height: number } | null {
  const rect = box.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || typeof document === 'undefined') return null;
  const width = 128;
  const height = Math.max(8, Math.round((width * rect.height) / rect.width));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    ctx = null;
  }
  if (ctx === null || typeof ctx.drawImage !== 'function') return null;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  const scaleX = width / rect.width;
  const scaleY = height / rect.height;
  for (const layer of Array.from(box.querySelectorAll<HTMLElement>('.stage__layer'))) {
    if (layer.style.visibility === 'hidden' || layer.style.display === 'none') continue;
    const opacity = Number(layer.style.opacity);
    if (Number.isFinite(opacity) && opacity <= 0.01) continue;
    ctx.globalAlpha = Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
    const keyed = layer.querySelector<HTMLCanvasElement>('canvas.stage__keyed');
    const media = layer.querySelector<HTMLVideoElement | HTMLImageElement | HTMLCanvasElement>(
      'video.stage__media, img.stage__media, canvas.stage__media',
    );
    const source: CanvasImageSource | null = keyed !== null && keyed.width > 0 ? keyed : media;
    if (source === null) continue;
    const mediaBox = media ?? keyed;
    if (mediaBox === null) continue;
    const mediaRect = mediaBox.getBoundingClientRect();
    if (mediaRect.width <= 0 || mediaRect.height <= 0) continue;
    /* object-fit: contain, so the picture sits centred in its box. */
    const naturalWidth = keyed !== null
      ? keyed.width
      : media instanceof HTMLVideoElement
        ? media.videoWidth || mediaRect.width
        : media instanceof HTMLCanvasElement
          ? media.width || mediaRect.width
          : (media as HTMLImageElement | null)?.naturalWidth || mediaRect.width;
    const naturalHeight = keyed !== null
      ? keyed.height
      : media instanceof HTMLVideoElement
        ? media.videoHeight || mediaRect.height
        : media instanceof HTMLCanvasElement
          ? media.height || mediaRect.height
          : (media as HTMLImageElement | null)?.naturalHeight || mediaRect.height;
    const scale = Math.min(mediaRect.width / naturalWidth, mediaRect.height / naturalHeight);
    const drawWidth = naturalWidth * scale;
    const drawHeight = naturalHeight * scale;
    const x = (mediaRect.left - rect.left) * scaleX + ((mediaRect.width - drawWidth) / 2) * scaleX;
    const y = (mediaRect.top - rect.top) * scaleY + ((mediaRect.height - drawHeight) / 2) * scaleY;
    try {
      ctx.drawImage(source, x, y, drawWidth * scaleX, drawHeight * scaleY);
    } catch {
      /* A video whose first frame has not decoded yet simply contributes nothing. */
    }
  }
  ctx.globalAlpha = 1;
  try {
    const frame = ctx.getImageData(0, 0, width, height);
    return { data: frame.data, width, height };
  } catch {
    return null;
  }
}

function drawScope(canvas: HTMLCanvasElement, mode: Exclude<ScopeMode, 'off'>, box: HTMLElement): void {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (ctx === null || typeof ctx.putImageData !== 'function') return;
  canvas.width = SCOPE_WIDTH;
  canvas.height = SCOPE_HEIGHT;
  ctx.fillStyle = 'rgba(8, 10, 12, 0.86)';
  ctx.fillRect(0, 0, SCOPE_WIDTH, SCOPE_HEIGHT);
  const sample = sampleStage(box);
  if (sample === null) return;
  const { data, width, height } = sample;

  if (mode === 'histogram') {
    const bins = 64;
    const red = new Float64Array(bins);
    const green = new Float64Array(bins);
    const blue = new Float64Array(bins);
    const luma = new Float64Array(bins);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      red[Math.min(bins - 1, (r * bins) >> 8)]! += 1;
      green[Math.min(bins - 1, (g * bins) >> 8)]! += 1;
      blue[Math.min(bins - 1, (b * bins) >> 8)]! += 1;
      luma[Math.min(bins - 1, (((r * 2126 + g * 7152 + b * 722) / 10000) * bins) >> 8)]! += 1;
    }
    let peak = 1;
    for (let i = 0; i < bins; i += 1) peak = Math.max(peak, red[i]!, green[i]!, blue[i]!, luma[i]!);
    const trace = (values: Float64Array, stroke: string, fill?: string): void => {
      ctx!.beginPath();
      ctx!.moveTo(0, SCOPE_HEIGHT);
      for (let i = 0; i < bins; i += 1) {
        const x = ((i + 0.5) / bins) * SCOPE_WIDTH;
        const y = SCOPE_HEIGHT - (Math.sqrt(values[i]! / peak) * (SCOPE_HEIGHT - 6));
        ctx!.lineTo(x, y);
      }
      ctx!.lineTo(SCOPE_WIDTH, SCOPE_HEIGHT);
      if (fill !== undefined) {
        ctx!.fillStyle = fill;
        ctx!.fill();
      }
      ctx!.strokeStyle = stroke;
      ctx!.lineWidth = 1.25;
      ctx!.stroke();
    };
    trace(luma, 'rgba(230, 230, 230, 0.85)', 'rgba(230, 230, 230, 0.12)');
    trace(red, 'rgba(255, 90, 90, 0.9)');
    trace(green, 'rgba(110, 230, 120, 0.9)');
    trace(blue, 'rgba(110, 150, 255, 0.9)');
    return;
  }

  const image = ctx.getImageData(0, 0, SCOPE_WIDTH, SCOPE_HEIGHT);
  const counts = new Float64Array(SCOPE_WIDTH * SCOPE_HEIGHT);
  if (mode === 'waveform') {
    for (let x = 0; x < width; x += 1) {
      const column = Math.min(SCOPE_WIDTH - 1, Math.floor((x / width) * SCOPE_WIDTH));
      for (let y = 0; y < height; y += 1) {
        const i = (y * width + x) * 4;
        const luma = (data[i]! * 0.2126 + data[i + 1]! * 0.7152 + data[i + 2]! * 0.0722) / 255;
        const row = Math.min(SCOPE_HEIGHT - 1, Math.round((1 - luma) * (SCOPE_HEIGHT - 1)));
        counts[row * SCOPE_WIDTH + column]! += 1;
      }
    }
  } else {
    /* Vectorscope: Cb/Cr placed in a circle, 75 % saturation at the edge. */
    const centreX = SCOPE_WIDTH / 2;
    const centreY = SCOPE_HEIGHT / 2;
    const radius = Math.min(SCOPE_WIDTH, SCOPE_HEIGHT) / 2 - 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]! / 255;
      const g = data[i + 1]! / 255;
      const b = data[i + 2]! / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cb = (b - luma) * 0.564;
      const cr = (r - luma) * 0.713;
      const x = Math.round(centreX + (cb / 0.5) * radius);
      const y = Math.round(centreY - (cr / 0.5) * radius);
      if (x < 0 || x >= SCOPE_WIDTH || y < 0 || y >= SCOPE_HEIGHT) continue;
      counts[y * SCOPE_WIDTH + x]! += 1;
    }
  }
  let peak = 1;
  for (let i = 0; i < counts.length; i += 1) peak = Math.max(peak, counts[i]!);
  for (let i = 0; i < counts.length; i += 1) {
    if (counts[i] === 0) continue;
    const strength = Math.sqrt(counts[i]! / peak);
    const index = i * 4;
    const isWaveform = mode === 'waveform';
    image.data[index] = isWaveform ? 120 + Math.round(110 * strength) : Math.round(90 + 165 * strength);
    image.data[index + 1] = isWaveform ? 220 : Math.round(180 + 70 * strength);
    image.data[index + 2] = isWaveform ? 150 : Math.round(120 + 120 * strength);
    image.data[index + 3] = Math.round(40 + 215 * strength);
  }
  ctx.putImageData(image, 0, 0);
  if (mode === 'vectorscope') {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(SCOPE_WIDTH / 2, SCOPE_HEIGHT / 2, Math.min(SCOPE_WIDTH, SCOPE_HEIGHT) / 2 - 4, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function ScopesCanvas({
  mode,
  box,
  signature,
  playing,
}: {
  mode: Exclude<ScopeMode, 'off'>;
  box: HTMLDivElement | null;
  signature: string;
  playing: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef(box);
  boxRef.current = box;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const signatureRef = useRef(signature);
  signatureRef.current = signature;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    if (typeof requestAnimationFrame !== 'function') return;
    let raf = 0;
    let previous = '';
    let last = 0;
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const mode = modeRef.current;
      const key = `${mode}|${signatureRef.current}`;
      /* Playing repaints about ten times a second; paused repaints when the frame or scope mode changes. */
      if (playingRef.current) {
        if (now - last < 100) return;
      } else if (key === previous) {
        return;
      }
      const target = boxRef.current;
      const canvas = canvasRef.current;
      if (target === null || canvas === null) return;
      previous = key;
      last = now;
      try {
        drawScope(canvas, modeRef.current, target);
      } catch {
        /* A frame that is not ready yet draws again on the next tick. */
        previous = '';
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="stage__scopes"
      data-testid="stage-scopes"
      data-mode={mode}
      aria-label={`${mode} scopes`}
    />
  );
}

export function Stage({
  store,
  dir,
  safeZones = false,
  grid = false,
  scopes = 'off',
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  safeZones?: boolean;
  grid?: boolean;
  scopes?: ScopeMode;
}) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const playing = useStore(store, (state) => state.playing);
  const apply = useStore(store, (state) => state.apply);
  const select = useStore(store, (state) => state.select);
  const selection = useStore(store, (state) => state.selection);
  const t = useT();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<Canvas>({ width: 0, height: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [cubeTick, setCubeTick] = useState(0);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const images = useRef(new Map<string, HTMLImageElement>());
  const shapes = useRef(new Map<string, HTMLCanvasElement>());
  const models = useRef(new Map<string, HTMLCanvasElement>());
  const particles = useRef(new Map<string, HTMLCanvasElement>());
  const waveforms = useRef(new Map<string, HTMLCanvasElement>());
  const audios = useRef(new Map<string, HTMLAudioElement>());

  /* Imported .cube LUTs for the stage's grade preview are fetched once per project and cached. */
  const lutKey = project === null ? '' : project.luts.map((lut) => `${lut.id}:${lut.sha256}`).join(',');
  useEffect(() => {
    if (dir === undefined || project === null || project.luts.length === 0) return;
    let cancelled = false;
    void (async () => {
      let added = false;
      for (const lut of project.luts) {
        const key = `${lut.id}:${lut.sha256}`;
        if (cubeCache.has(key)) continue;
        try {
          const response = await fetch(`api/projects/${encodeURIComponent(dir)}/luts/${encodeURIComponent(lut.id)}`);
          if (!response.ok) continue;
          cubeCache.set(key, parseCube(await response.text()));
          added = true;
        } catch {
          // A missing LUT simply previews without it; the rest of the grade still applies.
        }
      }
      if (added && !cancelled) setCubeTick((value) => value + 1);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lutKey tracks the lut list
  }, [dir, lutKey]);

  useEffect(() => {
    if (box === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect !== undefined) setMeasured({ width: rect.width, height: rect.height });
    });
    observer.observe(box);
    setMeasured({ width: box.clientWidth, height: box.clientHeight });
    return () => observer.disconnect();
  }, [box]);

  /* Bundled project fonts become @font-face rules, so a family not installed here still previews. */
  const fontKey = project === null ? '' : project.fonts.map((font) => `${font.id}:${font.sha256}:${font.axes.length}`).join(',');
  useEffect(() => {
    if (dir === undefined || project === null || project.fonts.length === 0) return;
    const style = document.createElement('style');
    style.dataset.xuemintFonts = '1';
    style.textContent = project.fonts
      .map((font) => {
        const format = font.path.toLowerCase().endsWith('.otf') ? 'opentype' : 'truetype';
        const url = `api/projects/${encodeURIComponent(dir)}/fonts/${font.id}`;
        /* A variable font declares its weight and width ranges so CSS can select any instance. */
        const ranges = font.axes.length > 0 ? 'font-weight:100 900;font-stretch:50% 200%;' : '';
        return `@font-face{font-family:${JSON.stringify(font.family)};src:url(${JSON.stringify(url)}) format(${JSON.stringify(format)});${ranges}font-display:block;}`;
      })
      .join('\n');
    document.head.appendChild(style);
    return () => style.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fontKey tracks the font list
  }, [dir, fontKey]);

  const canvas: Canvas =
    project === null
      ? { width: 0, height: 0 }
      : measured.width > 0 && measured.height > 0
        ? measured
        : { width: project.width, height: project.height };

  const fps = project?.fps ?? 30;
  const duration = project === null ? 0 : durationOf(project);
  /* Stopped on the film's last frame at the very end; the black beyond it helps nobody. */
  const at = project === null ? 0 : Math.min(playhead, Math.max(0, duration - 0.25 / fps));
  const model = useMemo(
    () =>
      project === null
        ? { layers: [], captions: [], adjustments: [], compCaptions: [], matteLayers: [], controllers: [] }
        : stageModel(project, at, canvas),
    [project, at, canvas.width, canvas.height],
  );
  /* Every picture clip keeps its element for the whole film: a cut must never mount a cold video,
     and a scrub back into an old clip must not pay for a new media pipeline either. Clips inside
     compositions keep their elements too, under `<compClipId>/<innerClipId>` ids. */
  const visuals = useMemo(() => (project === null ? [] : stageVisuals(project)), [project]);
  /* Layers draw in model order: a subject-reveal holds the outgoing cutout above the incoming
     clip, which sits after it in the model even though the outgoing clip comes first on the track.
     Model layers fill the slots of the visuals they replace, so hidden clips keep their place. */
  const orderedVisuals = useMemo(() => {
    const order = new Map(model.layers.map((layer, index) => [layer.clipId, index]));
    const slots: number[] = [];
    visuals.forEach((visual, index) => {
      if (order.has(visual.clipId)) slots.push(index);
    });
    const modelVisuals = visuals
      .filter((visual) => order.has(visual.clipId))
      .sort((a, b) => order.get(a.clipId)! - order.get(b.clipId)!);
    const result = [...visuals];
    slots.forEach((slot, index) => {
      result[slot] = modelVisuals[index]!;
    });
    return result;
  }, [visuals, model.layers]);
  const lastLayer = useRef(new Map<string, StageLayer>());

  useEffect(() => {
    if (project === null) return;
    const allLayers = [...model.layers, ...model.matteLayers];
    for (const layer of allLayers) lastLayer.current.set(layer.clipId, layer);
    const clips = new Map(project.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]));
    const compTiming = new Map(
      allLayers.flatMap((layer) => (layer.comp === undefined ? [] : [[layer.clipId, layer.comp] as const])),
    );
    const onStage = new Map(allLayers.map((layer) => [layer.clipId, layer]));
    for (const [clipId, video] of videos.current) {
      const clip = clips.get(clipId);
      const timing = compTiming.get(clipId);
      if (clip === undefined && timing === undefined) continue;
      const layer = onStage.get(clipId);
      if (layer === undefined) {
        /* Off screen: hold it warm at its entrance, so crossing a cut never waits on a decoder. */
        video.muted = true;
        if (!video.paused) video.pause();
        if (clip === undefined) continue;
        const entrance = Math.max(0, clip.in);
        const soon = clip.start + clip.duration > at && clip.start - at <= WARM;
        if (soon && !video.seeking && Math.abs(video.currentTime - entrance) > 0.04) {
          try {
            video.currentTime = entrance;
          } catch {
            // jsdom has no media pipeline; a missing seek is not a UI failure.
          }
        }
        continue;
      }
      /* A freeze layer holds the outgoing clip's last frame for the length of the cut. */
      const target = layer.frozen
        ? timing !== undefined
          ? timing.timeAt(at)
          : Math.max(clip!.in, clip!.in + sourceSpan(clip!) - 0.04)
        : timing !== undefined
          ? timing.timeAt(at)
          : sourceTimeAt(clip!, at);
      video.muted = !playing || layer.frozen;
      video.volume = Math.min(1, Math.max(0, layer.volume));
      /* A speed ramp changes the rate frame by frame; the target time follows the same curve. */
      video.playbackRate = playbackRateAt(timing !== undefined ? timing.rateAt(at) : speedAt(clip!, at));
      try {
        syncTo(video, target, layer.frozen || !playing || Math.abs(video.currentTime - target) > DRIFT, playing);
        if (playing && !layer.frozen) void Promise.resolve(video.play()).catch(() => undefined);
        else if (!video.paused) video.pause();
      } catch {
        // jsdom has no media pipeline; a missing play() is not a UI failure.
      }
    }
  }, [model, playing, project, at]);

  useEffect(() => {
    if (project === null) return;
    const active = new Set<string>();
    for (const sound of stageAudio(project)) {
      const element = audios.current.get(sound.clipId);
      if (element === undefined) continue;
      if (at < sound.start || at >= sound.start + sound.duration) {
        /* The same warm hand-off for the ear. */
        const entrance = Math.max(0, sound.in);
        const soon = sound.start + sound.duration > at && sound.start - at <= WARM;
        if (soon && !element.seeking && Math.abs(element.currentTime - entrance) > 0.04) {
          try {
            element.currentTime = entrance;
          } catch {
            // jsdom has no media pipeline; a missing seek is not a UI failure.
          }
        }
        continue;
      }
      active.add(sound.clipId);
      const target = audioTimeAt(sound, at);
      element.volume = Math.min(1, Math.max(0, audioVolumeAt(sound, at, project)));
      element.playbackRate = audioRateAt(sound, at);
      if ('preservesPitch' in element) element.preservesPitch = true;
      syncTo(element, target, !playing || Math.abs(element.currentTime - target) > 0.15, playing);
      if (playing) void element.play().catch(() => undefined);
      else if (!element.paused) element.pause();
    }
    for (const [clipId, element] of audios.current) {
      if (!active.has(clipId) && !element.paused) element.pause();
    }
  }, [at, playing, project]);

  if (project === null) return null;
  const sounds = stageAudio(project);
  /* Pixelate masks share one SVG filter per block size (in stage pixels). */
  const pixelBlocks = new Set<number>();
  for (const layer of model.layers) {
    for (const mask of layer.masks ?? []) {
      if (mask.mode === 'pixelate') pixelBlocks.add(Math.max(2, Math.round(maskEffectPx(mask.strength, layer.width))));
    }
  }

  function source(assetId: string): string {
    return dir === undefined ? `media/${assetId}` : `api/projects/${encodeURIComponent(dir)}/media/${assetId}`;
  }

  function spriteSrcFor(layer: StageLayer): string | undefined {
    const sprite = layer.particles?.sprite;
    if (sprite === null || sprite === undefined) return undefined;
    const asset = project!.assets.find((candidate) => candidate.id === sprite);
    return asset?.kind === 'image' ? source(asset.id) : undefined;
  }

  function trackOfClip(clipId: string): Track | undefined {
    const tracks = [...project!.tracks, ...(project!.compositions ?? []).flatMap((comp) => comp.tracks)];
    return tracks.find((candidate) => candidate.clips.some((clip) => clip.id === clipId));
  }

  function positionCaption(clipId: string, x: number, y: number): void {
    const current = store.getState().project;
    if (current === null) return;
    const tracks = [...current.tracks, ...(current.compositions ?? []).flatMap((comp) => comp.tracks)];
    const clip = tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId);
    if (clip === undefined || clip.text === null) return;
    void apply([{ op: 'clip.setText', args: { clipId, value: clip.text.value, x, y } }]);
  }

  function transformCaption(clipId: string, scale: number, rotation: number): void {
    void apply([{ op: 'clip.update', args: { clipId, scale, rotation } }]);
  }

  function down(event: PointerEvent<HTMLDivElement>, layer: StageLayer): void {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (layer.compClipId !== undefined) {
      const track = trackOfClip(layer.compClipId);
      if (track !== undefined) select(track.id, layer.compClipId);
      return;
    }
    const track = trackOfClip(layer.clipId);
    if (track !== undefined) select(track.id, layer.clipId);
    setDrag({
      clipId: layer.clipId,
      left: layer.left,
      top: layer.top,
      width: layer.width,
      height: layer.height,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
    });
  }

  /* Null object controllers drag like layers: the box is centred on the null's world centre. */
  function downController(event: PointerEvent<HTMLDivElement>, controller: StageController): void {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const track = trackOfClip(controller.clipId);
    if (track !== undefined) select(track.id, controller.clipId);
    setDrag({
      clipId: controller.clipId,
      left: controller.left,
      top: controller.top,
      width: controller.width,
      height: controller.height,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
    });
  }

  function move(event: PointerEvent<HTMLDivElement>): void {
    const x = event.clientX;
    const y = event.clientY;
    const lockAxis = event.shiftKey;
    setDrag((current) => {
      if (current === null) return current;
      let dx = x - current.startX;
      let dy = y - current.startY;
      if (lockAxis) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      return { ...current, dx, dy };
    });
  }

  function up(event: PointerEvent<HTMLDivElement>): void {
    if (drag === null) return;
    if (Math.abs(drag.dx) < 4 && Math.abs(drag.dy) < 4) {
      setDrag(null);
      return;
    }
    /* x/y place the clip's centre on the canvas, so the drop point is where the centre lands. */
    let x = clamp((drag.left + drag.width / 2 + drag.dx) / canvas.width, 0, 1);
    let y = clamp((drag.top + drag.height / 2 + drag.dy) / canvas.height, 0, 1);
    if (!event.altKey) {
      if (Math.abs(x - 0.5) * canvas.width < 8) x = 0.5;
      if (Math.abs(y - 0.5) * canvas.height < 8) y = 0.5;
    }
    setDrag(null);
    void apply([{ op: 'clip.update', args: { clipId: drag.clipId, x, y } }]);
  }

  function renderVisual({ clipId, assetId, kind }: { clipId: string; assetId: string; kind: 'video' | 'image' | 'shape' | 'model' | 'particles' | 'waveform'; aboveText: boolean }) {
          const shown = model.layers.find((candidate) => candidate.clipId === clipId);
          const layer = shown ?? lastLayer.current.get(clipId);
          const offset = drag?.clipId === clipId ? drag : null;
          const hidden = shown === undefined ? { visibility: 'hidden' as const } : null;
          return (
            <div
              key={clipId}
              className="stage__layer"
              data-clip-id={clipId}
              data-frozen={layer?.frozen || undefined}
              style={
                layer === undefined
                  ? { visibility: 'hidden' }
                  : {
                      left: layer.left + (offset?.dx ?? 0),
                      top: layer.top + (offset?.dy ?? 0),
                      width: layer.width,
                      height: layer.height,
                      opacity: layer.opacity,
                      mixBlendMode: layer.blendCss === 'normal' ? undefined : (layer.blendCss as React.CSSProperties['mixBlendMode']),
                      clipPath: layer.transition?.clipPath,
                      transform:
                        layer.scene3d !== null
                          ? `translate(${layer.transition?.slide ?? 0}px, ${layer.transition?.slideY ?? 0}px) ${matrix3dCss(layer.scene3d.matrix)}`
                          : `translate(${layer.transition?.slide ?? 0}px, ${layer.transition?.slideY ?? 0}px) scale(${layer.transition?.scaleX ?? 1}, ${layer.transition?.scaleY ?? 1}) rotate(${layer.rotation}deg)${layer.skew === 0 ? '' : ` skewX(${layer.skew.toFixed(3)}deg)`}`,
                      transformOrigin: layer.scene3d !== null ? '0 0' : undefined,
                      filter:
                        layer.scene3d !== null && layer.scene3d.blur >= 0.5
                          ? `blur(${(layer.scene3d.blur / 2).toFixed(2)}px)`
                          : undefined,
                      cursor: 'grab',
                      overflow: layer.edgeFill !== null ? 'visible' : undefined,
                      ...hidden,
                    }
              }
              {...(shown === undefined
                ? {}
                : shown.compClipId !== undefined
                  ? {
                      onPointerDown: (event: PointerEvent<HTMLDivElement>) => down(event, shown),
                    }
                  : {
                      onPointerDown: (event: PointerEvent<HTMLDivElement>) => down(event, shown),
                      onPointerMove: move,
                      onPointerUp: up,
                      onPointerCancel: () => setDrag(null),
                    })}
            >
              {layer !== undefined && layer.edgeFill !== null ? (
                <EdgeFillCanvas
                  source={() =>
                    kind === 'video'
                      ? videos.current.get(clipId)
                      : kind === 'shape'
                        ? shapes.current.get(clipId)
                        : kind === 'model'
                          ? models.current.get(clipId)
                          : kind === 'waveform'
                            ? waveforms.current.get(clipId)
                            : kind === 'particles'
                              ? particles.current.get(clipId)
                              : images.current.get(clipId)
                  }
                  layer={layer}
                />
              ) : null}
              <div
                className="stage__visual"
                style={
                  layer === undefined
                    ? undefined
                    : {
                        left: layer.visual.left,
                        top: layer.visual.top,
                        width: layer.visual.width,
                        height: layer.visual.height,
                        clipPath: cropPath(layer.crop),
                        transform: layer.vfx?.transform ?? undefined,
                      }
                }
              >
                {kind === 'shape' ? (
                  layer !== undefined ? (
                    <ShapeCanvas
                      layer={layer}
                      register={(element) => {
                        if (element === null) shapes.current.delete(clipId);
                        else shapes.current.set(clipId, element);
                      }}
                    />
                  ) : null
                ) : kind === 'model' ? (
                  layer !== undefined ? (
                    <ModelCanvas
                      layer={layer}
                      src={source(assetId)}
                      register={(element) => {
                        if (element === null) models.current.delete(clipId);
                        else models.current.set(clipId, element);
                      }}
                    />
                  ) : null
                ) : kind === 'waveform' ? (
                  layer !== undefined ? (
                    <WaveformCanvas
                      layer={layer}
                      project={project!}
                      register={(element) => {
                        if (element === null) waveforms.current.delete(clipId);
                        else waveforms.current.set(clipId, element);
                      }}
                    />
                  ) : null
                ) : kind === 'particles' ? (
                  layer !== undefined ? (
                    <ParticleCanvas
                      layer={layer}
                      spriteSrc={spriteSrcFor(layer)}
                      register={(element) => {
                        if (element === null) particles.current.delete(clipId);
                        else particles.current.set(clipId, element);
                      }}
                    />
                  ) : null
                ) : kind === 'video' ? (
                  <video
                    data-testid="stage-video"
                    ref={(element) => {
                      if (element === null) videos.current.delete(clipId);
                      else videos.current.set(clipId, element);
                    }}
                    src={source(assetId)}
                    preload="auto"
                    playsInline
                    muted
                    draggable={false}
                    className="stage__media"
                    style={
                      layer === undefined
                        ? undefined
                        : !layer.needsCanvas
                          ? flipStyle(layer)
                          : { ...flipStyle(layer), visibility: 'hidden' }
                    }
                  />
                ) : (
                  <img
                    data-testid="stage-image"
                    ref={(element) => {
                      if (element === null) images.current.delete(clipId);
                      else images.current.set(clipId, element);
                    }}
                    src={source(assetId)}
                    alt=""
                    draggable={false}
                    className="stage__media"
                    style={
                      layer === undefined
                        ? undefined
                        : !layer.needsCanvas
                          ? flipStyle(layer)
                          : { ...flipStyle(layer), visibility: 'hidden' }
                    }
                  />
                )}
                {layer !== undefined && layer.needsCanvas && shown !== undefined ? (
                  <GradeCanvas
                    source={() =>
                      kind === 'video'
                        ? videos.current.get(clipId)
                        : kind === 'shape'
                          ? shapes.current.get(clipId)
                          : kind === 'model'
                            ? models.current.get(clipId)
                            : kind === 'waveform'
                              ? waveforms.current.get(clipId)
                              : kind === 'particles'
                                ? particles.current.get(clipId)
                                : images.current.get(clipId)
                    }
                    layer={layer}
                    project={project}
                    cubeTick={cubeTick}
                    mediaFor={(id) => videos.current.get(id) ?? images.current.get(id) ?? shapes.current.get(id) ?? models.current.get(id) ?? waveforms.current.get(id) ?? particles.current.get(id)}
                    stageCanvas={canvas}
                  />
                ) : null}
                {layer !== undefined && layer.vfx?.tint != null ? (
                  <span
                    className="stage__tint stage__vfx-tint"
                    aria-hidden="true"
                    style={{
                      background: layer.vfx.tint,
                      opacity: layer.vfx.tintOpacity,
                      mixBlendMode: layer.vfx.tintBlend as React.CSSProperties['mixBlendMode'],
                    }}
                  />
                ) : null}
                {layer !== undefined && layer.vfx?.scanlines ? (
                  <span className="stage__vfx-scanlines" aria-hidden="true" />
                ) : null}
                {layer !== undefined && (layer.vfx?.vignette ?? 0) > 0 ? (
                  <span
                    className="stage__vfx-vignette"
                    aria-hidden="true"
                    style={{ opacity: layer.vfx!.vignette }}
                  />
                ) : null}
                {layer !== undefined && (layer.vfx?.letterbox ?? 0) > 0 ? (
                  <>
                    <span
                      className="stage__vfx-bar stage__vfx-bar--top"
                      aria-hidden="true"
                      style={{ height: `${layer.vfx!.letterbox * 100}%` }}
                    />
                    <span
                      className="stage__vfx-bar stage__vfx-bar--bottom"
                      aria-hidden="true"
                      style={{ height: `${layer.vfx!.letterbox * 100}%` }}
                    />
                  </>
                ) : null}
                {layer !== undefined && layer.tint !== null ? (
                  <span
                    className="stage__tint"
                    aria-hidden="true"
                    style={{ background: layer.tint, opacity: layer.tintOpacity }}
                  />
                ) : null}
              </div>
              {layer !== undefined && layer.scene3d !== null && layer.scene3d.lights.length > 0 ? (
                <div
                  className="stage__lights"
                  aria-hidden="true"
                  data-testid="stage-lights"
                  style={{ background: lightsBackground(layer.scene3d.lights) }}
                />
              ) : null}
              {layer !== undefined && !isNeutralMasks(layer.masks) ? (
                <div className="stage__masks" aria-hidden="true" data-testid="stage-masks">
                  {layer.masks.map((mask, index) => {
                    const px = maskEffectPx(mask.strength, layer.width);
                    const block = Math.max(2, Math.round(px));
                    const style: React.CSSProperties = {
                      left: `${mask.x * 100}%`,
                      top: `${mask.y * 100}%`,
                      width: `${mask.width * 100}%`,
                      height: `${mask.height * 100}%`,
                    };
                    if (mask.mode === 'paint') {
                      style.background = mask.color;
                    } else if (mask.mode === 'blur') {
                      const value = `blur(${Math.max(0.2, px / 2)}px)`;
                      style.backdropFilter = value;
                      style.WebkitBackdropFilter = value;
                    } else {
                      const value = `url(#xuemint-pixelate-${block})`;
                      style.backdropFilter = value;
                      style.WebkitBackdropFilter = value;
                    }
                    return (
                      <span
                        key={index}
                        className={`stage__mask stage__mask--${mask.mode}`}
                        data-mask-mode={mask.mode}
                        data-mask-index={index}
                        style={style}
                      />
                    );
                  })}
                </div>
              ) : null}
              {layer !== undefined && !isNeutralBars(layer.bars) ? (
                <div
                  className="stage__bars"
                  aria-hidden="true"
                  data-testid="stage-bars"
                  data-color={layer.bars.color}
                  style={{ '--bar-color': layer.bars.color } as React.CSSProperties}
                >
                  {layer.bars.top > 0 ? (
                    <span data-edge="top" style={{ top: 0, left: 0, right: 0, height: `${layer.bars.top * 100}%` }} />
                  ) : null}
                  {layer.bars.bottom > 0 ? (
                    <span
                      data-edge="bottom"
                      style={{ bottom: 0, left: 0, right: 0, height: `${layer.bars.bottom * 100}%` }}
                    />
                  ) : null}
                  {layer.bars.left > 0 ? (
                    <span data-edge="left" style={{ top: 0, bottom: 0, left: 0, width: `${layer.bars.left * 100}%` }} />
                  ) : null}
                  {layer.bars.right > 0 ? (
                    <span
                      data-edge="right"
                      style={{ top: 0, bottom: 0, right: 0, width: `${layer.bars.right * 100}%` }}
                    />
                  ) : null}
                </div>
              ) : null}
              {layer !== undefined && selection?.clipId === clipId ? <RotoOverlay store={store} layer={layer} /> : null}
            </div>
          );
  }

  /* An adjustment layer has no picture of its own: the CSS filter half is folded into the layers
     it grades, and the overlay half (tint, scanlines, vignette, letterbox) rides above them. */
  function renderAdjustment(adjustment: StageAdjustment) {
    const vfx = adjustment.vfx;
    return (
      <div
        key={`adjust-${adjustment.clipId}`}
        className="stage__adjust"
        data-testid="stage-adjustment"
        data-adjustment-id={adjustment.clipId}
        data-needs-canvas={adjustment.needsCanvas || undefined}
        aria-hidden="true"
      >
        {vfx?.tint != null ? (
          <span
            className="stage__tint stage__vfx-tint"
            style={{
              background: vfx.tint,
              opacity: vfx.tintOpacity,
              mixBlendMode: vfx.tintBlend as React.CSSProperties['mixBlendMode'],
            }}
          />
        ) : null}
        {vfx?.scanlines ? <span className="stage__vfx-scanlines" /> : null}
        {(vfx?.vignette ?? 0) > 0 ? (
          <span className="stage__vfx-vignette" style={{ opacity: vfx!.vignette }} />
        ) : null}
        {(vfx?.letterbox ?? 0) > 0 ? (
          <>
            <span
              className="stage__vfx-bar stage__vfx-bar--top"
              style={{ height: `${vfx!.letterbox * 100}%` }}
            />
            <span
              className="stage__vfx-bar stage__vfx-bar--bottom"
              style={{ height: `${vfx!.letterbox * 100}%` }}
            />
          </>
        ) : null}
        {adjustment.tint !== null ? (
          <span className="stage__tint" style={{ background: adjustment.tint, opacity: adjustment.tintOpacity }} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="stage" role="region" aria-label={t('stage.aria')} data-automation-id="stage">
      <div
        ref={setBox}
        className={`stage__canvas stage__canvas--${project.width >= project.height ? 'wide' : 'tall'}${project.transparentBackground ? ' stage__canvas--transparent' : ''}`}
        style={{
          aspectRatio: `${project.width} / ${project.height}`,
          ...(project.transparentBackground ? {} : { background: project.background }),
          '--stage-w': project.width,
          '--stage-h': project.height,
        } as React.CSSProperties}
      >
        {pixelBlocks.size > 0 ? (
          <svg className="stage__filters" aria-hidden="true" width={0} height={0}>
            {[...pixelBlocks].map((block) => {
              const radius = Math.max(1, block / 2);
              return (
                <filter key={block} id={`xuemint-pixelate-${block}`} x="0" y="0" width="100%" height="100%">
                  <feFlood x={radius} y={radius} width="1" height="1" />
                  <feComposite width={block} height={block} />
                  <feTile result="tiles" />
                  <feComposite in="SourceGraphic" in2="tiles" operator="in" />
                  <feMorphology operator="dilate" radius={radius} />
                </filter>
              );
            })}
          </svg>
        ) : null}
        {grid ? <div className="stage__grid" aria-hidden="true" /> : null}
        {orderedVisuals.filter((visual) => !visual.aboveText).map(renderVisual)}
        {model.adjustments.filter((adjustment) => !adjustment.aboveText).map(renderAdjustment)}
        {model.compCaptions.map((group, index) => (
          <div
            key={`comp-captions-${group.compClipId}-${index}`}
            className="stage__comp-captions"
            data-testid="stage-comp-captions"
            data-comp-clip={group.compClipId}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: group.box.left,
              top: group.box.top,
              width: group.box.width,
              height: group.box.height,
              opacity: group.box.opacity,
              transform: `rotate(${group.box.rotation}deg)`,
              clipPath: group.box.clipPath,
              pointerEvents: 'none',
            }}
          >
            <CaptionLayer cues={group.cues} project={project} width={group.box.width} height={group.box.height} />
          </div>
        ))}
        <CaptionLayer
          cues={model.captions}
          project={project}
          width={canvas.width}
          height={canvas.height}
          selectedClipId={selection?.clipId ?? null}
          onSelect={(trackId, clipId) => select(trackId, clipId)}
          onPosition={positionCaption}
          onTransform={transformCaption}
        />
        {orderedVisuals.filter((visual) => visual.aboveText).map(renderVisual)}
        {model.adjustments.filter((adjustment) => adjustment.aboveText).map(renderAdjustment)}
        {model.controllers.map((controller) => {
          const offset = drag?.clipId === controller.clipId ? drag : null;
          return (
            <div
              key={`controller-${controller.clipId}`}
              className={`stage__controller${selection?.clipId === controller.clipId ? ' stage__controller--selected' : ''}`}
              data-testid="stage-controller"
              data-clip-id={controller.clipId}
              style={{
                left: controller.left + (offset?.dx ?? 0),
                top: controller.top + (offset?.dy ?? 0),
                width: controller.width,
                height: controller.height,
                transform: `rotate(${controller.rotation}deg)`,
              }}
              onPointerDown={(event) => downController(event, controller)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => setDrag(null)}
            >
              <span className="stage__controller-cross" aria-hidden="true" />
            </div>
          );
        })}
        {safeZones ? (
          <div className="stage__safe" aria-hidden="true">
            <span className="stage__safe--action" />
            <span className="stage__safe--title" />
          </div>
        ) : null}
        {scopes !== 'off' ? (
          <ScopesCanvas
            mode={scopes}
            box={box}
            signature={`${at}|${model.layers.map((layer) => `${layer.clipId}:${layer.opacity}:${layer.filter ?? ''}:${layer.canvasFilter ?? ''}:${JSON.stringify(layer.adjustments)}:${JSON.stringify(layer.matte)}`).join(',')}|${model.adjustments.map((adjustment) => adjustment.clipId).join(',')}|${cubeTick}`}
            playing={playing}
          />
        ) : null}
      </div>
      <div className="stage__sounds" aria-hidden="true">
        {sounds.map((sound) => (
          <audio
            key={sound.clipId}
            data-testid="stage-audio"
            data-clip-id={sound.clipId}
            ref={(element) => {
              if (element === null) audios.current.delete(sound.clipId);
              else audios.current.set(sound.clipId, element);
            }}
            src={source(sound.assetId)}
            preload="auto"
          />
        ))}
      </div>
    </div>
  );
}
