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
      style={{ marginLeft: headerWidth, width: layout.contentWidth - headerWidth }}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        onSeek((event.clientX - rect.left) / (layout.ticks[1]?.x !== undefined ? layout.ticks[1].x - layout.ticks[0]!.x : 100));
      }}
    >
      <span className="ruler__playhead" style={{ left: layout.playheadX - headerWidth }} aria-hidden="true" />
      {layout.ticks.map((tick) => (
        <span
          key={tick.at}
          className={tick.major ? 'ruler__tick ruler__tick--major' : 'ruler__tick'}
          style={{ left: tick.x - headerWidth }}
        >
          {tick.major ? `${tick.at}s` : ''}
        </span>
      ))}
    </div>
  );
}
