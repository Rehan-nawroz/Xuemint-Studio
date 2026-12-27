import { useState } from 'react';
import {
  CLIP_LINK_SOURCES,
  CLIP_LINK_TARGETS,
  GROUP_LINK_SOURCES,
  GROUP_LINK_TARGETS,
  describeLink,
  linkTargetKey,
  newId,
  type ClipLinkTarget,
  type GroupLinkTarget,
  type LinkSource,
  type LinkTarget,
  type Project,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';

export type LinkSectionTarget = { kind: 'clip'; clipId: string } | { kind: 'group'; groupId: string };

const SOURCE_KINDS = ['wiggle', 'loop', 'oscillate', 'ramp', 'random', 'clip', 'group'] as const;
type SourceKind = (typeof SOURCE_KINDS)[number];

const SOURCE_KEYS: Record<SourceKind, MessageKey> = {
  wiggle: 'inspector.linkSourceWiggle',
  loop: 'inspector.linkSourceLoop',
  oscillate: 'inspector.linkSourceOscillate',
  ramp: 'inspector.linkSourceRamp',
  random: 'inspector.linkSourceRandom',
  clip: 'inspector.linkSourceClip',
  group: 'inspector.linkSourceGroup',
};

type FormState = {
  targetProperty: string;
  sourceKind: SourceKind;
  sourceClipId: string;
  sourceGroupId: string;
  sourceProperty: string;
  frequency: string;
  amplitude: string;
  seed: string;
  period: string;
  from: string;
  to: string;
  start: string;
  end: string;
  hold: string;
  min: string;
  max: string;
  delay: string;
  mapScale: string;
  mapOffset: string;
};

function numeric(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Property links for the selected clip or layer group: the links driving it (enable toggle,
 * description, remove) and a compact form to add one — a target property, a source property or
 * generator, and a scale/offset map. Links are declarative data; the stage and renderer share
 * the same formulas.
 */
export function LinkSection({
  target,
  project,
  store,
}: {
  target: LinkSectionTarget;
  project: Project;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  const audioTarget = target.kind === 'clip' && project.tracks.some((track) => track.kind === 'audio' && track.clips.some((clip) => clip.id === target.clipId));
  const targetProps = target.kind === 'clip' ? (audioTarget ? (['volume'] as const) : CLIP_LINK_TARGETS) : GROUP_LINK_TARGETS;
  const sourceProps = target.kind === 'clip' ? CLIP_LINK_SOURCES : GROUP_LINK_SOURCES;
  const links = project.links.filter((link) =>
    target.kind === 'clip'
      ? link.target.kind === 'clip' && link.target.clipId === target.clipId
      : link.target.kind === 'group' && link.target.groupId === target.groupId,
  );
  const taken = new Set(links.map((link) => link.target.property));
  const allClips = project.tracks.flatMap((track) => track.clips);
  const otherClips = allClips.filter((clip) => clip.id !== (target.kind === 'clip' ? target.clipId : ''));
  const otherGroups = project.groups.filter((group) => group.id !== (target.kind === 'group' ? target.groupId : ''));
  const [form, setForm] = useState<FormState>(() => ({
    targetProperty: targetProps.find((property) => !taken.has(property)) ?? targetProps[0],
    sourceKind: 'wiggle',
    sourceClipId: otherClips[0]?.id ?? '',
    sourceGroupId: otherGroups[0]?.id ?? '',
    sourceProperty: 'x',
    frequency: '2',
    amplitude: '0.05',
    seed: '1',
    period: '2',
    from: '0',
    to: '1',
    start: '0',
    end: '2',
    hold: '0',
    min: '0',
    max: '1',
    delay: '0',
    mapScale: '1',
    mapOffset: '0',
  }));
  const set = (key: keyof FormState, value: string): void => setForm((current) => ({ ...current, [key]: value }));
  const targetKey = target.kind === 'clip' ? linkTargetKey({ kind: 'clip', clipId: target.clipId, property: form.targetProperty as ClipLinkTarget }) : linkTargetKey({ kind: 'group', groupId: target.groupId, property: form.targetProperty as GroupLinkTarget });
  const duplicate = project.links.some((link) => linkTargetKey(link.target) === targetKey);

  const add = (): void => {
    const source: LinkSource = (() => {
      switch (form.sourceKind) {
        case 'wiggle':
          return { kind: 'wiggle', frequency: numeric(form.frequency, 2), amplitude: numeric(form.amplitude, 0.05), seed: Math.round(numeric(form.seed, 1)), octaves: 1 };
        case 'loop':
          return { kind: 'loop', period: numeric(form.period, 2), from: numeric(form.from, 0), to: numeric(form.to, 1), ease: 'linear' };
        case 'oscillate':
          return { kind: 'oscillate', frequency: numeric(form.frequency, 1), amplitude: numeric(form.amplitude, 0.05), phase: 0, waveform: 'sine' };
        case 'ramp':
          return { kind: 'ramp', from: numeric(form.from, 0), to: numeric(form.to, 1), start: numeric(form.start, 0), end: numeric(form.end, 1), ease: 'linear' };
        case 'random':
          return { kind: 'random', seed: Math.round(numeric(form.seed, 1)), min: numeric(form.min, 0), max: numeric(form.max, 1), hold: numeric(form.hold, 0) };
        case 'clip':
          return { kind: 'clip', clipId: form.sourceClipId, property: form.sourceProperty as never, delay: numeric(form.delay, 0) };
        case 'group':
          return { kind: 'group', groupId: form.sourceGroupId, property: form.sourceProperty as never, delay: numeric(form.delay, 0) };
      }
    })();
    const linkTarget: LinkTarget =
      target.kind === 'clip'
        ? { kind: 'clip', clipId: target.clipId, property: form.targetProperty as ClipLinkTarget }
        : { kind: 'group', groupId: target.groupId, property: form.targetProperty as GroupLinkTarget };
    void store.getState().apply([
      {
        op: 'link.add',
        args: {
          id: newId('lnk'),
          target: linkTarget,
          source,
          map: { scale: numeric(form.mapScale, 1), offset: numeric(form.mapOffset, 0), clamp: true },
        },
      },
    ]);
  };

  const numberInput = (label: string, key: keyof FormState, step = 0.01, min?: number, max?: number) => (
    <label className="field link-form__field">
      <span className="field__label">{label}</span>
      <input
        className="field__input"
        aria-label={label}
        type="number"
        step={step}
        min={min}
        max={max}
        value={form[key]}
        onChange={(event) => set(key, event.target.value)}
      />
    </label>
  );

  return (
    <section className="inspector__section" aria-label={t('inspector.links')} data-testid="inspector-links">
      <div className="finishing__head">
        <h3>{t('inspector.links')}</h3>
      </div>
      {links.length === 0 ? (
        <p className="inspector__hint">{t('inspector.linkNone')}</p>
      ) : (
        <ul className="link-list">
          {links.map((link) => (
            <li key={link.id} className="link-row" data-testid={`link-row-${link.id}`} data-link-id={link.id} data-enabled={link.enabled ? 'true' : 'false'}>
              <label className="link-row__toggle" title={t('inspector.linkEnabled')}>
                <input
                  type="checkbox"
                  aria-label={`${t('inspector.linkEnabled')} ${link.id}`}
                  checked={link.enabled}
                  onChange={(event) => {
                    void store.getState().apply([{ op: 'link.update', args: { linkId: link.id, enabled: event.target.checked } }]);
                  }}
                />
              </label>
              <span className="link-row__text">{describeLink(link)}</span>
              <button
                type="button"
                className="button button--ghost link-row__remove"
                aria-label={`${t('inspector.linkRemove')} ${link.id}`}
                onClick={() => {
                  void store.getState().apply([{ op: 'link.remove', args: { linkId: link.id } }]);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="link-form" data-testid="link-form">
        <div className="field-row">
          <label className="field">
            <span className="field__label">{t('inspector.linkTarget')}</span>
            <select
              className="field__input"
              aria-label={t('inspector.linkTarget')}
              value={form.targetProperty}
              onChange={(event) => set('targetProperty', event.target.value)}
            >
              {targetProps.map((property) => (
                <option key={property} value={property}>
                  {property}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t('inspector.linkSource')}</span>
            <select
              className="field__input"
              aria-label={t('inspector.linkSource')}
              value={form.sourceKind}
              onChange={(event) => set('sourceKind', event.target.value)}
            >
              {SOURCE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(SOURCE_KEYS[kind])}
                </option>
              ))}
            </select>
          </label>
        </div>
        {form.sourceKind === 'clip' || form.sourceKind === 'group' ? (
          <div className="field-row">
            <label className="field">
              <span className="field__label">{form.sourceKind === 'clip' ? 'Clip' : 'Group'}</span>
              <select
                className="field__input"
                aria-label={form.sourceKind === 'clip' ? 'Source clip' : 'Source group'}
                value={form.sourceKind === 'clip' ? form.sourceClipId : form.sourceGroupId}
                onChange={(event) => set(form.sourceKind === 'clip' ? 'sourceClipId' : 'sourceGroupId', event.target.value)}
              >
                {(form.sourceKind === 'clip' ? allClips : otherGroups).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">{t('inspector.linkTarget')}</span>
              <select
                className="field__input"
                aria-label="Source property"
                value={form.sourceProperty}
                onChange={(event) => set('sourceProperty', event.target.value)}
              >
                {sourceProps.map((property) => (
                  <option key={property} value={property}>
                    {property}
                  </option>
                ))}
              </select>
            </label>
            {numberInput(t('inspector.linkDelay'), 'delay', 0.05, -600, 600)}
          </div>
        ) : null}
        {form.sourceKind === 'wiggle' ? (
          <div className="field-row">
            {numberInput('Hz', 'frequency', 0.1, 0.01, 20)}
            {numberInput('±', 'amplitude', 0.01, 0, 360)}
            {numberInput('Seed', 'seed', 1, 0, 9999)}
          </div>
        ) : null}
        {form.sourceKind === 'loop' ? (
          <div className="field-row">
            {numberInput('Period', 'period', 0.1, 0.05, 600)}
            {numberInput('From', 'from', 0.01)}
            {numberInput('To', 'to', 0.01)}
          </div>
        ) : null}
        {form.sourceKind === 'oscillate' ? (
          <div className="field-row">
            {numberInput('Hz', 'frequency', 0.1, 0.01, 20)}
            {numberInput('±', 'amplitude', 0.01, 0, 360)}
          </div>
        ) : null}
        {form.sourceKind === 'ramp' ? (
          <div className="field-row">
            {numberInput('From', 'from', 0.01)}
            {numberInput('To', 'to', 0.01)}
            {numberInput('Start', 'start', 0.1, 0, 10000)}
            {numberInput('End', 'end', 0.1, 0, 10000)}
          </div>
        ) : null}
        {form.sourceKind === 'random' ? (
          <div className="field-row">
            {numberInput('Seed', 'seed', 1, 0, 9999)}
            {numberInput('Min', 'min', 0.01)}
            {numberInput('Max', 'max', 0.01)}
            {numberInput('Hold', 'hold', 0.1, 0, 600)}
          </div>
        ) : null}
        <div className="field-row">
          {numberInput(t('inspector.linkMapScale'), 'mapScale', 0.1)}
          {numberInput(t('inspector.linkMapOffset'), 'mapOffset', 0.01)}
        </div>
        {duplicate ? <p className="inspector__hint">{t('inspector.linkDuplicate')}</p> : null}
        <button type="button" className="button" data-testid="link-add" disabled={duplicate} onClick={add}>
          {t('inspector.linkAdd')}
        </button>
      </div>
    </section>
  );
}
