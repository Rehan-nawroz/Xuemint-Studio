import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { describeError } from '../api/client.js';
import { Button } from '../components/Button.js';
import { useT } from '../i18n/index.js';
import type { EditorState } from '../store/editor.js';
import { useTask } from '../tasks/useTask.js';

type FilmSummary = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  frames: number;
  timecode: string;
  tracks: number;
  clips: number;
  captions: number;
  transitions: number;
  missingFiles: string[];
  issues: Array<{ kind: string; message: string }>;
};


function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  return [hours, minutes, rest].map((part) => String(part).padStart(2, '0')).join(':');
}

type CompareResult = {
  comparison?: { mean: number; min: number; max: number; durationDiff: number; worst: Array<{ start: number; end: number; meanCorr: number }> };
  cuts?: { cuts: Array<{ t: number; diff: number }> };
};

export function FilmPanel({ store, dir }: { store: StoreApi<EditorState>; dir: string }) {
  const project = useStore(store, (state) => state.project);
  const playhead = useStore(store, (state) => state.playhead);
  const [summary, setSummary] = useState<FilmSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [still, setStill] = useState<string | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [count, setCount] = useState(12);
  const [busy, setBusy] = useState(false);
  const [compareFile, setCompareFile] = useState('out/film.mp4');
  const [compareRef, setCompareRef] = useState('');
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const task = useTask(store);
  const revision = project?.revision ?? 0;

  useEffect(() => {
    let live = true;
    setError(null);
    store.getState().client
      .get<FilmSummary>(`api/projects/${encodeURIComponent(dir)}/film`)
      .then((next) => {
        if (live) setSummary(next);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [store, dir, revision]);

  const progress = task.event?.type === 'progress' ? task.event : null;
  const done = task.event?.type === 'done' ? task.event : null;
  const running = task.taskId !== null && task.event?.type !== 'done' && task.event?.type !== 'error' && task.event?.type !== 'cancelled';

  useEffect(() => {
    if (done === null) return;
    const result = done.result as { path?: unknown; name?: unknown } | null;
    if (typeof result?.name === 'string') setSheet(result.name);
  }, [done]);

  async function grab(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const created = await store.getState().client.post<{ path: string }>(
        `api/projects/${encodeURIComponent(dir)}/film/still`,
        { at: playhead, width: 960 },
      );
      setStill(created.path);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  function makeSheet(): void {
    setSheet(null);
    void task.start(`api/projects/${encodeURIComponent(dir)}/film/contact-sheet`, { count, columns: 4, width: 320 });
  }

  async function runCompare(): Promise<void> {
    setCompareBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = { file: compareFile.trim(), detectCuts: true };
      if (compareRef.trim() !== '') payload.reference = compareRef.trim();
      const result = await store.getState().client.post<CompareResult>(
        `api/projects/${encodeURIComponent(dir)}/film/compare`,
        payload,
      );
      setCompareResult(result);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setCompareBusy(false);
    }
  }

  const t = useT();
  if (project === null) return null;
  const duration = summary?.duration ?? 0;
  const frame = Math.round(playhead * project.fps);

  return (
    <section className="film-panel" aria-label={t('film.title')}>
      <header className="film-panel__head">
        <h3>{t('film.title')}</h3>
        <span>{summary === null ? t('film.reading') : <bdi>{summary.width} × {summary.height}</bdi>}</span>
      </header>
      {error === null ? null : <p className="film-panel__error" role="alert">{error}</p>}
      <dl className="film-panel__grid">
        <div><dt>{t('film.duration')}</dt><dd>{clock(duration)}</dd></div>
        <div><dt>{t('film.timecode')}</dt><dd>{summary?.timecode ?? '00:00:00:00'}</dd></div>
        <div><dt>{t('film.frame')}</dt><dd>{frame} / {summary?.frames ?? 0}</dd></div>
        <div><dt>{t('film.rate')}</dt><dd><bdi>{t('common.fps', { fps: project.fps })}</bdi></dd></div>
        <div><dt>{t('film.tracks')}</dt><dd>{summary?.tracks ?? project.tracks.length}</dd></div>
        <div><dt>{t('film.clips')}</dt><dd>{summary?.clips ?? 0}</dd></div>
        <div><dt>{t('film.captions')}</dt><dd>{summary?.captions ?? 0}</dd></div>
        <div><dt>{t('film.transitions')}</dt><dd>{summary?.transitions ?? 0}</dd></div>
      </dl>
      <div className="film-panel__actions">
        <Button variant="ghost" onClick={() => void grab()} disabled={busy}>
          {busy ? t('film.grabbing') : t('film.grabFrame')}
        </Button>
        <select aria-label={t('film.contactSheet')} value={count} onChange={(changed) => setCount(Number(changed.target.value))}>
          {[6, 12, 24].map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <Button variant="ghost" onClick={makeSheet} disabled={running || duration === 0}>{t('film.contactSheet')}</Button>
        {running ? <Button variant="ghost" onClick={() => void task.cancel()}>{t('common.cancel')}</Button> : null}
      </div>
      {progress === null ? null : (
        <p className="film-panel__progress" role="status">
          {progress.message ?? t('export.render')} {progress.done ?? 0}/{progress.total ?? count}
        </p>
      )}
      {task.error === null ? null : <p className="film-panel__error" role="alert">{task.error}</p>}
      {still === null ? null : (
        <div className="film-panel__result">
          <span>{t('film.stillSaved')}</span>
          <Button variant="ghost" onClick={() => window.xuemint?.reveal(still)}>{t('export.reveal')}</Button>
        </div>
      )}
      {sheet === null ? null : (
        <figure className="film-panel__sheet">
          <img src={`api/projects/${encodeURIComponent(dir)}/film/cache/${encodeURIComponent(sheet)}`} alt={t('film.contactSheet')} />
          <figcaption>
            <span>{t('film.contactSheet')}</span>
            <Button variant="ghost" onClick={() => window.xuemint?.reveal(`${dir}/.xuemint/cache/film/${sheet}`)}>{t('export.reveal')}</Button>
          </figcaption>
        </figure>
      )}
      <div className="film-panel__readiness">
        <h4>{t('film.readiness')}</h4>
        {summary === null ? <p>{t('film.reading')}</p> : summary.issues.length === 0 ? (
          <p className="film-panel__ok">{t('film.readyToRender')}</p>
        ) : (
          <ul>
            {summary.issues.map((issue, index) => <li key={`${issue.kind}-${index}`}>{issue.message}</li>)}
          </ul>
        )}
      </div>
      <div className="film-panel__compare">
        <h4>{t('film.compareTitle')}</h4>
        <div className="film-panel__actions">
          <input
            type="text"
            aria-label={t('film.compareFile')}
            value={compareFile}
            onChange={(event) => setCompareFile(event.target.value)}
            placeholder="out/film.mp4"
          />
          <input
            type="text"
            aria-label={t('film.compareReference')}
            value={compareRef}
            onChange={(event) => setCompareRef(event.target.value)}
            placeholder="assets/ref.mp4"
          />
          <Button variant="ghost" onClick={() => void runCompare()} disabled={compareBusy || compareFile.trim() === ''}>
            {compareBusy ? t('film.compareRunning') : t('film.compareRun')}
          </Button>
        </div>
        {compareResult?.comparison === undefined ? null : (
          <p className="film-panel__ok">
            {t('film.compareResult', {
              mean: compareResult.comparison.mean,
              min: compareResult.comparison.min,
              max: compareResult.comparison.max,
            })}
          </p>
        )}
        {compareResult?.cuts === undefined ? null : (
          <p className="film-panel__ok">
            {t('film.compareCuts', { count: compareResult.cuts.cuts.length })}
          </p>
        )}
      </div>
    </section>
  );
}