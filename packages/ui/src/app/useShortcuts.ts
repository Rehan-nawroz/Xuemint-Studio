import { useEffect, useRef } from 'react';
import { durationOf, type Clip, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState, Selection } from '../store/editor.js';

function editable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
}

export type EditorShortcutCommands = {
  newProject(): void;
  openProject(): void;
  importMedia(): void;
  exportProject(): void;
  saveProject(): void;
  projectSettings(): void;
  preferences(): void;
  keyboardShortcuts(): void;
  copy(): void;
  cut(): void;
  paste(): void;
  duplicate(): void;
  rippleDelete(): void;
  closeGap(): void;
  slip(direction: -1 | 1): void;
  slide(direction: -1 | 1): void;
  roll(direction: -1 | 1): void;
  toggleFullscreen(): void;
  timeRemap(): void;
  stop(): void;
};

export function clipFor(project: Project, selection: Selection | null, playhead: number, compId: string | null = null): Clip | undefined {
  const comp = compId === null ? undefined : (project.compositions ?? []).find((candidate) => candidate.id === compId);
  const clips = (comp === undefined ? project.tracks : comp.tracks).flatMap((track) => track.clips);
  if (selection !== null) return clips.find((clip) => clip.id === selection.clipId);
  return clips.find((clip) => clip.start <= playhead && playhead < clip.start + clip.duration);
}

/** The track that holds a clip, whether it lives on the film timeline or inside a composition. */
export function trackOfClip(project: Project, clipId: string): Track | undefined {
  for (const track of project.tracks) if (track.clips.some((clip) => clip.id === clipId)) return track;
  for (const comp of project.compositions ?? []) {
    for (const track of comp.tracks) if (track.clips.some((clip) => clip.id === clipId)) return track;
  }
  return undefined;
}

/** The editor's single key map: transport, edit, history, files and zoom. */
export function useShortcuts(store: StoreApi<EditorState>, commands?: EditorShortcutCommands): void {
  const latest = useRef(commands);
  latest.current = commands;

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (editable(event.target) || event.defaultPrevented) return;
      if (document.querySelector('[role="menu"], [role="dialog"][aria-modal="true"]') !== null) return;
      const state = store.getState();
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const run = latest.current;

      if (mod && event.altKey && key === 'k') {
        event.preventDefault();
        run?.keyboardShortcuts();
        return;
      }
      if (mod && event.altKey && key === 't') {
        event.preventDefault();
        run?.timeRemap();
        return;
      }
      if (mod && key === 'n') {
        event.preventDefault();
        run?.newProject();
        return;
      }
      if (mod && key === 'o') {
        event.preventDefault();
        run?.openProject();
        return;
      }
      if (mod && key === 'i') {
        event.preventDefault();
        run?.importMedia();
        return;
      }
      if (mod && key === 'e') {
        event.preventDefault();
        run?.exportProject();
        return;
      }
      if (mod && key === 's') {
        event.preventDefault();
        run?.saveProject();
        return;
      }
      if (mod && event.shiftKey && (key === ',' || key === '<' || event.code === 'Comma')) {
        event.preventDefault();
        run?.preferences();
        return;
      }
      if (mod && key === '/') {
        event.preventDefault();
        run?.stop();
        return;
      }
      if (mod && key === 'z') {
        event.preventDefault();
        void (event.shiftKey ? state.redo() : state.undo());
        return;
      }
      if (mod && key === 'y') {
        event.preventDefault();
        void state.redo();
        return;
      }
      if (mod && key === 'c') {
        event.preventDefault();
        run?.copy();
        return;
      }
      if (mod && key === 'x') {
        event.preventDefault();
        run?.cut();
        return;
      }
      if (mod && key === 'v') {
        event.preventDefault();
        run?.paste();
        return;
      }
      if (mod && key === 'd') {
        event.preventDefault();
        run?.duplicate();
        return;
      }
      if (event.altKey && (key === 'arrowleft' || key === 'arrowright')) {
        event.preventDefault();
        const direction = key === 'arrowright' ? 1 : -1;
        if (mod) run?.roll(direction);
        else if (event.shiftKey) run?.slide(direction);
        else run?.slip(direction);
        return;
      }
      if (mod) return;

      if (event.altKey && event.key === 'Enter') {
        event.preventDefault();
        run?.toggleFullscreen();
        return;
      }
      if (event.altKey && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        run?.closeGap();
        return;
      }
      if (event.altKey) return;

      const project = state.project;
      if (project === null) return;
      const clip = clipFor(project, state.selection, state.playhead, state.editingComp);
      const clipTrack = clip === undefined ? undefined : trackOfClip(project, clip.id);
      const locked = clipTrack?.locked === true;
      if (event.key === ' ') {
        event.preventDefault();
        if (!state.playing && state.playhead >= durationOf(project)) state.seek(0);
        state.toggle();
      } else if (event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        run?.rippleDelete();
      } else if (key === 's') {
        if (locked || clip === undefined || state.playhead <= clip.start || state.playhead >= clip.start + clip.duration) return;
        event.preventDefault();
        void state.apply([{ op: 'clip.split', args: { clipId: clip.id, at: state.playhead } }]);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (locked || clip === undefined) return;
        event.preventDefault();
        void state.apply([{ op: 'clip.remove', args: { clipId: clip.id } }]);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const step = (event.key === 'ArrowRight' ? 1 : -1) / project.fps;
        state.seek(Math.min(durationOf(project), Math.max(0, state.playhead + step)));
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