import { newId, type Project } from '@mintdit/schema';
import type { Op } from '../store/editor.js';

export type TitlePlacement = { ops: Op[]; trackId: string; clipId: string; start: number };

function freeStart(project: Project, trackId: string, at: number, duration: number): number {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  let start = Math.max(0, at);
  if (track === undefined) return start;
  for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
    if (start + duration <= clip.start + 1e-6) break;
    if (start < clip.start + clip.duration - 1e-6) start = clip.start + clip.duration;
  }
  return Math.round(start * 1000) / 1000;
}

/** Put a three-second editable title on the first free caption track, creating one when needed. */
export function addTitleOps(project: Project, playhead: number): TitlePlacement {
  const existing = project.tracks.find((track) => track.kind === 'caption' && !track.locked);
  const trackId = existing?.id ?? newId('trk');
  const clipId = newId('clp');
  const ops: Op[] = [];
  if (existing === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  const start = freeStart(project, trackId, playhead, 3);
  const fontSize = Math.round(Math.min(160, Math.max(56, project.height * 0.09)));
  ops.push({
    op: 'clip.add',
    args: {
      id: clipId,
      trackId,
      assetId: null,
      start,
      duration: 3,
      text: {
        value: 'Your title',
        fontFamily: 'Arial Black',
        fontSize,
        bold: true,
        color: '#FFFFFF',
        letterSpacing: 1,
        outlineColor: '#000000',
        outlineWidth: 4,
        shadow: 2,
        shadowColor: '#000000',
        animation: 'rise',
      },
    },
  });
  return { ops, trackId, clipId, start };
}
