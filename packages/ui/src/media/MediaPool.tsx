import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { newId, type Asset } from '@xuemint/schema';
import type { EditorState } from '../store/editor.js';
import type { StudioApi } from '../api/client.js';
import { AssetCard } from './AssetCard.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { CloudBrowser } from './CloudBrowser.js';
import { LibraryBrowser } from './LibraryBrowser.js';
import { StockBrowser } from './StockBrowser.js';
import { useUpload, type UploadFile } from './useUpload.js';

type TrackKind = 'video' | 'audio';
type MediaTab = 'project' | 'free' | 'connected';
const KINDS: TrackKind[] = ['video', 'audio'];

export function MediaPool({
  store,
  dir,
  client,
  upload,
  onInsert,
  onInsertMany,
  onCanvas,
}: {
  store: StoreApi<EditorState>;
  dir: string;
  client?: StudioApi;
  upload?: UploadFile;
  /** The editor guards insertion so mismatched media can ask how to fit the project. */
  onInsert?: (asset: Asset) => void;
  onInsertMany?: (assets: Asset[]) => void;
  onCanvas?: (asset: Asset) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const { uploading, progress, error, cancelled, completed, total, currentName, startMany, cancel } = useUpload(dir, upload);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const t = useT();
  const [tab, setTab] = useState<MediaTab>('project');
  const [notice, setNotice] = useState<string | null>(null);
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
    ops.push({
      op: 'clip.add',
      args: { trackId, assetId: asset.id, start: store.getState().playhead, duration, ...(asset.kind === 'model' ? { model: {} } : {}) },
    });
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

  async function importFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    setNotice(null);
    const imported = await startMany(files);
    if (imported.length === 0) return;
    await store.getState().load(dir);
    setNotice(`Imported ${imported.length} ${imported.length === 1 ? 'file' : 'files'}.`);
    setSelected(new Set(imported.map((asset) => asset.id)));
    setTab('project');
  }

  async function remove(asset: Asset): Promise<void> {
    const name = asset.path.split('/').at(-1) ?? asset.id;
    if (!window.confirm(`Delete ${name}? Clips that use it will be removed too.`)) return;
    await store.getState().apply([{ op: 'asset.remove', args: { assetId: asset.id, force: true } }]);
    uploadRef.current?.focus();
  }

  async function imported(asset: Asset): Promise<void> {
    await store.getState().load(dir);
    setSelected(new Set([asset.id]));
    setNotice(`Imported ${asset.path.split('/').at(-1) ?? 'media'}.`);
    setTab('project');
  }

  return (
    <section className="media-pool" aria-label={t('media.poolAria')}>
      <header className="media-pool__header">
        <div className="media-pool__title">
          <Icon name="film" size={14} />
          <h2>{t('media.title')}</h2>
          <span className="media-pool__count">{project.assets.length}</span>
        </div>
      </header>
      <div className="media-pool__tabs" role="tablist" aria-label={t('media.sourcesAria')}>
        {(['project', 'free', 'connected'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className="media-pool__tab"
            onClick={() => setTab(value)}
          >
            {value === 'project' ? t('media.tabProject') : value === 'free' ? t('media.tabFree') : t('media.tabConnected')}
          </button>
        ))}
      </div>
      {tab === 'project' ? (
        <>
          <div className="media-pool__tools">
            <button
              type="button"
              className="media-pool__batch"
              aria-label={t('media.addSelectedAria', { count: selected.size })}
              disabled={uploading || selected.size === 0}
              onClick={addSelected}
            >
              {t('media.addCount', { count: selected.size })}
            </button>
            <label className="media-pool__upload">
              <Icon name="import" size={13} />
              {t('common.import')}
              <input
                ref={uploadRef}
                data-testid="media-input"
                type="file"
                multiple
                accept="video/*,audio/*,image/*,.obj,.gltf,.glb"
                aria-label={t('media.uploadAria')}
                disabled={uploading}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  void importFiles(files);
                }}
              />
            </label>
            <button
              type="button"
              className="media-pool__upload"
              disabled={uploading}
              onClick={() => folderRef.current?.click()}
            >
              <Icon name="folder" size={13} />
              {t('media.folder')}
            </button>
            <input
              ref={(node) => {
                folderRef.current = node;
                node?.setAttribute('webkitdirectory', '');
              }}
              data-testid="media-folder-input"
              type="file"
              multiple
              aria-label={t('media.folderAria')}
              disabled={uploading}
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = '';
                void importFiles(files);
              }}
            />
          </div>
          {uploading ? (
            <div className="media-pool__progress">
              <progress max={100} value={progress} aria-label={t('media.uploadProgressAria')} />
              <span>{currentName === '' ? t('media.progressCount', { completed, total }) : t('media.progressNamed', { current: completed + 1, total, name: currentName })}</span>
              <button type="button" className="button button--ghost" onClick={cancel}>{t('common.cancel')}</button>
            </div>
          ) : null}
          {cancelled ? <p className="media-pool__notice">{t('media.importCancelled')}</p> : null}
          {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
          {notice === null ? null : <p className="media-pool__notice">{notice}</p>}
          <div className="media-pool__assets">
            {project.assets.length === 0 ? <p className="media-pool__empty">{t('media.empty')}</p> : null}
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
                  onCanvas={onCanvas === undefined ? undefined : () => onCanvas(asset)}
                  onRemove={() => void remove(asset)}
                />
              )),
            )}
          </div>
        </>
      ) : tab === 'free' ? (
        client === undefined ? <p className="media-pool__empty">{t('media.freeUnavailable')}</p> : (
          <LibraryBrowser dir={dir} client={client} onImported={(asset) => void imported(asset)} />
        )
      ) : client === undefined ? (
        <p className="media-pool__empty">{t('media.connectedUnavailable')}</p>
      ) : (
        <div className="media-pool__connected">
          <CloudBrowser dir={dir} client={client} onImported={(asset) => void imported(asset)} />
          <StockBrowser dir={dir} client={client} onImported={(asset) => void imported(asset)} />
        </div>
      )}
    </section>
  );
}