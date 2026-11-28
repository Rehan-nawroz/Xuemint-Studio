import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { FilmSection } from './FilmSection.js';
import { ClipSection } from './ClipSection.js';
import { TextSection } from './TextSection.js';
import { TrackSection } from './TrackSection.js';

export function Inspector({ store }: { store: StoreApi<EditorState> }) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  if (project === null) return null;

  const selectedTrack = selection === null ? undefined : project.tracks.find((track) => track.id === selection.trackId);
  const selectedClip = selectedTrack === undefined || selection === null
    ? undefined
    : selectedTrack.clips.find((clip) => clip.id === selection.clipId);

  return (
    <div className="inspector">
      <FilmSection project={project} store={store} />
      {selectedTrack === undefined || selectedClip === undefined ? null : (
        <>
          <ClipSection clip={selectedClip} track={selectedTrack} store={store} />
          <TextSection clip={selectedClip} store={store} />
          <TrackSection track={selectedTrack} store={store} />
        </>
      )}
    </div>
  );
}
