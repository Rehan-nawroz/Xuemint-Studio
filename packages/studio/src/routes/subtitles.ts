import { MintditError, newId, type ProjectPayload } from '@mintdit/schema';
import type { ProjectStore } from '@mintdit/core';
import { applyOps, payloadOf } from './ops.js';
import { parseSrt } from '../media/srt.js';

/** Importing replaces the first caption track's clips as one undoable batch. */
export async function replaceCaptions(store: ProjectStore, text: string): Promise<ProjectPayload> {
  const cues = parseSrt(text);
  const project = store.read();
  const caption = project.tracks.find((track) => track.kind === 'caption');
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const trackId = caption?.id ?? newId('trk');
  if (caption === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'caption' } });
  else for (const clip of caption.clips) ops.push({ op: 'clip.remove', args: { clipId: clip.id } });
  for (const [index, cue] of cues.entries()) {
    if (cue.end <= cue.start) {
      throw new MintditError('INVALID_ARGS', `Cue ${index + 1} must end after it starts.`, { cue: index + 1 });
    }
    ops.push({
      op: 'clip.add',
      args: { trackId, start: cue.start, duration: cue.end - cue.start, text: { value: cue.text } },
    });
  }
  if (ops.length === 0) return payloadOf(store);
  return applyOps(store, { ops });
}
