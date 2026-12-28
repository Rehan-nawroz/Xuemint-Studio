import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { formatHasAlpha, snapRange, type Compressor } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useJob, type StartJob } from './useJob.js';
import { useQueue, type QueueJob } from './useQueue.js';
import { describeError } from '../api/client.js';
import { Button } from '../components/Button.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { VoiceDialog } from './VoiceDialog.js';

const EXPORT_FORMAT_OPTIONS: ReadonlyArray<{ value: string; labelKey: MessageKey }> = [
  { value: 'h264', labelKey: 'export.formatH264' },
  { value: 'h265', labelKey: 'export.formatH265' },
  { value: 'prores', labelKey: 'export.formatProres' },
  { value: 'prores4444', labelKey: 'export.formatProres4444' },
  { value: 'dnxhr', labelKey: 'export.formatDnxhr' },
  { value: 'webm', labelKey: 'export.formatWebm' },
  { value: 'png', labelKey: 'export.formatPng' },
];

const FORMAT_LABEL_KEYS: Record<string, MessageKey> = Object.fromEntries(
  EXPORT_FORMAT_OPTIONS.map((option) => [option.value, option.labelKey]),
);

const WORKER_OPTIONS = ['1', '2', '4', '8'] as const;

const JOB_STATUS_KEYS: Record<QueueJob['status'], MessageKey> = {
  queued: 'export.jobQueued',
  running: 'export.jobRunning',
  done: 'export.jobDone',
  error: 'export.jobError',
  cancelled: 'export.jobCancelled',
};


export function ExportPanel({ store, dir }: { store: StoreApi<EditorState>; dir: string }) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const t = useT();
  const [preset, setPreset] = useState('720p');
  const [format, setFormat] = useState('h264');
  const [alpha, setAlpha] = useState<boolean | null>(null);
  const [loudness, setLoudness] = useState('');
  const [truePeak, setTruePeak] = useState('');
  const [masterGain, setMasterGain] = useState('');
  const [sampleRate, setSampleRate] = useState('48000');
  const [loudnessRange, setLoudnessRange] = useState('');
  const [compressorOn, setCompressorOn] = useState(false);
  const [compThreshold, setCompThreshold] = useState('-18');
  const [compRatio, setCompRatio] = useState('4');
  const [compAttack, setCompAttack] = useState('20');
  const [compRelease, setCompRelease] = useState('250');
  const [compMakeup, setCompMakeup] = useState('0');
  const [filename, setFilename] = useState('');
  const [poster, setPoster] = useState<string | null>(null);
  const [posterError, setPosterError] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [rangeOn, setRangeOn] = useState(false);
  const [rangeIn, setRangeIn] = useState(0);
  const [rangeOut, setRangeOut] = useState(0);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [workers, setWorkers] = useState('1');
  const [cache, setCache] = useState<{ stills: number; renders: number } | null>(null);
  const [cacheNote, setCacheNote] = useState<string | null>(null);
  const { jobId, event, error, start, cancel } = useJob(store, dir);
  const queue = useQueue(store, dir);

  const refreshCache = useCallback(async () => {
    try {
      const stats = await store
        .getState()
        .client.get<{ stills?: { count?: number }; renders?: { count?: number } }>(`api/projects/${encodeURIComponent(dir)}/cache`);
      setCache({ stills: stats?.stills?.count ?? 0, renders: stats?.renders?.count ?? 0 });
    } catch {
      // The cache line is informational; a failed read leaves it hidden.
    }
  }, [store, dir]);

  useEffect(() => {
    void refreshCache();
  }, [refreshCache]);

  useEffect(() => {
    if (event?.type === 'done') void refreshCache();
  }, [event, refreshCache]);

  if (project === null) return null;

  const duration = Math.max(0, ...project.tracks.flatMap((track) => track.clips.map((clip) => clip.start + clip.duration)));
  const alphaCapable = formatHasAlpha(format as Parameters<typeof formatHasAlpha>[0]);
  const alphaOn = alpha ?? project.transparentBackground;
  const chosenRange = rangeOn ? snapRange({ start: rangeIn, end: rangeOut }, project.fps) : null;
  const span = chosenRange === null ? duration : Math.max(0, chosenRange.end - chosenRange.start);
  const totalFrames = Math.max(1, Math.round(span * project.fps));
  const progress = event?.type === 'progress' ? event : null;
  const done = event?.type === 'done' ? event : null;
  const running = jobId !== null && event?.type !== 'done' && event?.type !== 'error' && event?.type !== 'cancelled';
  const eta = progress === null ? null : Math.max(0, Math.round((totalFrames - progress.frame) / project.fps));

  function renderOptions(): StartJob | null {
    setRangeError(null);
    if (rangeOn && (chosenRange === null || chosenRange.end <= chosenRange.start)) {
      setRangeError(t('export.rangeError'));
      return null;
    }
    const numberOrNone = (text: string): number | undefined => {
      if (text.trim() === '') return undefined;
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    const lufs = numberOrNone(loudness);
    const peak = numberOrNone(truePeak);
    const gain = numberOrNone(masterGain);
    const lra = numberOrNone(loudnessRange);
    const compressor: Compressor | undefined = compressorOn
      ? {
          threshold: numberOrNone(compThreshold) ?? -18,
          ratio: numberOrNone(compRatio) ?? 4,
          attack: numberOrNone(compAttack) ?? 20,
          release: numberOrNone(compRelease) ?? 250,
          makeup: numberOrNone(compMakeup) ?? 0,
        }
      : undefined;
    const parallel = Number(workers);
    return {
      preset,
      format,
      ...(alphaCapable ? { alpha: alphaOn } : {}),
      ...(chosenRange === null ? {} : { range: chosenRange }),
      ...(lufs === undefined ? {} : { loudness: lufs }),
      ...(peak === undefined ? {} : { truePeak: peak }),
      ...(gain === undefined ? {} : { masterGain: gain }),
      sampleRate: Number(sampleRate),
      ...(lra === undefined ? {} : { loudnessRange: lra }),
      ...(compressor === undefined ? {} : { compressor }),
      ...(filename.trim() === '' ? {} : { filename: filename.trim() }),
      ...(parallel > 1 ? { workers: parallel } : {}),
    };
  }

  function render(): void {
    const options = renderOptions();
    if (options !== null) void start(options);
  }

  async function enqueue(): Promise<void> {
    const options = renderOptions();
    if (options === null) return;
    try {
      await store.getState().client.post(`api/projects/${encodeURIComponent(dir)}/renders`, options);
      setCacheNote(null);
      await queue.refresh();
    } catch (failure) {
      setCacheNote(describeError(failure));
    }
  }

  async function clearCache(): Promise<void> {
    try {
      const stats = await store
        .getState()
        .client.del<{ stills?: { count?: number }; renders?: { count?: number } }>(`api/projects/${encodeURIComponent(dir)}/cache`);
      setCache({ stills: stats?.stills?.count ?? 0, renders: stats?.renders?.count ?? 0 });
      setCacheNote(t('export.cacheCleared'));
    } catch (failure) {
      setCacheNote(describeError(failure));
    }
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
      setPosterError(failure instanceof Error ? failure.message : t('export.posterFailed'));
    }
  }

  return (
    <section className="export" aria-label={t('common.export')}>
      <header className="export__head">
        <h3>{t('export.title')}</h3>
        <span>{t(FORMAT_LABEL_KEYS[format] ?? 'export.formatH264')}</span>
      </header>
      <label className="field">
        <span className="field__label">{t('export.format')}</span>
        <select
          className="field__input"
          aria-label={t('export.format')}
          value={format}
          onChange={(changed) => setFormat(changed.target.value)}
        >
          {EXPORT_FORMAT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
          ))}
        </select>
      </label>
      <label className="export__range-toggle">
        <input
          type="checkbox"
          aria-label={t('export.alpha')}
          checked={alphaCapable && alphaOn}
          disabled={!alphaCapable}
          onChange={(changed) => setAlpha(changed.target.checked)}
        />
        <span>{t('export.alpha')}</span>
      </label>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('export.preset')}</span>
          <select className="field__input" value={preset} onChange={(changed) => setPreset(changed.target.value)}>
            <option value="1080p">1080p</option>
            <option value="720p">720p</option>
            <option value="vertical-1080">{t('export.vertical1080')}</option>
            <option value="square-1080">{t('export.square1080')}</option>
            <option value="portrait-1440">{t('export.portrait1440')}</option>
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('export.loudness')}</span>
          <input
            className="field__input"
            type="number"
            aria-label={t('export.loudness')}
            placeholder="-14"
            value={loudness}
            onChange={(changed) => setLoudness(changed.target.value)}
          />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('export.truePeak')}</span>
          <input
            className="field__input"
            type="number"
            aria-label={t('export.truePeak')}
            placeholder="-1.5"
            value={truePeak}
            onChange={(changed) => setTruePeak(changed.target.value)}
          />
        </label>
        <label className="field">
          <span className="field__label">{t('export.masterGain')}</span>
          <input
            className="field__input"
            type="number"
            aria-label={t('export.masterGain')}
            placeholder="0"
            value={masterGain}
            onChange={(changed) => setMasterGain(changed.target.value)}
          />
        </label>
      </div>
      <label className="field">
        <span className="field__label">{t('export.sampleRate')}</span>
        <select
          className="field__input"
          aria-label={t('export.sampleRate')}
          value={sampleRate}
          onChange={(changed) => setSampleRate(changed.target.value)}
        >
          <option value="44100">44.1 kHz</option>
          <option value="48000">48 kHz</option>
          <option value="96000">96 kHz</option>
        </select>
      </label>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('export.loudnessRange')}</span>
          <input
            className="field__input"
            type="number"
            aria-label={t('export.loudnessRange')}
            placeholder="7"
            value={loudnessRange}
            onChange={(changed) => setLoudnessRange(changed.target.value)}
          />
        </label>
      </div>
      <label className="export__range-toggle">
        <input
          type="checkbox"
          aria-label={t('export.compressor')}
          checked={compressorOn}
          onChange={(changed) => setCompressorOn(changed.target.checked)}
        />
        <span>{t('export.compressor')}</span>
      </label>
      {compressorOn ? (
        <>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('export.compThreshold')}</span>
              <input
                className="field__input"
                type="number"
                aria-label={t('export.compThreshold')}
                placeholder="-18"
                value={compThreshold}
                onChange={(changed) => setCompThreshold(changed.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">{t('export.compRatio')}</span>
              <input
                className="field__input"
                type="number"
                aria-label={t('export.compRatio')}
                placeholder="4"
                value={compRatio}
                onChange={(changed) => setCompRatio(changed.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">{t('export.compMakeup')}</span>
              <input
                className="field__input"
                type="number"
                aria-label={t('export.compMakeup')}
                placeholder="0"
                value={compMakeup}
                onChange={(changed) => setCompMakeup(changed.target.value)}
              />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('export.compAttack')}</span>
              <input
                className="field__input"
                type="number"
                aria-label={t('export.compAttack')}
                placeholder="20"
                value={compAttack}
                onChange={(changed) => setCompAttack(changed.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">{t('export.compRelease')}</span>
              <input
                className="field__input"
                type="number"
                aria-label={t('export.compRelease')}
                placeholder="250"
                value={compRelease}
                onChange={(changed) => setCompRelease(changed.target.value)}
              />
            </label>
          </div>
        </>
      ) : null}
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
          <span>{t('export.exportRange')}</span>
        </label>
        {rangeOn ? (
          <div className="field-row">
            <label className="field">
              <span className="field__label">{t('export.in')}</span>
              <input
                className="field__input"
                type="number"
                min={0}
                max={duration}
                step={1 / project.fps}
                aria-label={t('export.rangeIn')}
                value={rangeIn}
                onChange={(changed) => setRangeIn(Number(changed.target.value))}
              />
            </label>
            <label className="field">
              <span className="field__label">{t('export.out')}</span>
              <input
                className="field__input"
                type="number"
                min={0}
                max={duration}
                step={1 / project.fps}
                aria-label={t('export.rangeOut')}
                value={rangeOut}
                onChange={(changed) => setRangeOut(Number(changed.target.value))}
              />
            </label>
          </div>
        ) : null}
        {rangeOn ? (
          <div className="export__range-actions">
            <Button onClick={() => setRangeIn(Math.min(playhead, rangeOut))}>{t('export.setIn')}</Button>
            <Button onClick={() => setRangeOut(Math.max(playhead, rangeIn))}>{t('export.setOut')}</Button>
            <span>{span.toFixed(2)}s · {totalFrames}</span>
          </div>
        ) : null}
        {rangeError === null ? null : <p className="export__error">{rangeError}</p>}
      </div>
      <label className="field">
        <span className="field__label">{t('export.filename')}</span>
        <input
          className="field__input"
          aria-label={t('export.filename')}
          placeholder={`${project.name.toLowerCase()}-${preset}`}
          value={filename}
          onChange={(changed) => setFilename(changed.target.value)}
        />
      </label>
      <label className="field">
        <span className="field__label">{t('export.workers')}</span>
        <select className="field__input" aria-label={t('export.workers')} value={workers} onChange={(changed) => setWorkers(changed.target.value)}>
          {WORKER_OPTIONS.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
      </label>
      <div className="export__actions">
        <Button variant="primary" onClick={render} disabled={running}>{t('export.render')}</Button>
        <Button onClick={() => void enqueue()}>{t('export.addToQueue')}</Button>
        {running ? <Button onClick={() => void cancel()}>{t('common.cancel')}</Button> : null}
        <Button onClick={() => void makePoster()}>{t('export.poster')}</Button>
        <Button onClick={() => setVoiceOpen(true)}>{t('export.voiceOver')}</Button>
      </div>
      <div className="export__queue">
        <h4>{t('export.queue')}</h4>
        {queue.jobs.length === 0 ? (
          <p className="export__note">{t('export.queueEmpty')}</p>
        ) : (
          <ul>
            {queue.jobs.map((job) => (
              <li key={job.id} className={`export__job export__job--${job.status}`}>
                <span className="export__job-name">{job.name}</span>
                <span className="export__job-status">{t(JOB_STATUS_KEYS[job.status])}</span>
                {job.status === 'running' && job.progress !== null ? <span className="export__job-frame">{job.progress.frame}</span> : null}
                {job.status === 'queued' || job.status === 'running' ? (
                  <Button onClick={() => void queue.cancel(job.id)}>{t('common.cancel')}</Button>
                ) : null}
                {job.status === 'done' && window.xuemint !== undefined ? (
                  <Button onClick={() => window.xuemint?.reveal(job.outPath)}>{t('export.reveal')}</Button>
                ) : null}
                {job.status === 'error' && job.error !== null ? <span className="export__error">{job.error.message}</span> : null}
              </li>
            ))}
          </ul>
        )}
        {queue.error === null ? null : <p className="export__error">{queue.error}</p>}
      </div>
      <div className="export__cache">
        {cache === null ? null : <p className="export__note">{t('export.cacheStats', { stills: cache.stills, renders: cache.renders })}</p>}
        <Button onClick={() => void clearCache()}>{t('export.clearCache')}</Button>
        {cacheNote === null ? null : <p className="export__note">{cacheNote}</p>}
      </div>
      {progress === null ? null : (
        <div className="export__progress">
          <div
            role="progressbar"
            aria-label={t('export.render')}
            aria-valuemin={0}
            aria-valuemax={totalFrames}
            aria-valuenow={progress.frame}
          >
            <span style={{ width: `${Math.min(100, Math.round((progress.frame / totalFrames) * 100))}%` }} />
          </div>
          <p>
            {Math.min(100, Math.round((progress.frame / totalFrames) * 100))}%
            {eta === null ? '' : t('export.etaLeft', { eta })}
          </p>
        </div>
      )}
      {done === null ? null : (
        <div className="export__done">
          <code>{done.path}</code>
          {window.xuemint === undefined ? null : (
            <Button onClick={() => window.xuemint?.reveal(done.path)}>{t('export.reveal')}</Button>
          )}
        </div>
      )}
      {event?.type === 'cancelled' ? <p className="export__note">{t('export.cancelled')}</p> : null}
      {event?.type === 'error' ? <p className="export__error">{event.message}</p> : null}
      {error === null ? null : <p className="export__error">{error}</p>}
      {poster === null ? null : <p className="export__done">{t('export.poster')} <code>{poster}</code></p>}
      {posterError === null ? null : <p className="export__error">{posterError}</p>}
      {voiceOpen ? <VoiceDialog store={store} dir={dir} onClose={() => setVoiceOpen(false)} /> : null}
    </section>
  );
}