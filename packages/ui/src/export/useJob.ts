import { useEffect, useRef, useState } from 'react';
import type { StoreApi } from 'zustand';
import type { Compressor, JobEvent } from '@xuemint/schema';
import { describeError } from '../api/client.js';
import type { EditorState } from '../store/editor.js';

export type StartJob = { preset?: string; format?: string; loudness?: number; truePeak?: number; masterGain?: number; sampleRate?: number; loudnessRange?: number; compressor?: Compressor | null; filename?: string; workers?: number; cache?: boolean };

/** One render at a time: start opens the job's stream, cancel asks the Studio to stop it. */
export function useJob(store: StoreApi<EditorState>, dir: string) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [event, setEvent] = useState<JobEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = useRef<(() => void) | null>(null);

  useEffect(() => () => close.current?.(), []);

  async function start(options: StartJob): Promise<void> {
    close.current?.();
    setEvent(null);
    setError(null);
    try {
      const created = await store.getState().client.post<{ jobId: string }>(`api/projects/${encodeURIComponent(dir)}/renders`, options);
      setJobId(created.jobId);
      close.current = store.getState().client.sse(`api/jobs/${created.jobId}/events`, (next) => {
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
    if (jobId === null) return;
    try {
      await store.getState().client.del(`api/jobs/${jobId}`);
    } catch (failure) {
      setError(describeError(failure));
    }
  }

  return { jobId, event, error, start, cancel };
}
