import type { HistorySummary, Project, ProjectPayload } from '@xuemint/schema';
import { create, type StoreApi } from 'zustand';
import { StudioError, describeError, type StudioApi } from '../api/client.js';

export type Op = { op: string; args: Record<string, unknown> };
export type EditorNotice = { kind: 'info' | 'error'; message: string };
export type Selection = { trackId: string; clipId: string };

export type EditorState = {
  client: StudioApi;
  status: 'idle' | 'loading' | 'ready' | 'error';
  project: Project | null;
  history: HistorySummary[];
  selection: Selection | null;
  /** The layer group whose editor is open in the inspector, or null when a clip (or nothing) is selected. */
  selectedGroupId: string | null;
  playhead: number;
  playing: boolean;
  zoom: number;
  /** When on, dragging and trimming clips snap to the timeline's markers and beats. */
  snapMarkers: boolean;
  /** The composition the timeline is editing, or null for the root film. */
  editingComp: string | null;
  notice: EditorNotice | null;
  load(dir: string): Promise<void>;
  apply(ops: Op[], options?: { quiet?: boolean }): Promise<boolean>;
  reload(): Promise<void>;
  poll(): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  select(trackId: string, clipId: string): void;
  selectGroup(groupId: string | null): void;
  clearSelection(): void;
  seek(at: number): void;
  toggle(): void;
  stop(): void;
  setZoom(zoom: number): void;
  toggleSnapMarkers(): void;
  setEditingComp(compId: string | null): void;
  notify(kind: 'info' | 'error', message: string): void;
};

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
        set({ notice: { kind: 'error', message: describeError(error) } });
      }
    }

    /** Refresh the document but keep a selection whose clip still exists. */
    async function refresh(): Promise<void> {
      const selection = get().selection;
      const payload = await client.get<ProjectPayload>(path());
      const tracks = [...payload.project.tracks, ...(payload.project.compositions ?? []).flatMap((comp) => comp.tracks)];
      const exists =
        selection !== null &&
        tracks.some(
          (track) => track.id === selection.trackId && track.clips.some((clip) => clip.id === selection.clipId),
        );
      const editing = get().editingComp;
      const editingExists = editing !== null && (payload.project.compositions ?? []).some((comp) => comp.id === editing);
      const groupId = get().selectedGroupId;
      const groupExists = groupId !== null && payload.project.groups.some((group) => group.id === groupId);
      set({
        project: payload.project,
        history: payload.history,
        status: 'ready',
        selection: exists ? selection : null,
        selectedGroupId: groupExists ? groupId : null,
        editingComp: editingExists ? editing : null,
      });
    }

    return {
      client,
      status: 'idle',
      project: null,
      history: [],
      selection: null,
      selectedGroupId: null,
      playhead: 0,
      playing: false,
      zoom: 1,
      snapMarkers: false,
      editingComp: null,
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
            selectedGroupId: null,
            playhead: 0,
            playing: false,
            editingComp: null,
          });
        } catch (error) {
          set({ status: 'error', notice: { kind: 'error', message: describeError(error) } });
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
              await refresh();
            } catch {
              // Keep the old copy; the notice still explains what happened.
            }
          }
          set({
            notice: {
              kind: 'error',
              message: stale
                ? 'The project changed on disk; the latest revision is shown. Reload to start from it.'
                : describeError(error),
            },
          });
          return false;
        }
      },

      async reload() {
        try {
          await refresh();
          set({ notice: null });
        } catch (error) {
          set({ notice: { kind: 'error', message: describeError(error) } });
        }
      },

      async poll() {
        const project = get().project;
        if (project === null || get().playing) return;
        try {
          const payload = await client.get<ProjectPayload>(path());
          if (payload.project.revision === project.revision) return;
          const groupId = get().selectedGroupId;
          const groupExists = groupId !== null && payload.project.groups.some((group) => group.id === groupId);
          set({ project: payload.project, history: payload.history, selectedGroupId: groupExists ? groupId : null });
        } catch {
          // A poll is best-effort; the next one tries again.
        }
      },

      undo() {
        return move('/undo');
      },

      redo() {
        return move('/redo');
      },

      select(trackId, clipId) {
        set({ selection: { trackId, clipId }, selectedGroupId: null });
      },

      selectGroup(groupId) {
        set(groupId === null ? { selectedGroupId: null } : { selectedGroupId: groupId, selection: null });
      },

      clearSelection() {
        set({ selection: null, selectedGroupId: null });
      },

      seek(at) {
        set({ playhead: Math.max(0, at) });
      },

      toggle() {
        set({ playing: !get().playing });
      },

      stop() {
        set({ playing: false });
      },

      setZoom(zoom) {
        set({ zoom: Math.min(8, Math.max(0.1, zoom)) });
      },

      toggleSnapMarkers() {
        set({ snapMarkers: !get().snapMarkers });
      },

      setEditingComp(compId) {
        set({ editingComp: compId, selection: null, selectedGroupId: null, playhead: 0 });
      },

      notify(kind, message) {
        set({ notice: { kind, message } });
      },
    };
  });
}
