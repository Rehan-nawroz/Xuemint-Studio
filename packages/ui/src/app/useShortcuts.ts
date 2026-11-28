import { useEffect } from 'react';
import { durationOf, type Clip, type Project } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState, Selection } from '../store/editor.js';

function editable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
}

export function clipFor(project: Project, selection: Selection | null, playhead: number): Clip | undefined {
  const clips = project.tracks.flatMap((track) => track.clips);
  if (selection !== null) return clips.find((clip) => clip.id === selection.clipId);
  return clips.find((clip) => clip.start <= playhead && playhead < clip.start + clip.duration);
}

/** The editor's single key map: transport, edit, history and zoom. */
export function useShortcuts(store: StoreApi<EditorState>): void {
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (editable(event.target) || event.altKey) return;
      const state = store.getState();
      const project = state.project;
      if (project === null) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'z') {
        event.preventDefault();
        void (event.shiftKey ? state.redo() : state.undo());
        return;
      }
      if (mod) return;

      const clip = clipFor(project, state.selection, state.playhead);
      if (event.key === ' ') {
        event.preventDefault();
        if (!state.playing && state.playhead >= durationOf(project)) state.seek(0);
        state.toggle();
      } else if (key === 's') {
        if (clip === undefined || state.playhead <= clip.start || state.playhead >= clip.start + clip.duration) return;
        event.preventDefault();
        void state.apply([{ op: 'clip.split', args: { clipId: clip.id, at: state.playhead } }]);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (clip === undefined) return;
        event.preventDefault();
        void state.apply([{ op: 'clip.remove', args: { clipId: clip.id } }]);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const step = (event.key === 'ArrowRight' ? 1 : -1) / project.fps;
        state.seek(Math.max(0, state.playhead + step));
      } else if (event.key === '+' || event.key === '=') {
        state.setZoom(state.zoom * 1.25);
      } else if (event.key === '-' || event.key === '_') {
        state.setZoom(state.zoom / 1.25);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);
}
