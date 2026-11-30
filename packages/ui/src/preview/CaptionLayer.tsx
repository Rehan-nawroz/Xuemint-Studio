import type { Project } from '@mintdit/schema';
import type { CaptionCue } from './model.js';

/* libass and the browser measure fonts slightly differently; a few pixels are expected. */
export function CaptionLayer({
  cues,
  project,
  width,
  height,
  selectedClipId = null,
  onSelect,
}: {
  cues: CaptionCue[];
  project: Project;
  width: number;
  height: number;
  selectedClipId?: string | null;
  onSelect?: (trackId: string, clipId: string) => void;
}) {
  const fit = Math.min(width / project.width, height / project.height);

  return (
    <div className="stage-captions" aria-hidden={cues.length === 0 ? true : undefined}>
      {cues.map((cue) => {
        const style = cue.style;
        const animation = style.animation;
        const fadeIn = animation === 'fade' && cue.fadeIn === 0 ? 0.35 : cue.fadeIn;
        const fadeOut = animation === 'fade' && cue.fadeOut === 0 ? 0.35 : cue.fadeOut;
        const entrance = cue.fadeIn > 0 ? cue.fadeIn : 0.35;
        const local = Math.max(0, cue.elapsed);
        const tail = Math.max(0, cue.duration - cue.elapsed);
        let fade = 1;
        if (fadeIn > 0) fade *= Math.min(1, local / fadeIn);
        if (fadeOut > 0) fade *= Math.min(1, tail / fadeOut);
        const opacity = Math.min(1, Math.max(0, cue.opacity * fade));

        const progress = entrance > 0 ? Math.min(1, local / entrance) : 1;
        const rise = animation === 'rise' ? (1 - progress) * 48 * fit : 0;
        let pop = 1;
        if (animation === 'pop') {
          if (local < entrance) pop = 0.7 + 0.34 * progress;
          else if (local < entrance + 0.12) pop = 1.04 - 0.04 * ((local - entrance) / 0.12);
        }
        const textScale = fit * cue.scale * pop;
        const free = style.x !== null && style.y !== null;
        const anchor = cue.align === 'left' ? '0%' : cue.align === 'right' ? '-100%' : '-50%';
        const transform = free ? `translate(${anchor}, -50%) translateY(${rise}px)` : `translateY(${rise}px)`;
        const rotateX = cue.align === 'left' ? '0%' : cue.align === 'right' ? '100%' : '50%';
        const rotateY = free ? '50%' : style.position === 'top' ? '0%' : style.position === 'center' ? '50%' : '100%';

        return (
          <div
            key={cue.clipId}
            className={`stage-captions__cue${free ? ' stage-captions__cue--free' : ''}`}
            style={
              free
                ? {
                    left: `${style.x! * 100}%`,
                    top: `${style.y! * 100}%`,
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
                fontWeight: style.bold ? 700 : 400,
                fontStyle: style.italic ? 'italic' : 'normal',
                textDecoration: style.underline ? 'underline' : 'none',
                letterSpacing: style.letterSpacing * textScale,
                lineHeight: 1.2,
                color: style.color,
                textAlign: cue.align,
                whiteSpace: 'pre-wrap',
                backgroundColor: style.box ? rgba(style.boxColor, style.boxOpacity) : 'transparent',
                padding: style.box ? style.outlineWidth * textScale : undefined,
                textShadow:
                  style.shadow > 0
                    ? `${style.shadow * textScale}px ${style.shadow * textScale}px 0 ${rgba(style.shadowColor, 1)}`
                    : undefined,
                WebkitTextStroke:
                  !style.box && style.outlineWidth > 0
                    ? `${style.outlineWidth * textScale}px ${style.outlineColor}`
                    : undefined,
                transform: cue.rotation === 0 ? undefined : `rotate(${cue.rotation}deg)`,
                transformOrigin: `${rotateX} ${rotateY}`,
                opacity,
                cursor: onSelect === undefined ? undefined : 'pointer',
              }}
            >
              {cue.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function rgba(hex: string, opacity: number): string {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, opacity))})`;
}
