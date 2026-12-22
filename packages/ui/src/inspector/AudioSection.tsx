import { AUDIO_EQ_NONE, type AudioEq, type Clip, type Duck, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const DEFAULT_DUCK = { amount: 12, attack: 15, release: 250, threshold: -30 } as const;
const KIND_KEY: Record<Track['kind'], MessageKey> = { video: 'track.video', audio: 'track.audio', caption: 'track.caption' };

/** EQ, pitch and ducking for a clip that carries sound; picture-only clips get no panel. */
export function AudioSection({
  clip,
  track,
  project,
  store,
}: {
  clip: Clip;
  track: Track;
  project: Project;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  if (clip.text !== null || clip.assetId === null) return null;
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  const hasSound =
    asset?.kind === 'audio' ||
    (asset?.kind === 'video' && asset.hasAudio === true) ||
    (asset === undefined && track.kind === 'audio');
  if (!hasSound) return null;

  const locked = track.locked;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const duck: Duck | null = clip.duck;
  const triggers = project.tracks.filter((candidate) => candidate.id !== track.id && candidate.kind !== 'caption');

  function setEq(patch: Partial<AudioEq>): void {
    update({ eq: { ...clip.eq, ...patch } });
  }

  function setDuckBy(value: string): void {
    if (value === '') update({ duck: null });
    else update({ duck: { ...(duck ?? DEFAULT_DUCK), by: value } });
  }

  function setDuck(patch: Partial<Duck>): void {
    if (duck === null) return;
    update({ duck: { ...duck, ...patch } });
  }

  return (
    <section className="inspector__section audiofx" aria-label={t('inspector.audio')}>
      <div className="finishing__head">
        <h3>{t('inspector.audio')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked}
          onClick={() => update({ pitch: 0, eq: AUDIO_EQ_NONE, duck: null })}
        >
          {t('common.reset')}
        </button>
      </div>
      <Field
        label={t('inspector.pitch')}
        type="number"
        min={-12}
        max={12}
        step={1}
        value={clip.pitch}
        disabled={locked}
        onCommit={(pitch) => update({ pitch: Number(pitch) })}
      />
      <div className="field-row">
        <Field label={t('inspector.eqLow')} type="number" min={-24} max={24} step={1} value={clip.eq.low} disabled={locked} onCommit={(low) => setEq({ low: Number(low) })} />
        <Field label={t('inspector.eqMid')} type="number" min={-24} max={24} step={1} value={clip.eq.mid} disabled={locked} onCommit={(mid) => setEq({ mid: Number(mid) })} />
        <Field label={t('inspector.eqHigh')} type="number" min={-24} max={24} step={1} value={clip.eq.high} disabled={locked} onCommit={(high) => setEq({ high: Number(high) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.eqLowHz')} type="number" min={20} max={2000} step={10} value={clip.eq.lowHz} disabled={locked} onCommit={(lowHz) => setEq({ lowHz: Number(lowHz) })} />
        <Field label={t('inspector.eqMidHz')} type="number" min={100} max={12000} step={50} value={clip.eq.midHz} disabled={locked} onCommit={(midHz) => setEq({ midHz: Number(midHz) })} />
        <Field label={t('inspector.eqHighHz')} type="number" min={1000} max={20000} step={100} value={clip.eq.highHz} disabled={locked} onCommit={(highHz) => setEq({ highHz: Number(highHz) })} />
      </div>
      <h4 className="audiofx__head">{t('inspector.duck')}</h4>
      <label className="field">
        <span className="field__label">{t('inspector.duckBy')}</span>
        <select
          className="field__input"
          aria-label={t('inspector.duckBy')}
          value={duck?.by ?? ''}
          disabled={locked || triggers.length === 0}
          onChange={(event) => setDuckBy(event.target.value)}
        >
          <option value="">{t('inspector.duckNone')}</option>
          {triggers.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name === '' ? `${t(KIND_KEY[candidate.kind])} ${project.tracks.indexOf(candidate) + 1}` : candidate.name}
            </option>
          ))}
        </select>
      </label>
      {duck === null ? null : (
        <>
          <div className="field-row">
            <Field
              label={t('inspector.duckAmount')}
              type="number"
              min={0}
              max={24}
              step={1}
              value={duck.amount}
              disabled={locked}
              onCommit={(amount) => setDuck({ amount: Number(amount) })}
            />
            <Field
              label={t('inspector.duckThreshold')}
              type="number"
              min={-60}
              max={0}
              step={1}
              value={duck.threshold}
              disabled={locked}
              onCommit={(threshold) => setDuck({ threshold: Number(threshold) })}
            />
          </div>
          <div className="field-row">
            <Field
              label={t('inspector.duckAttack')}
              type="number"
              min={1}
              max={2000}
              step={5}
              value={duck.attack}
              disabled={locked}
              onCommit={(attack) => setDuck({ attack: Number(attack) })}
            />
            <Field
              label={t('inspector.duckRelease')}
              type="number"
              min={10}
              max={5000}
              step={10}
              value={duck.release}
              disabled={locked}
              onCommit={(release) => setDuck({ release: Number(release) })}
            />
          </div>
        </>
      )}
      <p className="inspector__meta">{t('inspector.audioHint')}</p>
    </section>
  );
}
