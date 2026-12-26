import type { CSSProperties } from 'react';
import type { TimelineLayout } from './model.js';

/** "Beat 12" for a derived marker, otherwise the marker's name, else "Marker". */
function labelOf(marker: TimelineLayout['markers'][number]): string {
  if (marker.beat !== null) return marker.name === '' ? `#${marker.beat}` : `${marker.beat} ${marker.name}`;
  return marker.name === '' ? '\u2022' : marker.name;
}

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
      {layout.markers.map((marker) => (
        <span
          key={marker.id}
          className={marker.beat === null ? 'ruler__marker' : 'ruler__marker ruler__marker--beat'}
          style={{ left: marker.x - headerWidth, '--marker-color': marker.color } as CSSProperties}
          title={labelOf(marker)}
          data-marker={marker.id}
        />
      ))}
    </div>
  );
}
