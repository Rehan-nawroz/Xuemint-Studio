import { useEffect, useRef, useState } from 'react';
import type { StoreApi } from 'zustand';
import { describeError } from '../api/client.js';
import type { EditorState } from '../store/editor.js';

export type TaskEvent =
  | { type: 'queued'; taskId: string }
  | { type: 'progress'; taskId: string; done?: number; total?: number; message?: string }
  | { type: 'done'; taskId: string; result: unknown }
  | { type: 'error'; taskId: string; code: string; message: string }
  | { type: 'cancelled'; taskId: string };

/** One server task at a time; start opens its stream and cancel asks the Studio to stop it. */
export function useTask(store: StoreApi<EditorState>) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [event, setEvent] = useState<TaskEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = useRef<(() => void) | null>(null);

  useEffect(() => () => close.current?.(), []);

  async function start(path: string, body: unknown): Promise<void> {
    close.current?.();
    setEvent(null);
    setError(null);
    try {
      const created = await store.getState().client.post<{ taskId: string }>(path, body);
      setTaskId(created.taskId);
      close.current = store.getState().client.sse<TaskEvent>(`api/tasks/${created.taskId}/events`, (next) => {
        setEvent(next);
        if (next.type === 'done' || next.type === 'error' || next.type === 'cancelled') {
          close.current?.();
          close.current = null;
        }
      });
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  async function cancel(): Promise<void> {
    if (taskId === null) return;
    try {
      await store.getState().client.del(`api/tasks/${taskId}`);
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  return { taskId, event, error, start, cancel };
}