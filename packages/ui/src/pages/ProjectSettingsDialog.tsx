import { useEffect, useState, type FormEvent } from 'react';
import type { StoreApi } from 'zustand';
import {
  COLOR_OUTPUTS,
  COLOR_OUTPUT_SPECS,
  COLOR_SPACES,
  COLOR_SPACE_SPECS,
  MASTERING_DISPLAY,
  type ColorOutput,
  type ColorSettings,
  type ColorSpace,
  type Project,
} from '@xuemint/schema';
import { Button } from '../components/Button.js';
import { FILM_FORMATS } from '../app/film-formats.js';
import { en, useT } from '../i18n/index.js';
import type { EditorState, Op } from '../store/editor.js';

type Draft = { name: string; width: number; height: number; fps: number; background: string; transparentBackground: boolean; proxies: boolean; color: ColorSettings };

function draftOf(project: Project): Draft {
  return {
    name: project.name,
    width: project.width,
    height: project.height,
    fps: project.fps,
    background: project.background,
    transparentBackground: project.transparentBackground,
    proxies: project.proxies,
    color: project.color,
  };
}

/** Returns the first problem in the draft, or null when the draft is complete. */
export function validateSettings(
  draft: Draft,
  translate: (
    key:
      | 'projectSettings.errName'
      | 'projectSettings.errWidth'
      | 'projectSettings.errHeight'
      | 'projectSettings.errFps'
      | 'projectSettings.errBg'
      | 'projectSettings.errColor',
  ) => string = (key) => en[key],
): string | null {
  if (draft.name.trim() === '') return translate('projectSettings.errName');
  if (!Number.isInteger(draft.width) || draft.width < 16 || draft.width > 16384) return translate('projectSettings.errWidth');
  if (!Number.isInteger(draft.height) || draft.height < 16 || draft.height > 16384) return translate('projectSettings.errHeight');
  if (!Number.isFinite(draft.fps) || draft.fps < 1 || draft.fps > 240) return translate('projectSettings.errFps');
  if (!/^#[0-9A-Fa-f]{6}$/.test(draft.background)) return translate('projectSettings.errBg');
  const { maxCll, maxFall, masteringDisplay } = draft.color.hdr;
  if (!Number.isInteger(maxCll) || maxCll < 0 || maxCll > 10000) return translate('projectSettings.errColor');
  if (!Number.isInteger(maxFall) || maxFall < 0 || maxFall > 10000) return translate('projectSettings.errColor');
  if (!MASTERING_DISPLAY.test(masteringDisplay)) return translate('projectSettings.errColor');
  return null;
}

export function ProjectSettingsDialog({
  project,
  store,
  onClose,
}: {
  project: Project;
  store: StoreApi<EditorState>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(project));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const translate = useT();

  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) onClose();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, onClose]);

  function patch(next: Partial<Draft>): void {
    setDraft((current) => ({ ...current, ...next }));
  }

  function patchColor(next: Partial<ColorSettings>): void {
    setDraft((current) => ({ ...current, color: { ...current.color, ...next } }));
  }

  function patchHdr(next: Partial<ColorSettings['hdr']>): void {
    setDraft((current) => ({ ...current, color: { ...current.color, hdr: { ...current.color.hdr, ...next } } }));
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const problem = validateSettings(draft, translate);
    if (problem !== null) {
      setError(problem);
      return;
    }
    const current = draftOf(project);
    const next = { ...draft, name: draft.name.trim() };
    const ops: Op[] = [];
    for (const key of ['name', 'width', 'height', 'fps', 'background', 'transparentBackground', 'proxies'] as const) {
      if (next[key] !== current[key]) ops.push({ op: 'project.update', args: { [key]: next[key] } });
    }
    if (JSON.stringify(next.color) !== JSON.stringify(current.color)) {
      ops.push({ op: 'project.update', args: { color: next.color } });
    }
    if (ops.length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await store.getState().apply(ops);
    setBusy(false);
    if (saved) onClose();
    else setError(translate('projectSettings.errUpdate'));
  }

  const hdrOutput = COLOR_OUTPUT_SPECS[draft.color.output].hdr;

  return (
    <div className="scrim">
      <form className="dialog" role="dialog" aria-modal="true" aria-label={translate('projectSettings.title')} noValidate onSubmit={(event) => void submit(event)}>
        <header className="dialog__header">
          <h2 className="dialog__title">{translate('projectSettings.title')}</h2>
          <span className="dialog__hint">{translate('projectSettings.savedToFilm')}</span>
        </header>
        <label className="field" htmlFor="settings-name">
          <span>{translate('projectSettings.name')}</span>
          <input id="settings-name" value={draft.name} onChange={(event) => patch({ name: event.target.value })} autoFocus />
        </label>
        <div className="dialog__row">
          <label className="field" htmlFor="settings-width">
            <span>{translate('projectSettings.width')}</span>
            <input id="settings-width" type="number" min={16} max={16384} value={draft.width} onChange={(event) => patch({ width: Number(event.target.value) })} />
          </label>
          <label className="field" htmlFor="settings-height">
            <span>{translate('projectSettings.height')}</span>
            <input id="settings-height" type="number" min={16} max={16384} value={draft.height} onChange={(event) => patch({ height: Number(event.target.value) })} />
          </label>
          <label className="field" htmlFor="settings-fps">
            <span>{translate('projectSettings.frameRate')}</span>
            <input id="settings-fps" type="number" min={1} max={240} value={draft.fps} onChange={(event) => patch({ fps: Number(event.target.value) })} />
          </label>
        </div>
        <div className="settings-presets" role="group" aria-label={translate('projectSettings.presetsAria')}>
          {FILM_FORMATS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="settings-preset"
              title={preset.label}
              aria-pressed={draft.width === preset.width && draft.height === preset.height}
              onClick={() => patch({ width: preset.width, height: preset.height })}
            >
              <span>{preset.id}</span>
              <small><bdi>{preset.width} × {preset.height}</bdi></small>
            </button>
          ))}
        </div>
        <label className="field" htmlFor="settings-background">
          <span>{translate('projectSettings.background')}</span>
          <span className="settings-colour">
            <input id="settings-background" type="color" value={draft.background} onChange={(event) => patch({ background: event.target.value })} />
            <input aria-label={translate('projectSettings.backgroundHexAria')} value={draft.background} onChange={(event) => patch({ background: event.target.value })} />
          </span>
        </label>
        <label className="field" htmlFor="settings-transparent">
          <span>{translate('projectSettings.transparentBackground')}</span>
          <input
            id="settings-transparent"
            type="checkbox"
            checked={draft.transparentBackground}
            onChange={(event) => patch({ transparentBackground: event.target.checked })}
          />
        </label>
        <label className="field" htmlFor="settings-proxies">
          <span>{translate('projectSettings.proxies')}</span>
          <input
            id="settings-proxies"
            type="checkbox"
            checked={draft.proxies}
            onChange={(event) => patch({ proxies: event.target.checked })}
          />
        </label>
        <fieldset className="settings-colour-group">
          <legend>{translate('projectSettings.color')}</legend>
          <div className="dialog__row">
            <label className="field" htmlFor="settings-working">
              <span>{translate('projectSettings.workingSpace')}</span>
              <select
                id="settings-working"
                value={draft.color.workingSpace}
                onChange={(event) => patchColor({ workingSpace: event.target.value as ColorSpace })}
              >
                {COLOR_SPACES.map((space) => (
                  <option key={space} value={space}>{COLOR_SPACE_SPECS[space].label}</option>
                ))}
              </select>
            </label>
            <label className="field" htmlFor="settings-output">
              <span>{translate('projectSettings.outputSpace')}</span>
              <select
                id="settings-output"
                value={draft.color.output}
                onChange={(event) => patchColor({ output: event.target.value as ColorOutput })}
              >
                {COLOR_OUTPUTS.map((output) => (
                  <option key={output} value={output}>{COLOR_OUTPUT_SPECS[output].label}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field" htmlFor="settings-float">
            <span>{translate('projectSettings.float')}</span>
            <input
              id="settings-float"
              type="checkbox"
              checked={draft.color.float}
              onChange={(event) => patchColor({ float: event.target.checked })}
            />
          </label>
          {hdrOutput ? (
            <div className="dialog__row">
              <label className="field" htmlFor="settings-max-cll">
                <span>{translate('projectSettings.hdrMaxCll')}</span>
                <input
                  id="settings-max-cll"
                  type="number"
                  min={0}
                  max={10000}
                  value={draft.color.hdr.maxCll}
                  onChange={(event) => patchHdr({ maxCll: Number(event.target.value) })}
                />
              </label>
              <label className="field" htmlFor="settings-max-fall">
                <span>{translate('projectSettings.hdrMaxFall')}</span>
                <input
                  id="settings-max-fall"
                  type="number"
                  min={0}
                  max={10000}
                  value={draft.color.hdr.maxFall}
                  onChange={(event) => patchHdr({ maxFall: Number(event.target.value) })}
                />
              </label>
            </div>
          ) : null}
          {hdrOutput ? (
            <label className="field" htmlFor="settings-mastering">
              <span>{translate('projectSettings.masteringDisplay')}</span>
              <input
                id="settings-mastering"
                value={draft.color.hdr.masteringDisplay}
                onChange={(event) => patchHdr({ masteringDisplay: event.target.value })}
              />
            </label>
          ) : null}
        </fieldset>
        <p className="dialog__hint">{translate('settings.projectChangesHint')}</p>
        {error !== null ? <p className="dialog__error" role="alert">{error}</p> : null}
        <div className="dialog__actions">
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>
        </div>
      </form>
    </div>
  );
}
