import type { TimelineLayout } from './model.js';

export function Ruler({
  layout,
  headerWidth,
  onSeek,
}: {
  layout: TimelineLayout;
  headerWidth: number;
  onSeek: (at: number) => void;
}) {
  return (
    <div
      className="ruler"
      role="presentation"
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        onSeek(Math.max(0, (event.clientX - rect.left) / layout.pixelsPerSecond));
      }}
    >
      <span className="ruler__playhead" style={{ left: layout.playheadX - headerWidth }} aria-hidden="true" />
      {layout.ticks.map((tick) => (
        <span
          key={tick.at}
          className={tick.major ? 'ruler__tick ruler__tick--major' : 'ruler__tick'}
          style={{ left: tick.x - headerWidth }}
          data-label={tick.label ? `${tick.at}s` : undefined}
        />
      ))}
    </div>
  );
}
