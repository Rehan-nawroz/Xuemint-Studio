import { useCallback, useEffect, useState } from 'react';
import type { StoreApi } from 'zustand';
import { describeError } from '../api/client.js';
import type { EditorState } from '../store/editor.js';

export type QueueJob = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  name: string;
  project: string;
  outPath: string;
  progress: { frame: number; outTime: number } | null;
  error: { code: string; message: string } | null;
};

/**
 * The Studio's render queue for one project (A44): every retained job from `api/jobs`, filtered
 * to this project, polled while a job is queued or running so the list stays live.
 */
export function useQueue(store: StoreApi<EditorState>, dir: string) {
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const active = jobs.some((job) => job.status === 'queued' || job.status === 'running');

  const refresh = useCallback(async () => {
    try {
      const listed = await store.getState().client.get<{ jobs?: QueueJob[] }>('api/jobs');
      const all = Array.isArray(listed?.jobs) ? listed.jobs : [];
      setJobs(all.filter((job) => job.project === dir));
    } catch (failure) {
      setError(describeError(failure));
    }
  }, [store, dir]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => void refresh(), 500);
    return () => clearInterval(timer);
  }, [active, refresh]);

  async function cancel(id: string): Promise<void> {
    try {
      await store.getState().client.del(`api/jobs/${id}`);
      await refresh();
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  return { jobs, error, refresh, cancel };
}
