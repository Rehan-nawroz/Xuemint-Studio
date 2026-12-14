import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { CueRow } from './CueRow.js';

export function CaptionsPanel({ store, dir }: { store: StoreApi<EditorState>; dir: string }) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const [message, setMessage] = useState<string | null>(null);
  const addCueRef = useRef<HTMLButtonElement | null>(null);
  const t = useT();
  if (project === null) return null;
  const track = project.tracks.find((candidate) => candidate.kind === 'caption');
  const clips = track === undefined ? [] : [...track.clips].sort((a, b) => a.start - b.start);

  function addCue(): void {
    if (track === undefined) return;
    void store.getState().apply([
      { op: 'clip.add', args: { trackId: track.id, start: playhead, duration: 1, text: { value: t('captions.newCaption') } } },
    ]);
  }

  function addTrack(): void {
    void store.getState().apply([{ op: 'track.add', args: { kind: 'caption' } }]);
  }

  function splitAtPlayhead(): void {
    const cue = clips.find((clip) => clip.start < playhead && playhead < clip.start + clip.duration);
    if (cue === undefined) return;
    void store.getState().apply([{ op: 'clip.split', args: { clipId: cue.id, at: playhead } }]);
  }

  async function importFile(file: File): Promise<void> {
    const text = await file.text();
    const response = await fetch(`api/projects/${encodeURIComponent(dir)}/subtitles/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-xuemint-studio': '1' },
      body: JSON.stringify({ format: 'srt', text }),
    });
    if (!response.ok) {
      setMessage(t('captions.importFailed', { status: response.status }));
      return;
    }
    const payload = (await response.json()) as { project: NonNullable<EditorState['project']>; history: EditorState['history'] };
    store.setState({ project: payload.project, history: payload.history });
    const count = payload.project.tracks.filter((candidate) => candidate.kind === 'caption').flatMap((candidate) => candidate.clips).length;
    setMessage(t('captions.importedCues', { count }));
  }

  return (
    <section className="captions" aria-label={t('captions.title')}>
      <header className="captions__header">
        <h3>{t('captions.title')}</h3>
        <div className="captions__actions">
          <button ref={addCueRef} type="button" disabled={track === undefined} onClick={addCue}>{t('captions.addCue')}</button>
          <button type="button" disabled={track === undefined} onClick={splitAtPlayhead}>{t('captions.splitCue')}</button>
          <label className="captions__import">
            {t('common.import')}
            <input
              type="file"
              accept=".srt,.vtt,text/plain"
              aria-label={t('common.import')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file !== undefined) void importFile(file);
              }}
            />
          </label>
          <a href={`api/projects/${encodeURIComponent(dir)}/subtitles?format=srt`} download>
            {t('captions.downloadSrt')}
          </a>
        </div>
      </header>
      {message === null ? null : <p className="captions__message">{message}</p>}
      {track === undefined ? (
        <>
          <p className="captions__empty">{t('captions.emptyTrack')}</p>
          <button type="button" onClick={addTrack}>{t('captions.addTrack')}</button>
        </>
      ) : (
        <div className="captions__cues">
          {clips.length === 0 ? <p className="captions__empty">{t('captions.noCues')}</p> : null}
          {clips.map((clip, index) => (
            <CueRow
              key={clip.id}
              clip={clip}
              index={index}
              store={store}
              onDelete={() => {
                void store.getState().apply([{ op: 'clip.remove', args: { clipId: clip.id } }]).then(() => addCueRef.current?.focus());
              }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
