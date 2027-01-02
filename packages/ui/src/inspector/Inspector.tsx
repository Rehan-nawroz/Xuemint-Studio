import type { StoreApi } from 'zustand';
import type { StudioApi } from '../api/client.js';
import { useStore } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { AudioSection } from './AudioSection.js';
import { ClipSection } from './ClipSection.js';
import { CompSection } from './CompSection.js';
import { TemplateSection } from './TemplateSection.js';
import { FinishingSection } from './FinishingSection.js';
import { KeyframeSection } from './KeyframeSection.js';
import { MatteSection } from './MatteSection.js';
import { ModelSection } from './ModelSection.js';
import { ParticleSection } from './ParticleSection.js';
import { ParentSection } from './ParentSection.js';
import { ClipGroupSection, GroupSection } from './GroupSection.js';
import { LinkSection } from './LinkSection.js';
import { RotoSection } from './RotoSection.js';
import { CameraSection, Scene3dSection } from './Scene3dSection.js';
import { ShapeSection } from './ShapeSection.js';
import { StabilizeSection } from './StabilizeSection.js';
import { SubjectSection } from './SubjectSection.js';
import { WarpSection } from './WarpSection.js';
import { WaveformSection } from './WaveformSection.js';
import { FilmSection } from './FilmSection.js';
import { TextPanel } from './TextPanel.js';
import { TrackSection } from './TrackSection.js';
import { TrackingSection } from './TrackingSection.js';
import { ProjectInfo } from './ProjectInfo.js';
import { useT } from '../i18n/index.js';

export function Inspector({
  store,
  dir = '',
  onSettings,
  client,
}: {
  store: StoreApi<EditorState>;
  dir?: string;
  onSettings?: () => void;
  client?: StudioApi;
}) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const selectedGroupId = useStore(store, (state) => state.selectedGroupId);
  const t = useT();
  if (project === null) return null;
  const selectedGroup = selectedGroupId === null ? undefined : project.groups.find((group) => group.id === selectedGroupId);

  const allTracks = [...project.tracks, ...(project.compositions ?? []).flatMap((comp) => comp.tracks)];
  const selectedTrack = selection === null ? undefined : allTracks.find((track) => track.id === selection.trackId);
  const selectedClip = selectedTrack === undefined || selection === null
    ? undefined
    : selectedTrack.clips.find((clip) => clip.id === selection.clipId);

  if (selectedGroup !== undefined) {
    return (
      <div className="inspector" data-automation-id="inspector">
        <GroupSection group={selectedGroup} project={project} store={store} />
        <LinkSection key={selectedGroup.id} target={{ kind: 'group', groupId: selectedGroup.id }} project={project} store={store} dir={dir} />
        <ProjectInfo project={project} dir={dir} onEdit={onSettings} />
        <FilmSection project={project} store={store} />
      </div>
    );
  }

  if (selectedTrack !== undefined && selectedClip !== undefined && selectedClip.text !== null) {
    return (
      <div className="inspector" data-automation-id="inspector">
        <TextPanel store={store} dir={dir} track={selectedTrack} clip={selectedClip} onDone={() => store.getState().clearSelection()} />
        <TrackSection track={selectedTrack} store={store} />
      </div>
    );
  }

  if (selectedTrack === undefined || selectedClip === undefined) {
    return (
      <div className="inspector" data-automation-id="inspector">
        <ProjectInfo project={project} dir={dir} onEdit={onSettings} />
        <FilmSection project={project} store={store} />
        <CameraSection project={project} store={store} />
      </div>
    );
  }

  return (
    <div className="inspector" data-automation-id="inspector">
      <ClipSection clip={selectedClip} track={selectedTrack} store={store} />
      <details className="inspector__group">
        <summary className="inspector__group-summary">{t('inspector.projectAndCamera')}</summary>
        <div className="inspector__group-body">
          <ProjectInfo project={project} dir={dir} onEdit={onSettings} />
          <FilmSection project={project} store={store} />
          <CameraSection project={project} store={store} />
        </div>
      </details>
      {selectedClip.text === null && !selectedClip.adjustment && !selectedClip.nullObject && (selectedClip.assetId !== null || selectedClip.compId != null || selectedClip.shape !== null || selectedClip.model !== null || selectedClip.particles !== null) ? (
            <Scene3dSection clip={selectedClip} track={selectedTrack} store={store} />
          ) : null}
          {selectedClip.shape === null ? null : (
            <ShapeSection clip={selectedClip} track={selectedTrack} store={store} />
          )}
          {selectedClip.model === null ? null : (
            <ModelSection clip={selectedClip} track={selectedTrack} store={store} />
          )}
          {selectedClip.particles === null ? null : (
            <ParticleSection clip={selectedClip} track={selectedTrack} store={store} />
          )}
          {selectedClip.waveform === null ? null : (
            <WaveformSection clip={selectedClip} track={selectedTrack} store={store} />
          )}
          {selectedClip.assetId === null ? null : (
            <TrackingSection clip={selectedClip} track={selectedTrack} project={project} store={store} dir={dir} />
          )}
          {selectedClip.assetId === null ? null : (
            <StabilizeSection key={`stabilize-${selectedClip.id}`} clip={selectedClip} track={selectedTrack} project={project} store={store} dir={dir} />
          )}
          {selectedClip.assetId === null ? null : (
            <SubjectSection key={`subject-${selectedClip.id}`} clip={selectedClip} track={selectedTrack} project={project} store={store} dir={dir} />
          )}
          {selectedClip.assetId === null ? null : (
            <WarpSection key={`warp-${selectedClip.id}`} clip={selectedClip} track={selectedTrack} store={store} />
          )}
          <ParentSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
          <ClipGroupSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
          {selectedClip.text === null && !selectedClip.adjustment ? (
            <LinkSection key={`link-${selectedClip.id}`} target={{ kind: 'clip', clipId: selectedClip.id }} project={project} store={store} dir={dir} />
          ) : null}
          {selectedClip.compId == null ? null : (
            <CompSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
          )}
          <TemplateSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
          <MatteSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
          {selectedClip.adjustment ? null : (
            <>
              {selectedClip.nullObject ? null : (
                <>
                  <AudioSection clip={selectedClip} track={selectedTrack} project={project} store={store} />
                  <RotoSection clip={selectedClip} track={selectedTrack} store={store} />
                </>
              )}
              <KeyframeSection clip={selectedClip} track={selectedTrack} store={store} />
            </>
          )}
          <FinishingSection clip={selectedClip} track={selectedTrack} store={store} dir={dir} project={project} client={client} />
      <TrackSection track={selectedTrack} store={store} />
    </div>
  );
}
