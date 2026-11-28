import type { Project } from '@mintdit/schema';
import type { CaptionCue } from './model.js';

/* libass and the browser measure fonts slightly differently; a few pixels are expected. */
export function CaptionLayer({
  cues,
  project,
  width,
  height,
}: {
  cues: CaptionCue[];
  project: Project;
  width: number;
  height: number;
}) {
  const scale = (Math.min(width / project.width, height / project.height) / project.height) * height;
  return (
    <div className="captions" aria-hidden={cues.length === 0 ? true : undefined}>
      {cues.map((cue) => {
        const style = cue.style;
        return (
          <div
            key={cue.clipId}
            className="captions__cue"
            style={{
              alignItems: style.position === 'top' ? 'flex-start' : style.position === 'center' ? 'center' : 'flex-end',
              justifyContent: 'center',
              padding: style.margin,
            }}
          >
            <span
              className="captions__text"
              style={{
                fontFamily: style.fontFamily,
                fontSize: style.fontSize * scale,
                color: style.color,
                backgroundColor: style.box ? style.boxColor : 'transparent',
                padding: style.box ? '0.15em 0.4em' : undefined,
                textShadow: style.shadow > 0 ? `0 ${style.shadow}px ${style.shadow * 2}px rgba(0,0,0,0.7)` : undefined,
                WebkitTextStroke: style.outlineWidth > 0 ? `${style.outlineWidth * scale}px ${style.outlineColor}` : undefined,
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
