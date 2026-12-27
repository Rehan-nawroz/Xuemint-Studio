import { useState } from 'react';
import {
  CLIP_LINK_SOURCES,
  CLIP_LINK_TARGETS,
  GROUP_LINK_SOURCES,
  GROUP_LINK_TARGETS,
  describeLink,
  linkTargetKey,
  newId,
  TRACK_PROPERTIES,
  type ClipLinkTarget,
  type GroupLinkTarget,
  type LinkSource,
  type LinkTarget,
  type Project,
  type TrackProperty,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { describeError } from '../api/client.js';

export type LinkSectionTarget = { kind: 'clip'; clipId: string } | { kind: 'group'; groupId: string };

const SOURCE_KINDS = ['wiggle', 'loop', 'oscillate', 'ramp', 'random', 'counter', 'data', 'clip', 'group', 'audio', 'track'] as const;
type SourceKind = (typeof SOURCE_KINDS)[number];

const SOURCE_KEYS: Record<SourceKind, MessageKey> = {
  wiggle: 'inspector.linkSourceWiggle',
  loop: 'inspector.linkSourceLoop',
  oscillate: 'inspector.linkSourceOscillate',
  ramp: 'inspector.linkSourceRamp',
  random: 'inspector.linkSourceRandom',
  counter: 'inspector.linkSourceCounter',
  data: 'inspector.linkSourceData',
  clip: 'inspector.linkSourceClip',
  group: 'inspector.linkSourceGroup',
  audio: 'inspector.linkSourceAudio',
  track: 'inspector.linkSourceTrack',
};

type FormState = {
  targetProperty: string;
  sourceKind: SourceKind;
  sourceClipId: string;
  sourceGroupId: string;
  sourceProperty: string;
  audioClipId: string;
  audioFeature: 'beat' | 'onset' | 'energy';
  trackId: string;
  trackProperty: TrackProperty;
  attack: string;
  decay: string;
  frequency: string;
  amplitude: string;
  seed: string;
  period: string;
  from: string;
  to: string;
  start: string;
  end: string;
  hold: string;
  step: string;
  ease: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold';
  dataKey: string;
  dataHold: string;
  dataLoop: boolean;
  min: string;
  max: string;
  delay: string;
  mapScale: string;
  mapOffset: string;
};

type NumericField = { [K in keyof FormState]: FormState[K] extends string ? K : never }[keyof FormState];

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
  dir = '',
}: {
  target: LinkSectionTarget;
  project: Project;
  store: StoreApi<EditorState>;
  dir?: string;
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
  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
  const soundClips = allClips.filter((clip) => {
    const asset = clip.assetId === null ? undefined : assetById.get(clip.assetId);
    return asset !== undefined && (asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio === true));
  });
  const [analyzing, setAnalyzing] = useState(false);
  const [form, setForm] = useState<FormState>(() => ({
    targetProperty: targetProps.find((property) => !taken.has(property)) ?? targetProps[0],
    sourceKind: 'wiggle',
    sourceClipId: otherClips[0]?.id ?? '',
    sourceGroupId: otherGroups[0]?.id ?? '',
    sourceProperty: 'x',
    audioClipId: soundClips[0]?.id ?? '',
    audioFeature: 'beat',
    trackId: project.motionTracks[0]?.id ?? '',
    trackProperty: 'x',
    attack: '0',
    decay: '0.2',
    frequency: '2',
    amplitude: '0.05',
    seed: '1',
    period: '2',
    from: '0',
    to: '1',
    start: '0',
    end: '2',
    hold: '0',
    step: '1',
    ease: 'linear',
    dataKey: project.data[0]?.key ?? '',
    dataHold: '0.5',
    dataLoop: true,
    min: '0',
    max: '1',
    delay: '0',
    mapScale: '1',
    mapOffset: '0',
  }));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void => setForm((current) => ({ ...current, [key]: value }));
  const targetKey = target.kind === 'clip' ? linkTargetKey({ kind: 'clip', clipId: target.clipId, property: form.targetProperty as ClipLinkTarget }) : linkTargetKey({ kind: 'group', groupId: target.groupId, property: form.targetProperty as GroupLinkTarget });
  const duplicate = project.links.some((link) => linkTargetKey(link.target) === targetKey);
  const audioClip = soundClips.find((clip) => clip.id === form.audioClipId);
  const audioAssetId = audioClip?.assetId ?? undefined;
  const hasAnalysis = audioAssetId !== undefined && project.audio.some((entry) => entry.assetId === audioAssetId);
  const addDisabled = duplicate || (form.sourceKind === 'audio' && form.audioClipId === '') || (form.sourceKind === 'data' && form.dataKey === '') || (form.sourceKind === 'track' && form.trackId === '');
  const analyze = async (): Promise<void> => {
    if (audioAssetId === undefined || dir === '') return;
    setAnalyzing(true);
    try {
      await store.getState().client.post(`api/projects/${encodeURIComponent(dir)}/audio/analyze`, { assetId: audioAssetId });
      await store.getState().reload();
    } catch (error) {
      store.getState().notify('error', describeError(error));
    } finally {
      setAnalyzing(false);
    }
  };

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
        case 'counter':
          return { kind: 'counter', from: numeric(form.from, 0), to: numeric(form.to, 100), start: numeric(form.start, 0), end: numeric(form.end, 1), step: numeric(form.step, 1), ease: form.ease };
        case 'data':
          return { kind: 'data', key: form.dataKey, hold: numeric(form.dataHold, 0.5), loop: form.dataLoop };
        case 'clip':
          return { kind: 'clip', clipId: form.sourceClipId, property: form.sourceProperty as never, delay: numeric(form.delay, 0) };
        case 'group':
          return { kind: 'group', groupId: form.sourceGroupId, property: form.sourceProperty as never, delay: numeric(form.delay, 0) };
        case 'audio':
          return { kind: 'audio', clipId: form.audioClipId, feature: form.audioFeature, attack: numeric(form.attack, 0), decay: numeric(form.decay, 0.2), delay: numeric(form.delay, 0) };
        case 'track':
          return { kind: 'track', trackId: form.trackId, property: form.trackProperty, delay: numeric(form.delay, 0) };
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

  const numberInput = (label: string, key: NumericField, step = 0.01, min?: number, max?: number) => (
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
              <span className="link-row__text">{describeLink(link, project)}</span>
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
              onChange={(event) => set('sourceKind', event.target.value as SourceKind)}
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
        {form.sourceKind === 'counter' ? (
          <>
            <div className="field-row">
              {numberInput('From', 'from', 0.01)}
              {numberInput('To', 'to', 0.01)}
              {numberInput('Start', 'start', 0.1, 0, 10000)}
              {numberInput('End', 'end', 0.1, 0, 10000)}
            </div>
            <div className="field-row">
              {numberInput(t('inspector.linkStep'), 'step', 0.1, 0.001, 10000)}
              <label className="field">
                <span className="field__label">{t('inspector.linkEase')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkEase')}
                  value={form.ease}
                  onChange={(event) => set('ease', event.target.value as FormState['ease'])}
                >
                  {(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold'] as const).map((ease) => (
                    <option key={ease} value={ease}>
                      {ease}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        ) : null}
        {form.sourceKind === 'data' ? (
          <>
            <div className="field-row">
              <label className="field">
                <span className="field__label">{t('inspector.linkDataSeries')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkDataSeries')}
                  value={form.dataKey}
                  onChange={(event) => set('dataKey', event.target.value)}
                >
                  {project.data.map((series) => (
                    <option key={series.key} value={series.key}>
                      {series.key}
                    </option>
                  ))}
                </select>
              </label>
              {numberInput(t('inspector.linkDataHold'), 'dataHold', 0.05, 0.01, 600)}
            </div>
            <div className="field-row">
              <label className="field link-form__check">
                <input
                  type="checkbox"
                  aria-label={t('inspector.linkDataLoop')}
                  checked={form.dataLoop}
                  onChange={(event) => set('dataLoop', event.target.checked)}
                />
                <span>{t('inspector.linkDataLoop')}</span>
              </label>
            </div>
            {project.data.length === 0 ? <p className="inspector__hint">{t('inspector.linkDataNone')}</p> : null}
          </>
        ) : null}
        {form.sourceKind === 'track' ? (
          <>
            <div className="field-row">
              <label className="field">
                <span className="field__label">{t('inspector.linkTrack')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkTrack')}
                  value={form.trackId}
                  onChange={(event) => set('trackId', event.target.value)}
                >
                  {project.motionTracks.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">{t('inspector.linkTrackProperty')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkTrackProperty')}
                  value={form.trackProperty}
                  onChange={(event) => set('trackProperty', event.target.value as TrackProperty)}
                >
                  {TRACK_PROPERTIES.map((property) => (
                    <option key={property} value={property}>
                      {property}
                    </option>
                  ))}
                </select>
              </label>
              {numberInput(t('inspector.linkDelay'), 'delay', 0.05, -600, 600)}
            </div>
            {project.motionTracks.length === 0 ? <p className="inspector__hint">{t('inspector.linkTrackNone')}</p> : null}
          </>
        ) : null}
        {form.sourceKind === 'audio' ? (
          <>
            <div className="field-row">
              <label className="field">
                <span className="field__label">{t('inspector.linkAudioClip')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkAudioClip')}
                  value={form.audioClipId}
                  onChange={(event) => set('audioClipId', event.target.value)}
                >
                  {soundClips.map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {clip.id}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">{t('inspector.linkAudioFeature')}</span>
                <select
                  className="field__input"
                  aria-label={t('inspector.linkAudioFeature')}
                  value={form.audioFeature}
                  onChange={(event) => set('audioFeature', event.target.value as FormState['audioFeature'])}
                >
                  <option value="beat">{t('inspector.linkAudioBeat')}</option>
                  <option value="onset">{t('inspector.linkAudioOnset')}</option>
                  <option value="energy">{t('inspector.linkAudioEnergy')}</option>
                </select>
              </label>
            </div>
            <div className="field-row">
              {form.audioFeature === 'onset' ? numberInput(t('inspector.linkAttack'), 'attack', 0.01, 0, 2) : null}
              {form.audioFeature === 'energy' ? null : numberInput(t('inspector.linkDecay'), 'decay', 0.01, 0.01, 10)}
              {numberInput(t('inspector.linkDelay'), 'delay', 0.05, -600, 600)}
            </div>
            {soundClips.length === 0 ? <p className="inspector__hint">{t('inspector.linkAudioNone')}</p> : null}
            {audioAssetId !== undefined && !hasAnalysis ? (
              <div className="field-row">
                <p className="inspector__hint">{t('inspector.linkAudioMissing')}</p>
                <button type="button" className="button" data-testid="link-analyze" disabled={analyzing || dir === ''} onClick={() => void analyze()}>
                  {analyzing ? t('inspector.linkAudioAnalyzing') : t('inspector.linkAudioAnalyze')}
                </button>
              </div>
            ) : null}
          </>
        ) : null}
        <div className="field-row">
          {numberInput(t('inspector.linkMapScale'), 'mapScale', 0.1)}
          {numberInput(t('inspector.linkMapOffset'), 'mapOffset', 0.01)}
        </div>
        {duplicate ? <p className="inspector__hint">{t('inspector.linkDuplicate')}</p> : null}
        <button type="button" className="button" data-testid="link-add" disabled={addDisabled} onClick={add}>
          {t('inspector.linkAdd')}
        </button>
      </div>
    </section>
  );
}
