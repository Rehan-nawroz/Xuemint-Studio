import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  MASK_ANIMATIONS,
  MASK_STEPS,
  curveLayout,
  gradientDirection,
  hasTextPath,
  maskStep,
  mixHex,
  pathLayout,
  textAnimatorStateAt,
  textChars,
  textChunks,
  textEntranceFadeSeconds,
  textEntranceSeconds,
  textExitFadeSeconds,
  textureErosion,
  textureGlyph,
  type FontVariation,
  type Project,
  type TextTexture,
} from '@xuemint/schema';
import {
  hasEffectStyle,
  lineAnimationAt,
  lineEntranceSeconds,
  lineExitAt,
  maskCss,
  textEffectLayers,
  tokenAnimationAt,
  tokenAnimationFor,
  type EffectLayer,
  type LineAnimationState,
  type TokenAnimationState,
} from './caption-animation.js';
import { rotationFrom, scaleFrom, turnOrigin } from './caption-transform.js';
import type { CaptionCue } from './model.js';

/** CSS mask URL for a texture's erosion grid, shared with the ASS vector clip. */
function textureMaskUrl(texture: TextTexture, index: number, strength: number): string | undefined {
  const grid = textureErosion(texture, index, strength);
  if (grid === null) return undefined;
  const rects: string[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    let col = 0;
    while (col < grid.cols) {
      if (!grid.kept[row * grid.cols + col]) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < grid.cols && grid.kept[row * grid.cols + col]) col += 1;
      rects.push(`<rect x="${start}" y="${row}" width="${col - start}" height="1" fill="white"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid.cols} ${grid.rows}" preserveAspectRatio="none">${rects.join('')}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** CSS `font-variation-settings` for a style's axis values; undefined keeps the default instance. */
function variationSettings(variations: readonly FontVariation[]): string | undefined {
  if (variations.length === 0) return undefined;
  return variations.map((entry) => `"${entry.axis}" ${entry.value}`).join(', ');
}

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
        const fadeIn = textEntranceFadeSeconds(animation, cue.fadeIn, style.reveal);
        const exitActive = style.exitAnimation !== 'none' && style.exitDuration > 0;
        const fadeOut = Math.max(textExitFadeSeconds(animation, cue.fadeOut), exitActive ? style.exitDuration : 0);
        const local = Math.max(0, cue.elapsed);
        const tail = Math.max(0, cue.duration - cue.elapsed);
        let tailFade = 1;
        if (fadeOut > 0) tailFade *= Math.min(1, tail / fadeOut);
        /* A free text path wins over the circular arc and the x/y placement. */
        const textPath = hasTextPath(style.path) ? style.path : null;
        const curved = (style.curve ?? 0) !== 0 && textPath === null;
        const centredGlyph = curved || textPath !== null;
        const texture = style.texture ?? 'none';
        /* Curved, path and textured lines place every glyph itself, matching the ASS glyph path. */
        const glyphPath = centredGlyph || texture !== 'none';
        const maskAnimation = MASK_ANIMATIONS.has(animation);
        const maskEntrance = maskAnimation ? textEntranceSeconds(animation, cue.fadeIn) : 0;
        const maskProgress = maskAnimation ? maskStep(local, maskEntrance) : MASK_STEPS;
        const maskHidden = maskAnimation && maskProgress < 1;
        const maskShape = maskAnimation && !maskHidden ? maskCss(animation, maskProgress / MASK_STEPS) : null;
        const highlightColour = style.highlightColor ?? '#FFD166';
        const gradientEnd = style.fillColor2 ?? '#000000';
        const gradientAngle = style.fillAngle ?? 180;
        const exitState = lineExitAt(style, local, cue.duration);
        /* Glyph layouts and mask reveals skip the line-level entrance motion. */
        const line: LineAnimationState | null =
          glyphPath || maskAnimation ? null : lineAnimationAt(animation, style, local, cue.fadeIn, cue.align);
        const lineOpacity = maskAnimation
          ? 1
          : (line?.opacity ?? (fadeIn > 0 ? Math.min(1, local / fadeIn) : 1));
        let opacity = Math.min(1, Math.max(0, cue.opacity * tailFade * lineOpacity * exitState.opacity));
        if (maskHidden) opacity = 0;
        /* Inline runs and per-token reveal split the line into spans, matching the ASS chunks. */
        const gradient = style.fill === 'gradient';
        const reveal = style.reveal !== 'none';
        const tokenAnimation = tokenAnimationFor(animation, style.reveal);
        const chunks = cue.runs.length > 0 || reveal ? textChunks(cue.text, cue.runs, style.reveal) : null;
        const tokenStateAt = (token: number): TokenAnimationState | null =>
          reveal ? tokenAnimationAt(tokenAnimation, token, local, style.revealInterval) : null;

        const adjusting = adjust?.clipId === cue.clipId ? adjust : null;
        const settled = adjusting === null && settleTransform?.clipId === cue.clipId ? settleTransform : null;
        const scale = adjusting?.scale ?? settled?.scale ?? cue.scale;
        const rotation = adjusting?.rotation ?? settled?.rotation ?? cue.rotation;
        const textScale = fit * scale;
        const em = style.fontSize * textScale;
        const shiftX = ((line?.shiftX ?? 0) + (glyphPath ? 0 : exitState.shiftX)) * em;
        const shiftY = ((line?.shiftY ?? 0) + (glyphPath ? 0 : exitState.shiftY)) * em;
        const pop = (line?.scale ?? 1) * exitState.scale;
        const turn = (line?.rotate ?? 0) + exitState.rotate;
        const flipAngle = line?.rotateY ?? 0;
        const blur = (line?.blur ?? 0) + exitState.blur;
        const clip = line?.clip ?? null;
        const clipProgress = line?.clipProgress ?? 1;
        const lineColour = !gradient && line?.color != null ? line.color : style.color;
        const effect = hasEffectStyle(style);
        const layerStack = effect ? textEffectLayers(style, scale) : null;
        const decorLayers: EffectLayer[] = layerStack === null ? [] : layerStack.decor.slice(0, layerStack.mainIndex);
        const track = project.tracks.find((candidate) => candidate.id === cue.trackId);
        const draggable = onPosition !== undefined && track?.locked !== true && textPath === null;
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
        const curveX =
          x !== null
            ? x * width
            : cue.align === 'left'
              ? style.margin * fit
              : cue.align === 'right'
                ? width - style.margin * fit
                : width / 2;
        const curveY =
          y !== null
            ? y * height
            : style.position === 'top'
              ? style.margin * fit
              : style.position === 'center'
                ? height / 2
                : height - style.margin * fit;
        const pathResult =
          textPath !== null
            ? pathLayout(cue.text, textPath, style.fontSize, style.letterSpacing, project.width, project.height)
            : null;
        const layout = glyphPath
          ? (pathResult ??
            curveLayout(cue.text, curved ? (style.curve ?? 0) : 0, style.fontSize, style.letterSpacing))
          : null;
        const anchorX = pathResult !== null ? pathResult.anchorX * fit : curveX;
        const anchorY = pathResult !== null ? pathResult.anchorY * fit : curveY;
        const gradientDir = gradient ? gradientDirection(gradientAngle) : null;
        const gradientExtent =
          layout !== null && gradientDir !== null
            ? Math.max(1, Math.abs(gradientDir.x) * layout.width + Math.abs(gradientDir.y) * layout.height)
            : 1;

        /* Glyph path: one positioned, rotated span per glyph, laid out by the shared curve helper. */
        const lineEntrance = glyphPath ? lineEntranceSeconds(animation, cue.fadeIn, style.reveal) : 0;
        const lineSweep =
          glyphPath && animation === 'karaoke' && !reveal
            ? lineEntrance > 0
              ? Math.min(1, local / (0.35 * lineEntrance))
              : 1
            : null;
        const renderGlyphs = (layer: EffectLayer | null): ReactNode => {
          if (!glyphPath || layout === null) return null;
          const copy = layer !== null;
          const lineStarts: number[] = [];
          let cursor = 0;
          for (const lineText of cue.text.split('\n')) {
            lineStarts.push(cursor);
            cursor += lineText.length + 1;
          }
          const lines = cue.text.split('\n');
          return layout.chars.map((glyph, index) => {
            const lineText = lines[glyph.line] ?? '';
            const character = lineText[glyph.index] ?? '';
            if (character === ' ') return null;
            const globalIndex = (lineStarts[glyph.line] ?? 0) + glyph.index;
            const chunk = copy
              ? null
              : (chunks?.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex) ?? null);
            const run =
              copy
                ? null
                : (chunk?.run ??
                  cue.runs.find((candidate) => candidate.start <= globalIndex && candidate.end > globalIndex) ??
                  null);
            const grain = textureGlyph(texture, globalIndex, style.textureStrength);
            let fill = style.color;
            if (gradient && gradientDir !== null && !copy) {
              const along = glyph.x * gradientDir.x + glyph.y * gradientDir.y;
              fill = mixHex(style.color, gradientEnd, Math.min(1, Math.max(0, 0.5 + along / gradientExtent)));
            }
            if (copy) {
              const forced = layer.fill;
              if (forced === null) fill = 'transparent';
              else if (forced !== 'inherit') fill = forced;
            }
            let colour = copy && layer.fill !== null && layer.fill !== 'inherit' ? fill : (run?.color ?? fill);
            const tokenState = copy ? null : tokenStateAt(chunk?.token ?? 0);
            if (!copy && tokenState !== null) {
              if (tokenAnimation === 'karaoke') colour = mixHex(colour, highlightColour, tokenState.karaoke);
            } else if (!copy && lineSweep !== null) {
              colour = mixHex(highlightColour, colour, lineSweep);
            }
            const exitScale = maskAnimation ? 1 : exitState.scale;
            const exitRotate = maskAnimation ? 0 : exitState.rotate;
            const exitOpacity = maskAnimation ? 1 : exitState.opacity;
            const exitBlur = maskAnimation ? 0 : exitState.blur;
            const animator = textAnimatorStateAt(style.animators, cue.text, globalIndex);
            const trackingOffset = animator.tracking * (glyph.index - (lineText.length - 1) / 2);
            const baseRotation = centredGlyph ? rotation : 0;
            const glyphRotation =
              baseRotation + glyph.rotation + grain.rotation + (tokenState?.rotation ?? 0) + exitRotate + animator.rotation;
            const glyphScaleX = grain.scale * grain.scaleX * (tokenState?.scale ?? 1) * exitScale * animator.scale;
            const glyphScaleY = grain.scale * grain.scaleY * (tokenState?.scale ?? 1) * exitScale * animator.scale;
            const dx = (layer?.dx ?? 0) * fit + (animator.x + trackingOffset) * textScale;
            const dy = (layer?.dy ?? 0) * fit + animator.y * textScale;
            const transforms = [
              `translate(-50%, -50%)`,
              `translate(${glyph.x * textScale + grain.dxEm * style.fontSize * textScale + dx}px, ${glyph.y * textScale + grain.dyEm * style.fontSize * textScale + dy}px)`,
            ];
            if (glyphRotation !== 0) transforms.push(`rotate(${glyphRotation}deg)`);
            if (glyphScaleX !== 1 || glyphScaleY !== 1) transforms.push(`scale(${glyphScaleX}, ${glyphScaleY})`);
            const glyphOpacity = grain.alpha * (tokenState?.opacity ?? 1) * (layer?.alpha ?? 1) * exitOpacity * animator.opacity;
            const glyphBlur = ((copy ? (layer?.blur ?? 0) : 0) + animator.blur) * textScale + exitBlur * textScale;
            const erosionMask = !copy && texture !== 'none' ? textureMaskUrl(texture, globalIndex, style.textureStrength) : undefined;
            const stroke =
              copy && layer.border !== null
                ? layer.border === 'inherit'
                  ? style.outlineWidth > 0
                    ? `${style.outlineWidth * textScale}px ${style.outlineColor}`
                    : undefined
                  : `${Math.max(0.5, layer.borderWidth) * textScale}px ${layer.border}`
                : undefined;
            return (
              <span
                key={`${layer?.key ?? 'main'}-${glyph.line}-${glyph.index}-${index}`}
                {...(copy
                  ? { 'data-fx-layer': layer.key }
                  : textPath !== null
                    ? { 'data-path-char': index }
                    : curved
                      ? { 'data-curve-char': index }
                      : { 'data-texture-char': index })}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  display: 'inline-block',
                  whiteSpace: 'pre',
                  fontFamily: run?.fontFamily ?? style.fontFamily,
                  fontSize: (run?.fontSize ?? style.fontSize) * textScale,
                  fontWeight: (run?.bold ?? style.bold) ? 800 : 400,
                  fontStyle: (run?.italic ?? style.italic) ? 'italic' : 'normal',
                  fontVariationSettings: (run?.fontFamily ?? style.fontFamily) === style.fontFamily ? variationSettings(style.fontVariations) : undefined,
                  textDecoration: (run?.underline ?? style.underline) ? 'underline' : 'none',
                  textDecorationThickness: '0.055em',
                  color: colour,
                  WebkitTextFillColor: colour,
                  WebkitTextStroke: stroke,
                  ...(erosionMask === undefined
                    ? {}
                    : {
                        WebkitMaskImage: erosionMask,
                        maskImage: erosionMask,
                        WebkitMaskSize: '100% 100%',
                        maskSize: '100% 100%',
                        WebkitMaskRepeat: 'no-repeat',
                        maskRepeat: 'no-repeat',
                      }),
                  filter:
                    [glyphBlur > 0.05 ? `blur(${glyphBlur}px)` : null, cue.filter].filter((part) => part !== null && part !== undefined).join(' ') || undefined,
                  opacity: glyphOpacity < 1 ? glyphOpacity : undefined,
                  transform: transforms.join(' '),
                  transformOrigin: 'center center',
                  pointerEvents: copy ? 'none' : undefined,
                }}
              >
                {style.uppercase ? character.toUpperCase() : character}
              </span>
            );
          });
        };
        const glyphNodes = glyphPath ? renderGlyphs(null) : null;
        const decorGlyphs = glyphPath ? decorLayers.map((layer) => renderGlyphs(layer)) : null;

        const lineTransforms: string[] = [];
        if (flipAngle > 0.01) lineTransforms.push(`perspective(900px) rotateY(${flipAngle}deg)`);
        if (rotation + turn !== 0) lineTransforms.push(`rotate(${rotation + turn}deg)`);
        if (pop !== 1) lineTransforms.push(`scale(${pop})`);
        const lineTransform = lineTransforms.length > 0 ? lineTransforms.join(' ') : undefined;
        const wipeClip =
          clip === 'wipe'
            ? `inset(0 ${(1 - clipProgress) * 100}% 0 0)`
            : clip === 'shutter'
              ? `inset(0 0 ${(1 - clipProgress) * 100}% 0)`
              : undefined;
        const clipPath = maskShape?.clipPath ?? wipeClip;
        const maskImage = maskShape?.maskImage;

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

        const decorCopies =
          !glyphPath && decorLayers.length > 0
            ? decorLayers.map((layer) => {
                const forced = layer.fill;
                const fillColour =
                  forced === null ? 'transparent' : forced === 'inherit' ? (gradient ? style.color : lineColour) : forced;
                const stroke =
                  layer.border === null
                    ? undefined
                    : layer.border === 'inherit'
                      ? style.outlineWidth > 0
                        ? `${style.outlineWidth * textScale}px ${style.outlineColor}`
                        : undefined
                      : `${Math.max(0.5, layer.borderWidth) * textScale}px ${layer.border}`;
                return (
                  <span
                    key={layer.key}
                    data-fx-layer={layer.key}
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      display: 'inline-block',
                      pointerEvents: 'none',
                      fontFamily: style.fontFamily,
                      fontSize: style.fontSize * textScale,
                      fontWeight: style.bold ? 800 : 400,
                      fontStyle: style.italic ? 'italic' : 'normal',
                      fontVariationSettings: variationSettings(style.fontVariations),
                      textDecoration: style.underline ? 'underline' : 'none',
                      textDecorationThickness: '0.055em',
                      letterSpacing: style.letterSpacing * textScale,
                      lineHeight: 1.12,
                      textAlign: cue.align,
                      textTransform: style.uppercase ? 'uppercase' : 'none',
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'break-word',
                      color: fillColour,
                      WebkitTextFillColor: fillColour,
                      WebkitTextStroke: stroke,
                      textShadow:
                        layer.shadow && style.shadow > 0
                          ? `${style.shadow * textScale}px ${style.shadow * textScale}px 0 ${rgba(style.shadowColor, 1)}`
                          : undefined,
                      filter:
                        [layer.blur > 0.05 ? `blur(${layer.blur * textScale}px)` : null, cue.filter].filter((part) => part !== null && part !== undefined).join(' ') || undefined,
                      opacity: layer.alpha,
                      transform: `translate(${layer.dx * fit}px, ${layer.dy * fit}px)`,
                    }}
                  >
                    {cue.text}
                  </span>
                );
              })
            : null;
        const frameElement =
          style.frame !== 'none' ? (
            <span
              className="stage-captions__fx-frame"
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: `-${style.framePadding * fit}px`,
                border: `${Math.max(1, style.frameWidth * fit)}px ${
                  style.frame === 'dashed' ? 'dashed' : style.frame === 'double' ? 'double' : 'solid'
                } ${style.frameColor}`,
                pointerEvents: 'none',
              }}
            />
          ) : null;
        const mainContent = glyphPath ? (
          glyphNodes
        ) : style.animators.length > 0 ? (
          textChars(cue.text, cue.runs, style.reveal).map((entry) => {
            const run = entry.run;
            const tokenState = tokenStateAt(entry.token);
            const animator = textAnimatorStateAt(style.animators, cue.text, entry.index);
            const runColour = run?.color;
            let chunkColour = runColour;
            if (tokenState !== null && tokenAnimation === 'karaoke' && tokenState.karaoke > 0) {
              chunkColour = mixHex(runColour ?? style.color, highlightColour, tokenState.karaoke);
            }
            const transforms: string[] = [];
            if (animator.x !== 0 || animator.y !== 0) transforms.push(`translate(${animator.x * textScale}px, ${animator.y * textScale}px)`);
            if (animator.rotation !== 0) transforms.push(`rotate(${animator.rotation}deg)`);
            if (animator.scale !== 1) transforms.push(`scale(${animator.scale})`);
            return (
              <span
                key={`${entry.index}-${entry.text}`}
                data-char={entry.index}
                style={{
                  fontFamily: run?.fontFamily,
                  fontSize: run?.fontSize === undefined ? undefined : run.fontSize * textScale,
                  fontWeight: run?.bold === undefined ? undefined : run.bold ? 800 : 400,
                  fontStyle: run?.italic === undefined ? undefined : run.italic ? 'italic' : 'normal',
                  fontVariationSettings: run?.fontFamily !== undefined && run.fontFamily !== style.fontFamily ? 'normal' : undefined,
                  textDecoration: run?.underline === undefined ? undefined : run.underline ? 'underline' : 'none',
                  color: chunkColour,
                  WebkitTextFillColor: chunkColour,
                  display: 'inline-block',
                  whiteSpace: 'pre',
                  transform: transforms.length > 0 ? transforms.join(' ') : undefined,
                  transformOrigin: 'center',
                  opacity: animator.opacity < 1 ? animator.opacity : undefined,
                  filter: animator.blur > 0 ? `blur(${animator.blur * textScale}px)` : undefined,
                  letterSpacing: animator.tracking !== 0 ? `${animator.tracking * textScale}px` : undefined,
                }}
              >
                {entry.text}
              </span>
            );
          })
        ) : chunks === null ? (
          cue.text
        ) : (
          chunks.map((chunk, index) => {
            const run = chunk.run;
            const tokenState = tokenStateAt(chunk.token);
            const runColour = run?.color;
            let chunkColour = runColour;
            if (tokenState !== null && tokenAnimation === 'karaoke' && tokenState.karaoke > 0) {
              chunkColour = mixHex(runColour ?? style.color, highlightColour, tokenState.karaoke);
            }
            const moving = tokenState !== null && (tokenState.rotation !== 0 || tokenState.scale !== 1);
            return (
              <span
                key={`${chunk.start}-${chunk.end}-${index}`}
                data-chunk={index}
                style={{
                  fontFamily: run?.fontFamily,
                  fontSize: run?.fontSize === undefined ? undefined : run.fontSize * textScale,
                  fontWeight: run?.bold === undefined ? undefined : run.bold ? 800 : 400,
                  fontStyle: run?.italic === undefined ? undefined : run.italic ? 'italic' : 'normal',
                  fontVariationSettings: run?.fontFamily !== undefined && run.fontFamily !== style.fontFamily ? 'normal' : undefined,
                  textDecoration: run?.underline === undefined ? undefined : run.underline ? 'underline' : 'none',
                  color: chunkColour,
                  WebkitTextFillColor: chunkColour,
                  display: moving ? 'inline-block' : undefined,
                  transform: moving ? `rotate(${tokenState.rotation}deg) scale(${tokenState.scale})` : undefined,
                  transformOrigin: 'center',
                  opacity: tokenState !== null && tokenState.opacity < 1 ? tokenState.opacity : undefined,
                }}
              >
                {chunk.text}
              </span>
            );
          })
        );
        const outerTransform = centredGlyph
          ? 'translate(-50%, -50%)'
          : glyphPath
            ? rotation !== 0
              ? `rotate(${rotation}deg)`
              : undefined
            : lineTransform;

        return (
          <div
            key={cue.clipId}
            className={`stage-captions__cue${free ? ' stage-captions__cue--free' : ''}${curved ? ' stage-captions__cue--curve' : ''}${textPath !== null ? ' stage-captions__cue--path' : ''}`}
            style={
              centredGlyph
                ? {
                    left: `${anchorX}px`,
                    top: `${anchorY}px`,
                    width: 0,
                    height: 0,
                  }
                : free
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
                ...(glyphPath && layout !== null
                  ? centredGlyph
                    ? {
                        position: 'absolute' as const,
                        left: 0,
                        top: 0,
                        width: layout.width * textScale,
                        height: layout.height * textScale,
                        maxWidth: 'none',
                      }
                    : {
                        position: 'relative' as const,
                        width: layout.width * textScale,
                        height: layout.height * textScale,
                        maxWidth: 'none',
                      }
                  : decorLayers.length > 0
                    ? { position: 'relative' as const }
                    : {}),
                fontFamily: style.fontFamily,
                fontSize: style.fontSize * textScale,
                fontWeight: style.bold ? 800 : 400,
                fontStyle: style.italic ? 'italic' : 'normal',
                fontVariationSettings: variationSettings(style.fontVariations),
                textDecoration: style.underline ? 'underline' : 'none',
                textDecorationThickness: '0.055em',
                textUnderlineOffset: '0.12em',
                letterSpacing: style.letterSpacing * textScale,
                lineHeight: 1.12,
                color: glyphPath ? style.color : gradient ? 'transparent' : lineColour,
                backgroundImage:
                  gradient && !glyphPath
                    ? `linear-gradient(${gradientAngle}deg, ${style.color}, ${gradientEnd})`
                    : undefined,
                WebkitBackgroundClip: gradient && !glyphPath ? 'text' : undefined,
                backgroundClip: gradient && !glyphPath ? 'text' : undefined,
                WebkitTextFillColor: gradient && !glyphPath ? 'transparent' : undefined,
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
                transform: outerTransform,
                transformOrigin: centredGlyph ? 'center center' : `${rotateX} ${rotateY}`,
                filter:
                  [blur > 0.05 ? `blur(${blur * textScale}px)` : null, cue.filter]
                    .filter(Boolean)
                    .join(' ') || undefined,
                clipPath,
                maskImage,
                WebkitMaskImage: maskImage,
                mixBlendMode: style.textBlend === 'normal' ? undefined : style.textBlend,
                opacity,
              }}
            >
              {decorCopies}
              {decorGlyphs}
              {glyphPath ? (
                mainContent
              ) : decorLayers.length > 0 ? (
                <span className="stage-captions__fx-main">{mainContent}</span>
              ) : (
                mainContent
              )}
              {frameElement}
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
