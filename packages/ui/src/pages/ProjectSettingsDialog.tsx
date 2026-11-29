import { useEffect, useState, type FormEvent } from 'react';
import type { StoreApi } from 'zustand';
import type { Project } from '@mintdit/schema';
import { Button } from '../components/Button.js';
import type { EditorState, Op } from '../store/editor.js';

type Draft = { name: string; width: number; height: number; fps: number; background: string };

const PRESETS = [
  { label: '16:9', width: 1920, height: 1080 },
  { label: '9:16', width: 1080, height: 1920 },
  { label: '1:1', width: 1080, height: 1080 },
  { label: '4:5', width: 1080, height: 1350 },
];

function draftOf(project: Project): Draft {
  return { name: project.name, width: project.width, height: project.height, fps: project.fps, background: project.background };
}

export function validateSettings(draft: Draft): string | null {
  if (draft.name.trim() === '') return 'Give the film a name.';
  if (!Number.isInteger(draft.width) || draft.width < 16 || draft.width > 16384) return 'Width must be a whole number from 16 to 16384.';
  if (!Number.isInteger(draft.height) || draft.height < 16 || draft.height > 16384) return 'Height must be a whole number from 16 to 16384.';
  if (!Number.isFinite(draft.fps) || draft.fps < 1 || draft.fps > 240) return 'Frame rate must be between 1 and 240.';
  if (!/^#[0-9A-Fa-f]{6}$/.test(draft.background)) return 'Background must be a six-digit hex colour.';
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

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    const problem = validateSettings(draft);
    if (problem !== null) {
      setError(problem);
      return;
    }
    const current = draftOf(project);
    const next = { ...draft, name: draft.name.trim() };
    const ops: Op[] = [];
    for (const key of ['name', 'width', 'height', 'fps', 'background'] as const) {
      if (next[key] !== current[key]) ops.push({ op: 'project.update', args: { [key]: next[key] } });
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
    else setError('The project could not be updated. Check the notice for the server reason.');
  }

  return (
    <div className="scrim">
      <form className="dialog" role="dialog" aria-modal="true" aria-label="Project settings" onSubmit={(event) => void submit(event)}>
        <header className="dialog__header">
          <h2 className="dialog__title">Project settings</h2>
          <span className="dialog__hint">Saved to this film</span>
        </header>
        <label className="field" htmlFor="settings-name">
          <span>Name</span>
          <input id="settings-name" value={draft.name} onChange={(event) => patch({ name: event.target.value })} autoFocus />
        </label>
        <div className="dialog__row">
          <label className="field" htmlFor="settings-width">
            <span>Width</span>
            <input id="settings-width" type="number" min={16} max={16384} value={draft.width} onChange={(event) => patch({ width: Number(event.target.value) })} />
          </label>
          <label className="field" htmlFor="settings-height">
            <span>Height</span>
            <input id="settings-height" type="number" min={16} max={16384} value={draft.height} onChange={(event) => patch({ height: Number(event.target.value) })} />
          </label>
          <label className="field" htmlFor="settings-fps">
            <span>Frame rate</span>
            <input id="settings-fps" type="number" min={1} max={240} value={draft.fps} onChange={(event) => patch({ fps: Number(event.target.value) })} />
          </label>
        </div>
        <div className="settings-presets" role="group" aria-label="Canvas presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="settings-preset"
              aria-pressed={draft.width === preset.width && draft.height === preset.height}
              onClick={() => patch({ width: preset.width, height: preset.height })}
            >
              <span>{preset.label}</span>
              <small>{preset.width} × {preset.height}</small>
            </button>
          ))}
        </div>
        <label className="field" htmlFor="settings-background">
          <span>Canvas background</span>
          <span className="settings-colour">
            <input id="settings-background" type="color" value={draft.background} onChange={(event) => patch({ background: event.target.value })} />
            <input aria-label="Background hex" value={draft.background} onChange={(event) => patch({ background: event.target.value })} />
          </span>
        </label>
        <p className="dialog__hint">Canvas changes apply to the whole film. Every edit is saved automatically.</p>
        {error !== null ? <p className="dialog__error" role="alert">{error}</p> : null}
        <div className="dialog__actions">
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>
        </div>
      </form>
    </div>
  );
}
