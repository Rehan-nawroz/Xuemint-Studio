import { useEffect, useState, type FormEvent } from 'react';
import type { ProjectSummary } from '@mintdit/schema';
import { describeError, type StudioApi } from '../api/client.js';
import { Button } from '../components/Button.js';

export function NewProjectDialog({
  client,
  onCreated,
  onClose,
}: {
  client: StudioApi;
  onCreated: (project: ProjectSummary) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [width, setWidth] = useState(1080);
  const [height, setHeight] = useState(1920);
  const [fps, setFps] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) onClose();
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, onClose]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body = await client.post<{ project: ProjectSummary }>('api/projects', {
        name: trimmed,
        width,
        height,
        fps,
      });
      onCreated(body.project);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="scrim">
      <form className="dialog" role="dialog" aria-modal="true" aria-label="New film" onSubmit={(event) => void submit(event)}>
        <h2 className="dialog__title">New film</h2>
        <label className="field" htmlFor="project-name">
          <span>Name</span>
          <input id="project-name" value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </label>
        <div className="dialog__row">
          <label className="field" htmlFor="project-width">
            <span>Width</span>
            <input id="project-width" type="number" min={16} value={width} onChange={(event) => setWidth(Number(event.target.value))} />
          </label>
          <label className="field" htmlFor="project-height">
            <span>Height</span>
            <input id="project-height" type="number" min={16} value={height} onChange={(event) => setHeight(Number(event.target.value))} />
          </label>
          <label className="field" htmlFor="project-fps">
            <span>FPS</span>
            <input id="project-fps" type="number" min={1} max={240} value={fps} onChange={(event) => setFps(Number(event.target.value))} />
          </label>
        </div>
        {error !== null ? (
          <p className="dialog__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog__actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || name.trim() === ''}>
            {busy ? 'Creating…' : 'Create'}
          </Button>
        </div>
      </form>
    </div>
  );
}
