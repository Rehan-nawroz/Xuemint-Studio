import { useState } from 'react';
import { useStore } from 'zustand';
import { snapRange } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useJob } from './useJob.js';
import { Button } from '../components/Button.js';
import { VoiceDialog } from './VoiceDialog.js';

declare global {
  interface Window {
    mintdit?: { reveal(path: string): void };
  }
}

export function ExportPanel({ store, dir }: { store: StoreApi<EditorState>; dir: string }) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const [preset, setPreset] = useState('720p');
  const [loudness, setLoudness] = useState('');
  const [filename, setFilename] = useState('');
  const [poster, setPoster] = useState<string | null>(null);
  const [posterError, setPosterError] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [rangeOn, setRangeOn] = useState(false);
  const [rangeIn, setRangeIn] = useState(0);
  const [rangeOut, setRangeOut] = useState(0);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const { jobId, event, error, start, cancel } = useJob(store, dir);
  if (project === null) return null;

  const duration = Math.max(0, ...project.tracks.flatMap((track) => track.clips.map((clip) => clip.start + clip.duration)));
  const chosenRange = rangeOn ? snapRange({ start: rangeIn, end: rangeOut }, project.fps) : null;
  const span = chosenRange === null ? duration : Math.max(0, chosenRange.end - chosenRange.start);
  const totalFrames = Math.max(1, Math.round(span * project.fps));
  const progress = event?.type === 'progress' ? event : null;
  const done = event?.type === 'done' ? event : null;
  const running = jobId !== null && event?.type !== 'done' && event?.type !== 'error' && event?.type !== 'cancelled';
  const eta = progress === null ? null : Math.max(0, Math.round((totalFrames - progress.frame) / project.fps));

  function render(): void {
    setRangeError(null);
    if (rangeOn && (chosenRange === null || chosenRange.end <= chosenRange.start)) {
      setRangeError('Set a range with an end after its start.');
      return;
    }
    const lufs = loudness.trim() === '' ? undefined : Number(loudness);
    void start({
      preset,
      ...(chosenRange === null ? {} : { range: chosenRange }),
      ...(lufs === undefined || !Number.isFinite(lufs) ? {} : { loudness: lufs }),
      ...(filename.trim() === '' ? {} : { filename: filename.trim() }),
    });
  }

  async function makePoster(): Promise<void> {
    setPosterError(null);
    try {
      const created = await store.getState().client.post<{ path: string }>(
        `api/projects/${encodeURIComponent(dir)}/stills`,
        { at: playhead },
      );
      setPoster(created.path);
    } catch (failure) {
      setPosterError(failure instanceof Error ? failure.message : 'The poster failed.');
    }
  }

  return (
    <section className="export" aria-label="Export">
      <header className="export__head">
        <h3>Render film</h3>
        <span>MP4 · H.264</span>
      </header>
      <div className="field-row">
        <label className="field">
          <span className="field__label">Preset</span>
          <select className="field__input" value={preset} onChange={(changed) => setPreset(changed.target.value)}>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="vertical-1080">Vertical 1080</option>
            <option value="square-1080">Square 1080</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">Loudness</span>
          <input
            className="field__input"
            type="number"
            aria-label="Loudness"
            placeholder="-14"
            value={loudness}
            onChange={(changed) => setLoudness(changed.target.value)}
          />
        </label>
      </div>
      <div className="export__range">
        <label className="export__range-toggle">
          <input
            type="checkbox"
            checked={rangeOn}
            onChange={(changed) => {
              setRangeError(null);
              setRangeOn(changed.target.checked);
              if (changed.target.checked) {
                setRangeIn(0);
                setRangeOut(Number(duration.toFixed(3)));
              }
            }}
          />
          <span>Export a range</span>
        </label>
        {rangeOn ? (
          <div className="field-row">
            <label className="field">
              <span className="field__label">In</span>
              <input
                className="field__input"
                type="number"
                min={0}
                max={duration}
                step={1 / project.fps}
                aria-label="Range in"
                value={rangeIn}
                onChange={(changed) => setRangeIn(Number(changed.target.value))}
              />
            </label>
            <label className="field">
              <span className="field__label">Out</span>
              <input
                className="field__input"
                type="number"
                min={0}
                max={duration}
                step={1 / project.fps}
                aria-label="Range out"
                value={rangeOut}
                onChange={(changed) => setRangeOut(Number(changed.target.value))}
              />
            </label>
          </div>
        ) : null}
        {rangeOn ? (
          <div className="export__range-actions">
            <Button onClick={() => setRangeIn(Math.min(playhead, rangeOut))}>Set in</Button>
            <Button onClick={() => setRangeOut(Math.max(playhead, rangeIn))}>Set out</Button>
            <span>{span.toFixed(2)}s · {totalFrames} frames</span>
          </div>
        ) : null}
        {rangeError === null ? null : <p className="export__error">{rangeError}</p>}
      </div>
      <label className="field">
        <span className="field__label">Filename</span>
        <input
          className="field__input"
          aria-label="Filename"
          placeholder={`${project.name.toLowerCase()}-${preset}`}
          value={filename}
          onChange={(changed) => setFilename(changed.target.value)}
        />
      </label>
      <div className="export__actions">
        <Button variant="primary" onClick={render} disabled={running}>Render</Button>
        {running ? <Button onClick={() => void cancel()}>Cancel</Button> : null}
        <Button onClick={() => void makePoster()}>Poster</Button>
        <Button onClick={() => setVoiceOpen(true)}>Voice-over</Button>
      </div>
      {progress === null ? null : (
        <div className="export__progress">
          <div
            role="progressbar"
            aria-label="Render progress"
            aria-valuemin={0}
            aria-valuemax={totalFrames}
            aria-valuenow={progress.frame}
          >
            <span style={{ width: `${Math.min(100, Math.round((progress.frame / totalFrames) * 100))}%` }} />
          </div>
          <p>
            {Math.min(100, Math.round((progress.frame / totalFrames) * 100))}%
            {eta === null ? '' : ` · about ${eta}s left`}
          </p>
        </div>
      )}
      {done === null ? null : (
        <div className="export__done">
          <code>{done.path}</code>
          {window.mintdit === undefined ? null : (
            <Button onClick={() => window.mintdit?.reveal(done.path)}>Reveal</Button>
          )}
        </div>
      )}
      {event?.type === 'cancelled' ? <p className="export__note">Render cancelled.</p> : null}
      {event?.type === 'error' ? <p className="export__error">{event.message}</p> : null}
      {error === null ? null : <p className="export__error">{error}</p>}
      {poster === null ? null : <p className="export__done">Poster <code>{poster}</code></p>}
      {posterError === null ? null : <p className="export__error">{posterError}</p>}
      {voiceOpen ? <VoiceDialog store={store} dir={dir} onClose={() => setVoiceOpen(false)} /> : null}
    </section>
  );
}