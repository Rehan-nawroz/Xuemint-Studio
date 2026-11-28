import { useState } from 'react';
import type { Asset } from '@mintdit/schema';

export type UploadProgress = (percent: number) => void;
export type UploadFile = (file: File, onProgress: UploadProgress) => Promise<Asset>;

export function xhrUpload(dir: string): UploadFile {
  return (file, onProgress) =>
    new Promise<Asset>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('PUT', `api/projects/${encodeURIComponent(dir)}/assets?name=${encodeURIComponent(file.name)}`);
      request.setRequestHeader('x-mintdit-studio', '1');
      request.setRequestHeader('content-type', file.type === '' ? 'application/octet-stream' : file.type);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      request.onload = () => {
        try {
          const payload = JSON.parse(request.responseText) as { asset?: Asset; error?: { message?: string } };
          if (request.status === 201 && payload.asset !== undefined) resolve(payload.asset);
          else reject(new Error(payload.error?.message ?? `Upload failed with ${request.status}.`));
        } catch {
          reject(new Error(`Upload failed with ${request.status}.`));
        }
      };
      request.onerror = () => reject(new Error('The upload connection failed.'));
      request.send(file);
    });
}

export function useUpload(dir: string, provided?: UploadFile) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function start(file: File): Promise<Asset | null> {
    setUploading(true);
    setProgress(0);
    setError(null);
    try {
      return await (provided ?? xhrUpload(dir))(file, setProgress);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The upload failed.');
      return null;
    } finally {
      setUploading(false);
    }
  }

  return { uploading, progress, error, start };
}
