import { useEffect, useState } from 'react';
import {
  TEMPLATE_TARGETS,
  compDuration,
  findComp,
  newId,
  templateDefaults,
  templateOfComp,
  templateTargetApplies,
  templateTargetKind,
  templateTargetRange,
  type Clip,
  type Composition,
  type Project,
  type Template,
  type TemplateProperty,
  type TemplateTarget,
  type TemplateValue,
} from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

function compClips(comp: Composition): Clip[] {
  return comp.tracks.flatMap((track) => track.clips);
}

function clipKind(clip: Clip): string {
  if (clip.text !== null) return 'text';
  if (clip.shape !== null) return 'shape';
  if (clip.compId !== null) return 'comp';
  if (clip.assetId !== null) return 'picture';
  return 'empty';
}

function defaultText(value: TemplateValue): string {
  return typeof value === 'string' ? value : String(value);
}

function parseDefault(property: TemplateTarget, text: string): TemplateValue | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  if (templateTargetKind(property) === 'number') {
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? numeric : undefined;
  }
  return trimmed;
}

function TemplateRow({
  template,
  project,
  store,
  onClose,
}: {
  template: Template;
  project: Project;
  store: StoreApi<EditorState>;
  onClose: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(template.name);
  const [confirming, setConfirming] = useState(false);
  const [clipId, setClipId] = useState('');
  const [target, setTarget] = useState<TemplateTarget>('text');
  const [propId, setPropId] = useState('');
  const [propLabel, setPropLabel] = useState('');
  const [propDefault, setPropDefault] = useState('');
  useEffect(() => setName(template.name), [template.name]);
  const comp = findComp(project, template.compId);
  const clips = comp === undefined ? [] : compClips(comp);
  const selectedClip = clips.find((clip) => clip.id === clipId) ?? clips[0];
  const targets = TEMPLATE_TARGETS.filter((candidate) => selectedClip !== undefined && templateTargetApplies(selectedClip, candidate));
  const effectiveTarget = targets.includes(target) ? target : (targets[0] ?? 'text');
  const duration = comp === undefined ? 0 : compDuration(comp);

  const commitName = (): void => {
    const next = name.trim();
    if (next === '' || next === template.name) {
      setName(template.name);
      return;
    }
    void store.getState().apply([{ op: 'template.update', args: { template: template.id, name: next } }]);
  };
  const insert = (): void => {
    const state = store.getState();
    if (state.project === null || duration <= 0) return;
    const existing = state.project.tracks.find((track) => track.kind === 'video' && !track.locked);
    const trackId = existing?.id ?? newId('trk');
    const ops: Parameters<typeof state.apply>[0] = [];
    if (existing === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'video' } });
    const clipIdNew = newId('clp');
    ops.push({
      op: 'clip.add',
      args: { id: clipIdNew, trackId, compId: template.compId, start: state.playhead, duration, templateValues: templateDefaults(template) },
    });
    void state.apply(ops).then((saved) => {
      if (!saved) return;
      state.select(trackId, clipIdNew);
      onClose();
    });
  };
  const remove = (): void => {
    void store.getState().apply([{ op: 'template.remove', args: { template: template.id, force: true } }]);
  };
  const removeProperty = (propertyId: string): void => {
    const properties = template.properties.filter((prop) => prop.id !== propertyId);
    void store.getState().apply([{ op: 'template.update', args: { template: template.id, properties } }]);
  };
  const addProperty = (): void => {
    if (selectedClip === undefined) return;
    const id = propId.trim();
    const label = propLabel.trim() === '' ? id : propLabel.trim();
    if (id === '') return;
    const value = parseDefault(effectiveTarget, propDefault);
    const property: Record<string, unknown> = {
      id,
      label,
      target: { clipId: selectedClip.id, property: effectiveTarget },
      ...(value === undefined ? {} : { default: value }),
    };
    void store
      .getState()
      .apply([{ op: 'template.update', args: { template: template.id, properties: [...template.properties, property] } }])
      .then((saved) => {
        if (!saved) return;
        setPropId('');
        setPropLabel('');
        setPropDefault('');
      });
  };

  return (
    <div className="comps-panel__row templates-panel__row" data-testid={`template-row-${template.id}`}>
      <div className="templates-panel__head">
        <span className="comps-panel__glyph" aria-hidden="true">
          <Icon name="film" size={12} />
        </span>
        <input
          className="comps-panel__name"
          aria-label={t('templates.nameAria')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <span className="comps-panel__meta">
          {comp === undefined ? template.compId : comp.name} · {t('templates.propCount', { count: template.properties.length })}
        </span>
        <div className="comps-panel__actions">
          <button
            type="button"
            className="button button--small"
            aria-label={t('templates.insertAria', { name: template.name })}
            disabled={duration <= 0}
            onClick={insert}
          >
            {t('templates.insert')}
          </button>
          {confirming ? (
            <>
              <button
                type="button"
                className="button button--small button--danger"
                aria-label={t('templates.confirmDeleteAria', { name: template.name })}
                onClick={remove}
              >
                {t('templates.confirmDelete')}
              </button>
              <button type="button" className="button button--small" onClick={() => setConfirming(false)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="icon-button icon-button--danger"
              aria-label={t('templates.deleteAria', { name: template.name })}
              onClick={() => setConfirming(true)}
            >
              <Icon name="trash" size={12} />
            </button>
          )}
        </div>
      </div>
      <div className="templates-panel__props">
        {template.properties.length === 0 ? <p className="comps-panel__empty">{t('templates.noProps')}</p> : null}
        {template.properties.map((prop) => (
          <div key={prop.id} className="templates-panel__prop" data-testid={`template-prop-${template.id}-${prop.id}`}>
            <span className="templates-panel__prop-label">{prop.label}</span>
            <span className="comps-panel__meta">
              {prop.target.clipId}.{prop.target.property} = {defaultText(prop.default)}
            </span>
            <button
              type="button"
              className="icon-button icon-button--danger"
              aria-label={t('templates.removePropAria', { label: prop.label })}
              onClick={() => removeProperty(prop.id)}
            >
              <Icon name="trash" size={11} />
            </button>
          </div>
        ))}
        <div className="templates-panel__add">
          <select
            className="field__input"
            aria-label={t('templates.propClipAria')}
            value={selectedClip?.id ?? ''}
            onChange={(event) => setClipId(event.target.value)}
          >
            {clips.map((clip) => (
              <option key={clip.id} value={clip.id}>
                {clip.id} ({clipKind(clip)})
              </option>
            ))}
          </select>
          <select
            className="field__input"
            aria-label={t('templates.propTargetAria')}
            value={effectiveTarget}
            onChange={(event) => setTarget(event.target.value as TemplateTarget)}
          >
            {targets.map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
          </select>
          <input
            className="field__input"
            aria-label={t('templates.propIdAria')}
            placeholder={t('templates.propIdPlaceholder')}
            value={propId}
            onChange={(event) => setPropId(event.target.value)}
          />
          <input
            className="field__input"
            aria-label={t('templates.propLabelAria')}
            placeholder={t('templates.propLabelPlaceholder')}
            value={propLabel}
            onChange={(event) => setPropLabel(event.target.value)}
          />
          <input
            className="field__input"
            aria-label={t('templates.propDefaultAria')}
            placeholder={t('templates.propDefaultPlaceholder')}
            value={propDefault}
            onChange={(event) => setPropDefault(event.target.value)}
          />
          <button type="button" className="button button--small" disabled={selectedClip === undefined || propId.trim() === ''} onClick={addProperty}>
            <Icon name="plus" size={12} /> {t('templates.addProp')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TemplatesPanel({ store, onClose }: { store: StoreApi<EditorState>; onClose: () => void }) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const [name, setName] = useState('');
  const [compId, setCompId] = useState('');
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  if (project === null) return null;
  const templates = project.templates ?? [];
  const available = (project.compositions ?? []).filter((comp) => templateOfComp(project, comp.id) === undefined);
  const placeholder = t('templates.namePlaceholder', { n: templates.length + 1 });
  const create = (): void => {
    if (compId === '') return;
    const label = name.trim() === '' ? placeholder : name.trim();
    void store.getState().apply([{ op: 'template.add', args: { name: label, comp: compId, properties: [] } }]).then((saved) => {
      if (!saved) return;
      setName('');
      setCompId('');
    });
  };
  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog dialog--comps dialog--templates" role="dialog" aria-modal="true" aria-label={t('templates.aria')}>
        <header className="dialog__header">
          <div>
            <h2 className="dialog__title">{t('templates.title')}</h2>
            <p className="dialog__hint">{t('templates.hint')}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        <div className="comps-panel">
          {templates.length === 0 ? <p className="comps-panel__empty">{t('templates.noneYet')}</p> : null}
          {templates.map((template) => (
            <TemplateRow key={template.id} template={template} project={project} store={store} onClose={onClose} />
          ))}
        </div>
        <footer className="dialog__actions comps-panel__actions">
          <select
            className="field__input"
            aria-label={t('templates.compAria')}
            value={compId}
            onChange={(event) => setCompId(event.target.value)}
          >
            <option value="">{t('templates.chooseComp')}</option>
            {available.map((comp) => (
              <option key={comp.id} value={comp.id}>
                {comp.name}
              </option>
            ))}
          </select>
          <input
            className="comps-panel__new"
            aria-label={t('templates.newNameAria')}
            placeholder={placeholder}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') create();
            }}
          />
          <button type="button" className="button button--primary" disabled={compId === ''} onClick={create}>
            <Icon name="plus" size={13} /> {t('templates.new')}
          </button>
          <button type="button" className="button" onClick={onClose}>
            {t('common.done')}
          </button>
        </footer>
      </div>
    </div>
  );
}
