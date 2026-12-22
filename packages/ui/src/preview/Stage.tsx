import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { applyInvertRgba, applySelectiveRgba, durationOf, isNeutralBars } from '@xuemint/schema';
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
  type StageLayer,
} from './model.js';
import { CaptionLayer } from './CaptionLayer.js';

type Canvas = { width: number; height: number };
type Drag = { layer: StageLayer; startX: number; startY: number; dx: number; dy: number };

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

/* A canvas already has the grade baked into its pixels, so only the flip is CSS. */
function flipOnly(layer: StageLayer): { transform?: string } | undefined {
  if (!layer.flipH && !layer.flipV) return undefined;
  return { transform: `scale(${layer.flipH ? -1 : 1}, ${layer.flipV ? -1 : 1})` };
}

type Picture = HTMLVideoElement | HTMLImageElement;

/* The keyed copy never needs more pixels than this; the stage is a monitor, not an export. */
const KEY_MAX_WIDTH = 960;

/**
 * Paint one keyed frame: the source fitted into the clip's box with its CSS grade, then the
 * selective colour key and invert as pixel maths from @xuemint/schema — the same numbers the
 * renderer's `geq`/`lutrgb` chain computes, so what the stage shows is what the export writes.
 */
function paintKeyed(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, source: Picture, layer: StageLayer): void {
  const sourceWidth = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sourceHeight = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (sourceWidth === 0 || sourceHeight === 0) return;
  const aspect = layer.visual.width > 0 && layer.visual.height > 0 ? layer.visual.width / layer.visual.height : 16 / 9;
  const outWidth = aspect >= 1 ? KEY_MAX_WIDTH : Math.max(2, Math.round(KEY_MAX_WIDTH * aspect));
  const outHeight = aspect >= 1 ? Math.max(2, Math.round(KEY_MAX_WIDTH / aspect)) : KEY_MAX_WIDTH;
  if (canvas.width !== outWidth || canvas.height !== outHeight) {
    canvas.width = outWidth;
    canvas.height = outHeight;
  }
  /* object-fit: contain, then the grade — before the key, exactly like the render filter order. */
  const fit = Math.min(outWidth / sourceWidth, outHeight / sourceHeight);
  const drawWidth = sourceWidth * fit;
  const drawHeight = sourceHeight * fit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outWidth, outHeight);
  ctx.filter = layer.filter ?? 'none';
  ctx.drawImage(source, (outWidth - drawWidth) / 2, (outHeight - drawHeight) / 2, drawWidth, drawHeight);
  ctx.filter = 'none';
  ctx.restore();
  const frame = ctx.getImageData(0, 0, outWidth, outHeight);
  applySelectiveRgba(frame.data, outWidth, outHeight, layer.selective);
  applyInvertRgba(frame.data, layer.invert);
  ctx.putImageData(frame, 0, 0);
}

/**
 * A media element cannot run the chroma-distance key, so a keyed clip keeps its element playing
 * (hidden) for sync and sound and draws its picture here instead, repainted as frames arrive.
 */
function ColourKeyCanvas({ source, layer }: { source: () => Picture | undefined; layer: StageLayer }) {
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
      const current = layerRef.current;
      const video = media instanceof HTMLVideoElement ? media : null;
      const busy = video !== null && (!video.paused || video.seeking);
      const signature = `${current.filter ?? ''}|${current.invert}|${JSON.stringify(current.selective)}|${video === null ? 0 : video.currentTime}`;
      /* Paused video and still images repaint only when a seek lands or the key changes. */
      if (!busy && signature === previous) return;
      previous = signature;
      try {
        paintKeyed(ctx, canvas, media, current);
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

export function Stage({
  store,
  dir,
  safeZones = false,
  grid = false,
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  safeZones?: boolean;
  grid?: boolean;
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
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const images = useRef(new Map<string, HTMLImageElement>());
  const audios = useRef(new Map<string, HTMLAudioElement>());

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
  const fontKey = project === null ? '' : project.fonts.map((font) => `${font.id}:${font.sha256}`).join(',');
  useEffect(() => {
    if (dir === undefined || project === null || project.fonts.length === 0) return;
    const style = document.createElement('style');
    style.dataset.xuemintFonts = '1';
    style.textContent = project.fonts
      .map((font) => {
        const format = font.path.toLowerCase().endsWith('.otf') ? 'opentype' : 'truetype';
        const url = `api/projects/${encodeURIComponent(dir)}/fonts/${font.id}`;
        return `@font-face{font-family:${JSON.stringify(font.family)};src:url(${JSON.stringify(url)}) format(${JSON.stringify(format)});font-display:block;}`;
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
    () => (project === null ? { layers: [], captions: [] } : stageModel(project, at, canvas)),
    [project, at, canvas.width, canvas.height],
  );
  /* Every picture clip keeps its element for the whole film: a cut must never mount a cold video,
     and a scrub back into an old clip must not pay for a new media pipeline either. */
  const visuals = useMemo(() => {
    if (project === null) return [];
    const list: { clipId: string; assetId: string; kind: 'video' | 'image'; aboveText: boolean }[] = [];
    for (const track of project.tracks) {
      if (track.kind !== 'video') continue;
      for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
        if (clip.text !== null) continue;
        const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
        if (asset === undefined || (asset.kind !== 'video' && asset.kind !== 'image')) continue;
        list.push({ clipId: clip.id, assetId: asset.id, kind: asset.kind, aboveText: clip.aboveText });
      }
    }
    return list;
  }, [project]);
  const lastLayer = useRef(new Map<string, StageLayer>());

  useEffect(() => {
    if (project === null) return;
    for (const layer of model.layers) lastLayer.current.set(layer.clipId, layer);
    const clips = new Map(project.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]));
    const onStage = new Map(model.layers.map((layer) => [layer.clipId, layer]));
    for (const [clipId, video] of videos.current) {
      const clip = clips.get(clipId);
      if (clip === undefined) continue;
      const layer = onStage.get(clipId);
      if (layer === undefined) {
        /* Off screen: hold it warm at its entrance, so crossing a cut never waits on a decoder. */
        video.muted = true;
        if (!video.paused) video.pause();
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
        ? Math.max(clip.in, clip.in + sourceSpan(clip) - 0.04)
        : sourceTimeAt(clip, at);
      video.muted = !playing || layer.frozen;
      video.volume = Math.min(1, Math.max(0, layer.volume));
      /* A speed ramp changes the rate frame by frame; the target time follows the same curve. */
      video.playbackRate = playbackRateAt(speedAt(clip, at));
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
      element.volume = Math.min(1, Math.max(0, audioVolumeAt(sound, at)));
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

  function source(assetId: string): string {
    return dir === undefined ? `media/${assetId}` : `api/projects/${encodeURIComponent(dir)}/media/${assetId}`;
  }

  function positionCaption(clipId: string, x: number, y: number): void {
    const current = store.getState().project;
    const clip = current?.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId);
    if (clip === undefined || clip.text === null) return;
    void apply([{ op: 'clip.setText', args: { clipId, value: clip.text.value, x, y } }]);
  }

  function transformCaption(clipId: string, scale: number, rotation: number): void {
    void apply([{ op: 'clip.update', args: { clipId, scale, rotation } }]);
  }

  function down(event: PointerEvent<HTMLDivElement>, layer: StageLayer): void {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const track = project!.tracks.find((candidate) => candidate.clips.some((clip) => clip.id === layer.clipId));
    if (track !== undefined) select(track.id, layer.clipId);
    setDrag({ layer, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 });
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
    const layer = drag.layer;
    if (Math.abs(drag.dx) < 4 && Math.abs(drag.dy) < 4) {
      setDrag(null);
      return;
    }
    /* x/y place the clip's centre on the canvas, so the drop point is where the centre lands. */
    let x = clamp((layer.left + layer.width / 2 + drag.dx) / canvas.width, 0, 1);
    let y = clamp((layer.top + layer.height / 2 + drag.dy) / canvas.height, 0, 1);
    if (!event.altKey) {
      if (Math.abs(x - 0.5) * canvas.width < 8) x = 0.5;
      if (Math.abs(y - 0.5) * canvas.height < 8) y = 0.5;
    }
    setDrag(null);
    void apply([{ op: 'clip.update', args: { clipId: layer.clipId, x, y } }]);
  }

  function renderVisual({ clipId, assetId, kind }: { clipId: string; assetId: string; kind: 'video' | 'image'; aboveText: boolean }) {
          const shown = model.layers.find((candidate) => candidate.clipId === clipId);
          const layer = shown ?? lastLayer.current.get(clipId);
          const offset = drag?.layer.clipId === clipId ? drag : null;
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
                      transform: `translateX(${layer.transition?.slide ?? 0}px) rotate(${layer.rotation}deg)`,
                      cursor: 'grab',
                      ...hidden,
                    }
              }
              {...(shown === undefined
                ? {}
                : {
                    onPointerDown: (event: PointerEvent<HTMLDivElement>) => down(event, shown),
                    onPointerMove: move,
                    onPointerUp: up,
                    onPointerCancel: () => setDrag(null),
                  })}
            >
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
                      }
                }
              >
                {kind === 'video' ? (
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
                        : layer.selective === null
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
                        : layer.selective === null
                          ? flipStyle(layer)
                          : { ...flipStyle(layer), visibility: 'hidden' }
                    }
                  />
                )}
                {layer !== undefined && layer.selective !== null ? (
                  <ColourKeyCanvas
                    source={() => (kind === 'video' ? videos.current.get(clipId) : images.current.get(clipId))}
                    layer={layer}
                  />
                ) : null}
                {layer !== undefined && layer.tint !== null ? (
                  <span
                    className="stage__tint"
                    aria-hidden="true"
                    style={{ background: layer.tint, opacity: layer.tintOpacity }}
                  />
                ) : null}
              </div>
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
            </div>
          );
  }

  return (
    <div className="stage" role="region" aria-label={t('stage.aria')}>
      <div
        ref={setBox}
        className={`stage__canvas stage__canvas--${project.width >= project.height ? 'wide' : 'tall'}`}
        style={{
          aspectRatio: `${project.width} / ${project.height}`,
          background: project.background,
          '--stage-w': project.width,
          '--stage-h': project.height,
        } as React.CSSProperties}
      >
        {grid ? <div className="stage__grid" aria-hidden="true" /> : null}
        {visuals.filter((visual) => !visual.aboveText).map(renderVisual)}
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
        {visuals.filter((visual) => visual.aboveText).map(renderVisual)}
        {safeZones ? (
          <div className="stage__safe" aria-hidden="true">
            <span className="stage__safe--action" />
            <span className="stage__safe--title" />
          </div>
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
