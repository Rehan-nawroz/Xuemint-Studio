import { useRef, useState } from 'react';
import type { Asset } from '@mintdit/schema';

export type UploadProgress = (percent: number) => void;
export type UploadFile = (file: File, onProgress: UploadProgress, signal?: AbortSignal) => Promise<Asset>;

function aborted(): Error {
  return new DOMException('The upload was cancelled.', 'AbortError');
}

export function xhrUpload(dir: string): UploadFile {
  return (file, onProgress, signal) =>
    new Promise<Asset>((resolve, reject) => {
      if (signal?.aborted === true) {
        reject(aborted());
        return;
      }
      const request = new XMLHttpRequest();
      request.open('PUT', `api/projects/${encodeURIComponent(dir)}/assets?name=${encodeURIComponent(file.name)}`);
      request.setRequestHeader('x-mintdit-studio', '1');
      request.setRequestHeader('content-type', file.type === '' ? 'application/octet-stream' : file.type);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      const stop = (): void => {
        request.abort();
        reject(aborted());
      };
      signal?.addEventListener('abort', stop, { once: true });
      const settle = (): void => signal?.removeEventListener('abort', stop);
      request.onload = () => {
        settle();
        try {
          const payload = JSON.parse(request.responseText) as { asset?: Asset; error?: { message?: string } };
          if (request.status === 201 && payload.asset !== undefined) resolve(payload.asset);
          else reject(new Error(payload.error?.message ?? `Upload failed with ${request.status}.`));
        } catch {
          reject(new Error(`Upload failed with ${request.status}.`));
        }
      };
      request.onerror = () => {
        settle();
        reject(new Error('The upload connection failed.'));
      };
      request.onabort = () => {
        settle();
        reject(aborted());
      };
      request.send(file);
    });
}

export function useUpload(dir: string, provided?: UploadFile) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(0);
  const [currentName, setCurrentName] = useState('');
  const controller = useRef<AbortController | null>(null);

  async function startMany(files: File[]): Promise<Asset[]> {
    if (files.length === 0) return [];
    const run = new AbortController();
    controller.current = run;
    setUploading(true);
    setProgress(0);
    setError(null);
    setCancelled(false);
    setCompleted(0);
    setTotal(files.length);
    setCurrentName(files[0]?.name ?? '');
    const done: Asset[] = [];
    try {
      for (const [index, file] of files.entries()) {
        if (run.signal.aborted) break;
        setCurrentName(file.name);
        try {
          const asset = await (provided ?? xhrUpload(dir))(file, (percent) => {
            setProgress(Math.round(((index + percent / 100) / files.length) * 100));
          }, run.signal);
          done.push(asset);
          setCompleted(index + 1);
          setProgress(Math.round(((index + 1) / files.length) * 100));
        } catch (failure) {
          if (run.signal.aborted || (failure instanceof DOMException && failure.name === 'AbortError')) {
            setCancelled(true);
            break;
          }
          setError(failure instanceof Error ? failure.message : 'The upload failed.');
          break;
        }
      }
      return done;
    } finally {
      if (controller.current === run) controller.current = null;
      setUploading(false);
      setCurrentName('');
    }
  }

  async function start(file: File): Promise<Asset | null> {
    const done = await startMany([file]);
    return done[0] ?? null;
  }

  function cancel(): void {
    controller.current?.abort();
  }

  return { uploading, progress, error, cancelled, completed, total, currentName, start, startMany, cancel };
}