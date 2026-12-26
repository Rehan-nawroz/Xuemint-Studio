import { useEffect, useState } from 'react';
import { compDuration, newId, type Composition, type Project } from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon } from '../components/Icon.js';
import { usePlural, useT } from '../i18n/index.js';
import { formatTimecode } from '../preview/timecode.js';

function clipCount(comp: Composition): number {
  return comp.tracks.reduce((sum, track) => sum + track.clips.length, 0);
}

function CompRow({
  comp,
  project,
  store,
  editingComp,
  onClose,
}: {
  comp: Composition;
  project: Project;
  store: StoreApi<EditorState>;
  editingComp: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const plural = usePlural();
  const [name, setName] = useState(comp.name);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setName(comp.name), [comp.name]);
  const duration = compDuration(comp);
  const count = clipCount(comp);
  const commitName = (): void => {
    const next = name.trim();
    if (next === '' || next === comp.name) {
      setName(comp.name);
      return;
    }
    void store.getState().apply([{ op: 'comp.update', args: { comp: comp.id, name: next } }]);
  };
  const insert = (): void => {
    const state = store.getState();
    if (state.project === null || duration <= 0) return;
    const host = editingComp === null ? undefined : (state.project.compositions ?? []).find((candidate) => candidate.id === editingComp);
    const tracks = host === undefined ? state.project.tracks : host.tracks;
    const existing = tracks.find((track) => track.kind === 'video' && !track.locked);
    const trackId = existing?.id ?? newId('trk');
    const ops: Parameters<typeof state.apply>[0] = [];
    if (existing === undefined) {
      ops.push({ op: 'track.add', args: { id: trackId, kind: 'video', ...(host === undefined ? {} : { comp: host.id }) } });
    }
    const clipId = newId('clp');
    ops.push({
      op: 'clip.add',
      args: { id: clipId, trackId, compId: comp.id, start: state.playhead, duration },
    });
    void state.apply(ops).then((saved) => {
      if (!saved) return;
      state.select(trackId, clipId);
      onClose();
    });
  };
  const remove = (): void => {
    void store.getState().apply([{ op: 'comp.remove', args: { comp: comp.id, force: true } }]).then((saved) => {
      if (saved && editingComp === comp.id) store.getState().setEditingComp(null);
    });
  };
  return (
    <div className="comps-panel__row" data-testid={`comp-row-${comp.id}`}>
      <span className="comps-panel__glyph" aria-hidden="true">
        <Icon name="film" size={12} />
      </span>
      <input
        className="comps-panel__name"
        aria-label={t('comps.nameAria')}
        title={t('comps.renameTitle')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span className="comps-panel__meta">
        {formatTimecode(duration, project.fps)} · {plural('common.clip', count)}
      </span>
      <div className="comps-panel__actions">
        <button
          type="button"
          className="button button--small"
          aria-label={t('comps.editAria', { name: comp.name })}
          title={t('comps.editTitle')}
          onClick={() => {
            store.getState().setEditingComp(comp.id);
            onClose();
          }}
        >
          {t('comps.edit')}
        </button>
        <button
          type="button"
          className="button button--small"
          aria-label={t('comps.insertAria', { name: comp.name })}
          title={t('comps.insertTitle')}
          disabled={duration <= 0}
          onClick={insert}
        >
          {t('comps.insert')}
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              className="button button--small button--danger"
              aria-label={t('comps.confirmDeleteAria', { name: comp.name })}
              onClick={remove}
            >
              {t('comps.confirmDelete')}
            </button>
            <button type="button" className="button button--small" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="icon-button icon-button--danger"
            aria-label={t('comps.deleteAria', { name: comp.name })}
            title={t('comps.deleteTitle')}
            onClick={() => setConfirming(true)}
          >
            <Icon name="trash" size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

export function CompsPanel({ store, onClose }: { store: StoreApi<EditorState>; onClose: () => void }) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const editingComp = useStore(store, (state) => state.editingComp);
  const [name, setName] = useState('');
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  if (project === null) return null;
  const placeholder = t('comps.namePlaceholder', { n: (project.compositions ?? []).length + 1 });
  const create = (): void => {
    const id = newId('cmp');
    const label = name.trim() === '' ? placeholder : name.trim();
    void store.getState().apply([{ op: 'comp.add', args: { id, name: label } }]).then((saved) => {
      if (!saved) return;
      store.getState().setEditingComp(id);
      onClose();
    });
  };
  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog dialog--comps" role="dialog" aria-modal="true" aria-label={t('comps.aria')}>
        <header className="dialog__header">
          <div>
            <h2 className="dialog__title">{t('comps.title')}</h2>
            <p className="dialog__hint">{t('comps.hint')}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        <div className="comps-panel">
          {(project.compositions ?? []).length === 0 ? <p className="comps-panel__empty">{t('comps.noneYet')}</p> : null}
          {(project.compositions ?? []).map((comp) => (
            <CompRow
              key={comp.id}
              comp={comp}
              project={project}
              store={store}
              editingComp={editingComp}
              onClose={onClose}
            />
          ))}
        </div>
        <footer className="dialog__actions comps-panel__actions">
          <input
            className="comps-panel__new"
            aria-label={t('comps.newNameAria')}
            placeholder={placeholder}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') create();
            }}
          />
          <button type="button" className="button button--primary" onClick={create}>
            <Icon name="plus" size={13} /> {t('comps.new')}
          </button>
          <button type="button" className="button" onClick={onClose}>
            {t('common.done')}
          </button>
        </footer>
      </div>
    </div>
  );
}
