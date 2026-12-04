import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { stageAudio, stageModel, type StageLayer } from './model.js';
import { CaptionLayer } from './CaptionLayer.js';

type Canvas = { width: number; height: number };
type Drag = { layer: StageLayer; startX: number; startY: number; dx: number; dy: number };

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/* How far a playing element may drift before it is corrected. */
const DRIFT = 0.1;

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
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<Canvas>({ width: 0, height: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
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

  const canvas: Canvas =
    project === null
      ? { width: 0, height: 0 }
      : measured.width > 0 && measured.height > 0
        ? measured
        : { width: project.width, height: project.height };

  useEffect(() => {
    if (project === null) return;
    const frame = stageModel(project, playhead, canvas);
    for (const layer of frame.layers) {
      const video = videos.current.get(layer.clipId);
      if (video === undefined) continue;
      const clip = project.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === layer.clipId);
      if (clip === undefined) continue;
      /* A freeze layer holds the outgoing clip's last frame for the length of the cut. */
      const target = layer.frozen
        ? Math.max(clip.in, clip.in + clip.duration * clip.speed - 0.04)
        : Math.max(0, clip.in + (playhead - clip.start) * clip.speed);
      video.muted = !playing || layer.frozen;
      video.volume = Math.min(1, Math.max(0, layer.volume));
      try {
        syncTo(video, target, layer.frozen || !playing || Math.abs(video.currentTime - target) > DRIFT, playing);
        if (playing && !layer.frozen) void Promise.resolve(video.play()).catch(() => undefined);
        else if (!video.paused) video.pause();
      } catch {
        // jsdom has no media pipeline; a missing play() is not a UI failure.
      }
    }
  }, [canvas.height, canvas.width, playhead, playing, project]);

  useEffect(() => {
    if (project === null) return;
    const active = new Set<string>();
    for (const sound of stageAudio(project)) {
      const element = audios.current.get(sound.clipId);
      if (element === undefined) continue;
      if (playhead < sound.start || playhead >= sound.start + sound.duration) continue;
      active.add(sound.clipId);
      const target = Math.max(0, sound.in + (playhead - sound.start) * sound.speed);
      element.volume = Math.min(1, Math.max(0, sound.volume));
      element.playbackRate = Math.min(16, Math.max(0.0625, sound.speed));
      if ('preservesPitch' in element) element.preservesPitch = true;
      syncTo(element, target, !playing || Math.abs(element.currentTime - target) > 0.15, playing);
      if (playing) void element.play().catch(() => undefined);
      else if (!element.paused) element.pause();
    }
    for (const [clipId, element] of audios.current) {
      if (!active.has(clipId) && !element.paused) element.pause();
    }
  }, [playhead, playing, project]);

  if (project === null) return null;
  const model = stageModel(project, playhead, canvas);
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

  return (
    <div className="stage" role="region" aria-label="Stage">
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
        {model.layers.map((layer) => {
          const offset = drag?.layer.clipId === layer.clipId ? drag : null;
          const left = layer.left + (offset?.dx ?? 0);
          const top = layer.top + (offset?.dy ?? 0);
          return (
            <div
              key={layer.clipId}
              className="stage__layer"
              data-clip-id={layer.clipId}
              data-frozen={layer.frozen || undefined}
              style={{
                left,
                top,
                width: layer.width,
                height: layer.height,
                opacity: layer.opacity,
                transform: `translateX(${layer.transition?.slide ?? 0}px) rotate(${layer.rotation}deg)`,
                cursor: 'grab',
              }}
              onPointerDown={(event) => down(event, layer)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => setDrag(null)}
            >
              <div
                className="stage__visual"
                style={{
                  left: layer.visual.left,
                  top: layer.visual.top,
                  width: layer.visual.width,
                  height: layer.visual.height,
                  clipPath: cropPath(layer.crop),
                }}
              >
                {layer.kind === 'video' ? (
                  <video
                    data-testid="stage-video"
                    ref={(element) => {
                      if (element === null) videos.current.delete(layer.clipId);
                      else videos.current.set(layer.clipId, element);
                    }}
                    src={source(layer.assetId)}
                    preload="auto"
                    playsInline
                    muted
                    draggable={false}
                    className="stage__media"
                    style={flipStyle(layer)}
                  />
                ) : (
                  <img
                    data-testid="stage-image"
                    src={source(layer.assetId)}
                    alt=""
                    draggable={false}
                    className="stage__media"
                    style={flipStyle(layer)}
                  />
                )}
                {layer.tint !== null ? (
                  <span
                    className="stage__tint"
                    aria-hidden="true"
                    style={{ background: layer.tint, opacity: layer.tintOpacity }}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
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
