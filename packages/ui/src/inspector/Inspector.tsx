import type { StoreApi } from 'zustand';
import { useStore } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { ClipSection } from './ClipSection.js';
import { FilmSection } from './FilmSection.js';
import { TextSection } from './TextSection.js';
import { TrackSection } from './TrackSection.js';
import { ProjectInfo } from './ProjectInfo.js';

export function Inspector({
  store,
  dir = '',
  onSettings,
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  onSettings?: () => void;
}) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  if (project === null) return null;

  const selectedTrack = selection === null ? undefined : project.tracks.find((track) => track.id === selection.trackId);
  const selectedClip = selectedTrack === undefined || selection === null
    ? undefined
    : selectedTrack.clips.find((clip) => clip.id === selection.clipId);

  return (
    <div className="inspector">
      <ProjectInfo project={project} dir={dir} onEdit={onSettings} />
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
