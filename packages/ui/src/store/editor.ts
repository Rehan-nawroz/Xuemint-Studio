import type { HistorySummary, Project, ProjectPayload } from '@mintdit/schema';
import { create, type StoreApi } from 'zustand';
import { StudioError, type StudioApi } from '../api/client.js';

export type Op = { op: string; args: Record<string, unknown> };
export type EditorNotice = { kind: 'info' | 'error'; message: string };
export type Selection = { trackId: string; clipId: string };

export type EditorState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  project: Project | null;
  history: HistorySummary[];
  selection: Selection | null;
  playhead: number;
  playing: boolean;
  zoom: number;
  notice: EditorNotice | null;
  load(dir: string): Promise<void>;
  apply(ops: Op[], options?: { quiet?: boolean }): Promise<boolean>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  select(trackId: string, clipId: string): void;
  seek(at: number): void;
  toggle(): void;
  setZoom(zoom: number): void;
  notify(kind: 'info' | 'error', message: string): void;
};

function describe(error: unknown): string {
  if (error instanceof StudioError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return 'The Studio failed for an unknown reason.';
}

/** The UI's only copy of the document; every change is a batch the server accepts or refuses. */
export function createEditorStore(client: StudioApi): StoreApi<EditorState> {
  const dir = { current: '' };
  const path = (suffix = ''): string => `api/projects/${encodeURIComponent(dir.current)}${suffix}`;

  return create<EditorState>((set, get) => {
    async function move(suffix: '/undo' | '/redo'): Promise<void> {
      if (get().project === null) return;
      try {
        const payload = await client.post<ProjectPayload>(path(suffix), {});
        set({ project: payload.project, history: payload.history, status: 'ready', notice: null });
      } catch (error) {
        set({ notice: { kind: 'error', message: describe(error) } });
      }
    }

    return {
      status: 'idle',
      project: null,
      history: [],
      selection: null,
      playhead: 0,
      playing: false,
      zoom: 1,
      notice: null,

      async load(nextDir) {
        dir.current = nextDir;
        set({ status: 'loading', notice: null });
        try {
          const payload = await client.get<ProjectPayload>(path());
          set({
            project: payload.project,
            history: payload.history,
            status: 'ready',
            selection: null,
            playhead: 0,
            playing: false,
          });
        } catch (error) {
          set({ status: 'error', notice: { kind: 'error', message: describe(error) } });
        }
      },

      async apply(ops, options = {}) {
        const project = get().project;
        if (project === null) return false;
        try {
          const payload = await client.post<ProjectPayload>(path('/ops'), { ops, baseRevision: project.revision });
          set({ project: payload.project, history: payload.history, status: 'ready' });
          if (options.quiet !== true) set({ notice: null });
          return true;
        } catch (error) {
          const stale = error instanceof StudioError && error.code === 'STALE_REVISION';
          if (stale) {
            try {
              const payload = await client.get<ProjectPayload>(path());
              set({ project: payload.project, history: payload.history, status: 'ready' });
            } catch {
              // Keep the old copy; the notice still explains what happened.
            }
          }
          set({
            notice: {
              kind: 'error',
              message: stale
                ? 'The project changed since you loaded it; the latest revision is now shown.'
                : describe(error),
            },
          });
          return false;
        }
      },

      undo() {
        return move('/undo');
      },

      redo() {
        return move('/redo');
      },

      select(trackId, clipId) {
        set({ selection: { trackId, clipId } });
      },

      seek(at) {
        set({ playhead: Math.max(0, at) });
      },

      toggle() {
        set({ playing: !get().playing });
      },

      setZoom(zoom) {
        set({ zoom: Math.min(8, Math.max(0.1, zoom)) });
      },

      notify(kind, message) {
        set({ notice: { kind, message } });
      },
    };
  });
}
