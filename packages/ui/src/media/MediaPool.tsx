import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { newId, type Asset } from '@mintdit/schema';
import type { EditorState } from '../store/editor.js';
import { AssetCard } from './AssetCard.js';
import { Icon } from '../components/Icon.js';
import { useUpload, type UploadFile } from './useUpload.js';

type TrackKind = 'video' | 'audio';
const KINDS: TrackKind[] = ['video', 'audio'];

export function MediaPool({
  store,
  dir,
  upload,
  onInsert,
  onInsertMany,
}: {
  store: StoreApi<EditorState>;
  dir: string;
  upload?: UploadFile;
  /** The editor guards insertion so mismatched media can ask how to fit the project. */
  onInsert?: (asset: Asset) => void;
  onInsertMany?: (assets: Asset[]) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const { uploading, progress, error, start } = useUpload(dir, upload);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  if (project === null) return null;

  function add(asset: Asset): void {
    if (onInsert !== undefined) {
      onInsert(asset);
      return;
    }
    const current = store.getState().project;
    if (current === null) return;
    const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
    const track = current.tracks.find((candidate) => candidate.kind === kind);
    const trackId = track?.id ?? newId('trk');
    const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
    if (track === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind } });
    const duration = asset.duration !== null && asset.duration > 0 ? asset.duration : 5;
    ops.push({ op: 'clip.add', args: { trackId, assetId: asset.id, start: store.getState().playhead, duration } });
    void store.getState().apply(ops);
  }

  function toggle(asset: Asset): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(asset.id)) next.delete(asset.id);
      else next.add(asset.id);
      return next;
    });
  }

  function addSelected(): void {
    const current = store.getState().project;
    if (current === null) return;
    const assets = current.assets.filter((asset) => selected.has(asset.id));
    if (assets.length === 0) return;
    if (onInsertMany !== undefined) {
      onInsertMany(assets);
    } else {
      for (const asset of assets) add(asset);
    }
    setSelected(new Set());
  }
  async function remove(asset: Asset): Promise<void> {
    const name = asset.path.split('/').at(-1) ?? asset.id;
    if (!window.confirm(`Delete ${name}? Clips that use it will be removed too.`)) return;
    await store.getState().apply([{ op: 'asset.remove', args: { assetId: asset.id, force: true } }]);
    uploadRef.current?.focus();
  }

  return (
    <section className="media-pool" aria-label="Media pool">
      <header className="media-pool__header">
        <div className="media-pool__title">
          <Icon name="film" size={14} />
          <h2>Media pool</h2>
          <span className="media-pool__count">{project.assets.length}</span>
        </div>
        <button
          type="button"
          className="media-pool__batch"
          disabled={uploading || selected.size === 0}
          onClick={addSelected}
        >
          Add selected ({selected.size})
        </button>
        <label className="media-pool__upload">
          <Icon name="import" size={13} />
          Import
          <input
            ref={uploadRef}
            data-testid="media-input"
            type="file"
            accept="video/*,audio/*,image/*"
            aria-label="Upload media"
            disabled={uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file === undefined) return;
              void (async () => {
                const asset = await start(file);
                if (asset !== null) await store.getState().load(dir);
              })();
            }}
          />
        </label>
      </header>
      {uploading ? <progress max={100} value={progress} aria-label="Upload progress" /> : null}
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      <div className="media-pool__assets">
        {project.assets.length === 0 ? <p className="media-pool__empty">No media yet. Import a video, image or audio file.</p> : null}
        {KINDS.map((kind) =>
          project.assets.filter((asset) => (kind === 'audio' ? asset.kind === 'audio' : asset.kind !== 'audio')).map((asset) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              dir={dir}
              disabled={uploading}
              selected={selected.has(asset.id)}
              onSelect={() => toggle(asset)}
              onAdd={() => add(asset)}
              onRemove={() => void remove(asset)}
            />
          )),
        )}
      </div>
    </section>
  );
}