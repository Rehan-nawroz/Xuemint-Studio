import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  REVEAL_FADE_SECONDS,
  textChunks,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  textExitFadeSeconds,
  type Project,
} from '@xuemint/schema';
import { rotationFrom, scaleFrom, turnOrigin } from './caption-transform.js';
import type { CaptionCue } from './model.js';

type CaptionDrag = {
  clipId: string;
  startX: number;
  startY: number;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  moved: boolean;
  snapX: boolean;
  snapY: boolean;
};

type CaptionSettle = { clipId: string; x: number; y: number };

type CaptionAdjust = {
  clipId: string;
  mode: 'scale' | 'rotate';
  originX: number;
  originY: number;
  startAngle: number;
  startDistance: number;
  startScale: number;
  startRotation: number;
  scale: number;
  rotation: number;
  moved: boolean;
};

type CaptionTransform = { clipId: string; scale: number; rotation: number };

/* libass and the browser measure fonts slightly differently; a few pixels are expected. */
export function CaptionLayer({
  cues,
  project,
  width,
  height,
  selectedClipId = null,
  onSelect,
  onPosition,
  onTransform,
}: {
  cues: CaptionCue[];
  project: Project;
  width: number;
  height: number;
  selectedClipId?: string | null;
  onSelect?: (trackId: string, clipId: string) => void;
  onPosition?: (clipId: string, x: number, y: number) => void;
  onTransform?: (clipId: string, scale: number, rotation: number) => void;
}) {
  const fit = Math.min(width / project.width, height / project.height);
  const [drag, setDrag] = useState<CaptionDrag | null>(null);
  const [settle, setSettle] = useState<CaptionSettle | null>(null);
  const [adjust, setAdjust] = useState<CaptionAdjust | null>(null);
  const [settleTransform, setSettleTransform] = useState<CaptionTransform | null>(null);
  const dragRef = useRef<CaptionDrag | null>(null);
  const adjustRef = useRef<CaptionAdjust | null>(null);

  /* The stage is repainted from the project once the write lands; hold the dropped spot meanwhile. */
  useEffect(() => {
    if (settle === null) return;
    const cue = cues.find((candidate) => candidate.clipId === settle.clipId);
    if (cue === undefined || (cue.style.x === settle.x && cue.style.y === settle.y)) {
      setSettle(null);
      return;
    }
    const timer = setTimeout(() => setSettle(null), 1600);
    return () => clearTimeout(timer);
  }, [cues, settle]);

  /* The store catches up a moment after a resize or rotation; hold the new size until it does. */
  useEffect(() => {
    if (settleTransform === null) return;
    const cue = cues.find((candidate) => candidate.clipId === settleTransform.clipId);
    if (
      cue === undefined ||
      (Math.abs(cue.scale - settleTransform.scale) < 0.005 && Math.abs(cue.rotation - settleTransform.rotation) < 0.05)
    ) {
      setSettleTransform(null);
      return;
    }
    const timer = setTimeout(() => setSettleTransform(null), 1600);
    return () => clearTimeout(timer);
  }, [cues, settleTransform]);

  return (
    <div className="stage-captions" aria-hidden={cues.length === 0 ? true : undefined}>
      {drag?.snapX ? <span className="stage-captions__guide stage-captions__guide--x" aria-hidden="true" /> : null}
      {drag?.snapY ? <span className="stage-captions__guide stage-captions__guide--y" aria-hidden="true" /> : null}
      {cues.map((cue) => {
        const style = cue.style;
        const animation = style.animation;
        const fadeIn = textEntranceFadeSeconds(animation, cue.fadeIn);
        const fadeOut = textExitFadeSeconds(animation, cue.fadeOut);
        const entrance = textEntranceSeconds(animation, cue.fadeIn);
        const local = Math.max(0, cue.elapsed);
        const tail = Math.max(0, cue.duration - cue.elapsed);
        let fade = 1;
        if (fadeIn > 0) fade *= Math.min(1, local / fadeIn);
        if (fadeOut > 0) fade *= Math.min(1, tail / fadeOut);
        const opacity = Math.min(1, Math.max(0, cue.opacity * fade));
        /* Inline runs and per-token reveal split the line into spans, matching the ASS chunks. */
        const gradient = style.fill === 'gradient';
        const chunks = cue.runs.length > 0 || style.reveal !== 'none' ? textChunks(cue.text, cue.runs, style.reveal) : null;
        const tokenOpacity = (token: number): number =>
          style.reveal === 'none'
            ? 1
            : Math.min(1, Math.max(0, (local - token * style.revealInterval) / REVEAL_FADE_SECONDS));

        const progress = entrance > 0 ? Math.min(1, local / entrance) : 1;
        /* The browser's ease-out curve settles like the final film's timed tags. */
        const eased = 1 - (1 - progress) * (1 - progress) * (1 - progress);
        const adjusting = adjust?.clipId === cue.clipId ? adjust : null;
        const settled = adjusting === null && settleTransform?.clipId === cue.clipId ? settleTransform : null;
        const scale = adjusting?.scale ?? settled?.scale ?? cue.scale;
        const rotation = adjusting?.rotation ?? settled?.rotation ?? cue.rotation;
        const textScale = fit * scale;
        const em = style.fontSize * textScale;
        let shiftX = 0;
        let shiftY = 0;
        let pop = 1;
        let turn = 0;
        let blur = 0;
        if (animation === 'rise') shiftY = (1 - eased) * em * 0.24;
        else if (animation === 'drop') shiftY = -(1 - eased) * em * 0.24;
        else if (animation === 'slide') shiftX = (1 - eased) * em * 0.28 * (cue.align === 'right' ? 1 : -1);
        else if (animation === 'pop') {
          if (progress < 0.7) pop = 0.4 + 0.65 * (progress / 0.7);
          else pop = 1.05 - 0.05 * ((progress - 0.7) / 0.3);
        } else if (animation === 'zoom') pop = 0.84 + 0.16 * eased;
        else if (animation === 'stamp') {
          if (progress < 0.7) pop = 0.6 + 0.45 * (progress / 0.7);
          else pop = 1.05 - 0.05 * ((progress - 0.7) / 0.3);
          turn = -3 * (1 - Math.min(1, progress / 0.7));
        } else if (animation === 'blur') blur = 10 * (1 - eased);
        const track = project.tracks.find((candidate) => candidate.id === cue.trackId);
        const draggable = onPosition !== undefined && track?.locked !== true;
        const editable = selectedClipId === cue.clipId && onTransform !== undefined && track?.locked !== true;
        const active = drag?.clipId === cue.clipId ? drag : settle?.clipId === cue.clipId ? settle : null;
        const x = active?.x ?? style.x;
        const y = active?.y ?? style.y;
        const free = x !== null || y !== null;
        const placedY = y !== null;
        const anchor = cue.align === 'left' ? '0%' : cue.align === 'right' ? '-100%' : '-50%';
        const verticalAnchor = placedY
          ? '-50%'
          : style.position === 'top'
            ? '0%'
            : style.position === 'center'
              ? '-50%'
              : '-100%';
        const transform = free
          ? `translate(${anchor}, ${verticalAnchor}) translate(${shiftX}px, ${shiftY}px)`
          : `translate(${shiftX}px, ${shiftY}px)`;
        const rotateX = cue.align === 'left' ? '0%' : cue.align === 'right' ? '100%' : '50%';
        const rotateY = placedY
          ? '50%'
          : style.position === 'top'
            ? '0%'
            : style.position === 'center'
              ? '50%'
              : '100%';

        function down(event: PointerEvent<HTMLSpanElement>): void {
          if (event.button !== 0) return;
          if (draggable) {
            event.preventDefault();
            event.stopPropagation();
            setSettle(null);
            const textRect = event.currentTarget.getBoundingClientRect();
            let startX = style.x;
            let startY = style.y;
            if (startX === null || startY === null) {
              const root = event.currentTarget.closest('.stage-captions');
              if (root instanceof HTMLElement) {
                const bounds = root.getBoundingClientRect();
                if (bounds.width > 0 && bounds.height > 0 && textRect.width > 0 && textRect.height > 0) {
                  const anchorX =
                    cue.align === 'left'
                      ? textRect.left
                      : cue.align === 'right'
                        ? textRect.right
                        : textRect.left + textRect.width / 2;
                  startX = (anchorX - bounds.left) / bounds.width;
                  startY = (textRect.top + textRect.height / 2 - bounds.top) / bounds.height;
                }
              }
            }
            const fallbackY = style.position === 'top' ? 0.08 : style.position === 'center' ? 0.5 : 0.92;
            const start: CaptionDrag = {
              clipId: cue.clipId,
              startX: event.clientX,
              startY: event.clientY,
              anchorX: unit(startX ?? 0.5),
              anchorY: unit(startY ?? fallbackY),
              x: unit(startX ?? 0.5),
              y: unit(startY ?? fallbackY),
              moved: false,
              snapX: false,
              snapY: false,
            };
            dragRef.current = start;
            setDrag(start);
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }
          onSelect?.(cue.trackId, cue.clipId);
        }

        function move(event: PointerEvent<HTMLSpanElement>): void {
          const current = dragRef.current;
          if (current === null || current.clipId !== cue.clipId) return;
          const dx = event.clientX - current.startX;
          const dy = event.clientY - current.startY;
          const rawX = unit(current.anchorX + dx / Math.max(1, width));
          const rawY = unit(current.anchorY + dy / Math.max(1, height));
          const snapX = Math.abs(rawX - 0.5) * width < 8;
          const snapY = Math.abs(rawY - 0.5) * height < 8;
          const next: CaptionDrag = {
            ...current,
            x: snapX ? 0.5 : rawX,
            y: snapY ? 0.5 : rawY,
            moved: current.moved || Math.hypot(dx, dy) >= 4,
            snapX,
            snapY,
          };
          dragRef.current = next;
          setDrag(next);
        }

        function up(): void {
          const current = dragRef.current;
          if (current === null || current.clipId !== cue.clipId) return;
          dragRef.current = null;
          setDrag(null);
          if (current.moved) {
            setSettle({ clipId: cue.clipId, x: current.x, y: current.y });
            onPosition?.(cue.clipId, current.x, current.y);
          }
        }

        function cancel(): void {
          if (dragRef.current?.clipId !== cue.clipId) return;
          dragRef.current = null;
          setDrag(null);
        }

        function beginAdjust(event: PointerEvent<HTMLSpanElement>, mode: 'scale' | 'rotate'): void {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const box = event.currentTarget.closest('.stage-captions__text');
          if (!(box instanceof HTMLElement)) return;
          const rect = box.getBoundingClientRect();
          const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          const origin = turnOrigin(
            centre,
            { width: box.offsetWidth || rect.width, height: box.offsetHeight || rect.height },
            cue.align === 'left' ? 0 : cue.align === 'right' ? 1 : 0.5,
            placedY ? 0.5 : style.position === 'top' ? 0 : style.position === 'center' ? 0.5 : 1,
            rotation,
          );
          const dx = event.clientX - origin.x;
          const dy = event.clientY - origin.y;
          const start: CaptionAdjust = {
            clipId: cue.clipId,
            mode,
            originX: origin.x,
            originY: origin.y,
            startAngle: Math.atan2(dy, dx),
            startDistance: Math.max(1, Math.hypot(dx, dy)),
            startScale: scale,
            startRotation: rotation,
            scale,
            rotation,
            moved: false,
          };
          adjustRef.current = start;
          setAdjust(start);
          setSettleTransform(null);
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }

        function moveAdjust(event: PointerEvent<HTMLSpanElement>): void {
          const current = adjustRef.current;
          if (current === null || current.clipId !== cue.clipId) return;
          const dx = event.clientX - current.originX;
          const dy = event.clientY - current.originY;
          if (current.mode === 'scale') {
            const distance = Math.hypot(dx, dy);
            const next: CaptionAdjust = {
              ...current,
              scale: scaleFrom(current.startScale, current.startDistance, distance),
              moved: current.moved || Math.abs(distance - current.startDistance) > 3,
            };
            adjustRef.current = next;
            setAdjust(next);
            return;
          }
          const angle = Math.atan2(dy, dx);
          const turned = Math.abs(((angle - current.startAngle) * 180) / Math.PI);
          const next: CaptionAdjust = {
            ...current,
            rotation: rotationFrom(current.startRotation, current.startAngle, angle, event.shiftKey),
            moved: current.moved || turned > 2,
          };
          adjustRef.current = next;
          setAdjust(next);
        }

        function upAdjust(): void {
          const current = adjustRef.current;
          if (current === null || current.clipId !== cue.clipId) return;
          adjustRef.current = null;
          setAdjust(null);
          if (!current.moved) return;
          setSettleTransform({ clipId: current.clipId, scale: current.scale, rotation: current.rotation });
          onTransform?.(current.clipId, current.scale, current.rotation);
        }

        function cancelAdjust(): void {
          if (adjustRef.current?.clipId !== cue.clipId) return;
          adjustRef.current = null;
          setAdjust(null);
        }

        return (
          <div
            key={cue.clipId}
            className={`stage-captions__cue${free ? ' stage-captions__cue--free' : ''}`}
            style={
              free
                ? {
                    left: `${(x ?? 0.5) * 100}%`,
                    top: `${(y ?? (style.position === 'top' ? 0.08 : style.position === 'center' ? 0.5 : 0.92)) * 100}%`,
                    justifyContent: cue.align === 'left' ? 'flex-start' : cue.align === 'right' ? 'flex-end' : 'center',
                    transform,
                  }
                : {
                    alignItems:
                      style.position === 'top' ? 'flex-start' : style.position === 'center' ? 'center' : 'flex-end',
                    justifyContent:
                      cue.align === 'left' ? 'flex-start' : cue.align === 'right' ? 'flex-end' : 'center',
                    padding: style.margin * fit,
                    transform,
                  }
            }
          >
            <span
              className={`stage-captions__text${selectedClipId === cue.clipId ? ' is-selected' : ''}`}
              role={onSelect === undefined ? undefined : 'button'}
              tabIndex={onSelect === undefined ? undefined : 0}
              aria-label={onSelect === undefined ? undefined : `Text: ${cue.text}`}
              aria-current={selectedClipId === cue.clipId ? 'true' : undefined}
              data-draggable={draggable ? 'true' : undefined}
              data-dragging={drag?.clipId === cue.clipId ? 'true' : undefined}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={cancel}
              onClick={(event) => {
                if (onSelect === undefined) return;
                event.stopPropagation();
                onSelect(cue.trackId, cue.clipId);
              }}
              onKeyDown={(event) => {
                if (onSelect === undefined || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                onSelect(cue.trackId, cue.clipId);
              }}
              style={{
                fontFamily: style.fontFamily,
                fontSize: style.fontSize * textScale,
                fontWeight: style.bold ? 800 : 400,
                fontStyle: style.italic ? 'italic' : 'normal',
                textDecoration: style.underline ? 'underline' : 'none',
                textDecorationThickness: '0.055em',
                textUnderlineOffset: '0.12em',
                letterSpacing: style.letterSpacing * textScale,
                lineHeight: 1.12,
                color: gradient ? 'transparent' : style.color,
                backgroundImage: gradient ? `linear-gradient(${style.fillAngle}deg, ${style.color}, ${style.fillColor2})` : undefined,
                WebkitBackgroundClip: gradient ? 'text' : undefined,
                backgroundClip: gradient ? 'text' : undefined,
                WebkitTextFillColor: gradient ? 'transparent' : undefined,
                textAlign: cue.align,
                textTransform: style.uppercase ? 'uppercase' : 'none',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
                backgroundColor: style.box ? rgba(style.boxColor, style.boxOpacity) : 'transparent',
                padding: style.box ? style.boxPadding * textScale : undefined,
                paintOrder: 'stroke fill',
                textShadow:
                  style.shadow > 0
                    ? `${style.shadow * textScale}px ${style.shadow * textScale}px 0 ${rgba(style.shadowColor, 1)}`
                    : undefined,
                WebkitTextStroke:
                  !style.box && style.outlineWidth > 0
                    ? `${style.outlineWidth * textScale}px ${style.outlineColor}`
                    : undefined,
                transform: rotation !== 0 || turn !== 0 || pop !== 1 ? `rotate(${rotation + turn}deg) scale(${pop})` : undefined,
                transformOrigin: `${rotateX} ${rotateY}`,
                filter: blur > 0.05 ? `blur(${blur * textScale}px)` : undefined,
                opacity,
              }}
            >
              {chunks === null
                ? cue.text
                : chunks.map((chunk, index) => {
                    const run = chunk.run;
                    const token = tokenOpacity(chunk.token);
                    const runColour = run?.color;
                    return (
                      <span
                        key={`${chunk.start}-${chunk.end}-${index}`}
                        data-chunk={index}
                        style={{
                          fontFamily: run?.fontFamily,
                          fontSize: run?.fontSize === undefined ? undefined : run.fontSize * textScale,
                          fontWeight: run?.bold === undefined ? undefined : run.bold ? 800 : 400,
                          fontStyle: run?.italic === undefined ? undefined : run.italic ? 'italic' : 'normal',
                          textDecoration: run?.underline === undefined ? undefined : run.underline ? 'underline' : 'none',
                          color: runColour,
                          WebkitTextFillColor: runColour,
                          opacity: token < 1 ? token : undefined,
                        }}
                      >
                        {chunk.text}
                      </span>
                    );
                  })}
              {editable ? (
                <span className="stage-captions__frame" aria-hidden="true">
                  <span className="stage-captions__stem" />
                  <span
                    className="stage-captions__handle stage-captions__handle--rotate"
                    onPointerDown={(event) => beginAdjust(event, 'rotate')}
                    onPointerMove={moveAdjust}
                    onPointerUp={upAdjust}
                    onPointerCancel={cancelAdjust}
                  />
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <span
                      key={corner}
                      className={`stage-captions__handle stage-captions__handle--${corner}`}
                      onPointerDown={(event) => beginAdjust(event, 'scale')}
                      onPointerMove={moveAdjust}
                      onPointerUp={upAdjust}
                      onPointerCancel={cancelAdjust}
                    />
                  ))}
                </span>
              ) : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function rgba(hex: string, opacity: number): string {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, opacity))})`;
}
