import {
  AUDIO_EQ_NONE,
  type AudioEq,
  type Clip,
  type Compressor,
  type Duck,
  type Multiband,
  type MultibandBand,
  type Project,
  type Reverb,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT, type MessageKey } from '../i18n/index.js';
import { Field } from './Field.js';

const DEFAULT_DUCK = { amount: 12, attack: 15, release: 250, threshold: -30 } as const;
const DEFAULT_REVERB: Reverb = { send: 0.35, decay: 1.8, predelay: 20 };
const DEFAULT_COMPRESSOR: Compressor = { threshold: -18, ratio: 4, attack: 20, release: 250, makeup: 0 };
const DEFAULT_BAND: MultibandBand = { threshold: -18, ratio: 3, makeup: 0 };
const DEFAULT_MULTIBAND: Multiband = { lowHz: 200, highHz: 4000, low: { ...DEFAULT_BAND }, mid: { ...DEFAULT_BAND }, high: { ...DEFAULT_BAND } };
const KIND_KEY: Record<Track['kind'], MessageKey> = { video: 'track.video', audio: 'track.audio', caption: 'track.caption' };
const BANDS = ['low', 'mid', 'high'] as const;
const BAND_LABEL: Record<(typeof BANDS)[number], { threshold: MessageKey; ratio: MessageKey; makeup: MessageKey }> = {
  low: { threshold: 'inspector.mbLowThreshold', ratio: 'inspector.mbLowRatio', makeup: 'inspector.mbLowMakeup' },
  mid: { threshold: 'inspector.mbMidThreshold', ratio: 'inspector.mbMidRatio', makeup: 'inspector.mbMidMakeup' },
  high: { threshold: 'inspector.mbHighThreshold', ratio: 'inspector.mbHighRatio', makeup: 'inspector.mbHighMakeup' },
};

/** EQ, pitch, ducking, reverb, compressor and multiband EQ for a clip that carries sound; silent clips get no panel. */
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
  const reverb: Reverb | null = clip.reverb ?? null;
  const compressor: Compressor | null = clip.compressor ?? null;
  const multiband: Multiband | null = clip.multiband ?? null;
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

  function setReverb(patch: Partial<Reverb>): void {
    if (reverb === null) return;
    update({ reverb: { ...reverb, ...patch } });
  }

  function setCompressor(patch: Partial<Compressor>): void {
    if (compressor === null) return;
    update({ compressor: { ...compressor, ...patch } });
  }

  function setMultiband(patch: Partial<Multiband>): void {
    if (multiband === null) return;
    update({ multiband: { ...multiband, ...patch } });
  }

  function setBand(band: (typeof BANDS)[number], patch: Partial<MultibandBand>): void {
    if (multiband === null) return;
    update({ multiband: { ...multiband, [band]: { ...multiband[band], ...patch } } });
  }

  return (
    <section className="inspector__section audiofx" aria-label={t('inspector.audio')}>
      <div className="finishing__head">
        <h3>{t('inspector.audio')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={locked}
          onClick={() => update({ pitch: 0, eq: AUDIO_EQ_NONE, duck: null, reverb: null, compressor: null, multiband: null })}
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
      <label className="finishing__toggle audiofx__toggle">
        <input
          type="checkbox"
          checked={reverb !== null}
          disabled={locked}
          onChange={(event) => update({ reverb: event.target.checked ? { ...DEFAULT_REVERB } : null })}
        />
        {t('inspector.reverb')}
      </label>
      {reverb === null ? null : (
        <div className="field-row">
          <Field label={t('inspector.reverbSend')} type="number" min={0} max={1} step={0.05} value={reverb.send} disabled={locked} onCommit={(send) => setReverb({ send: Number(send) })} />
          <Field label={t('inspector.reverbDecay')} type="number" min={0.1} max={8} step={0.1} value={reverb.decay} disabled={locked} onCommit={(decay) => setReverb({ decay: Number(decay) })} />
          <Field label={t('inspector.reverbPredelay')} type="number" min={0} max={200} step={5} value={reverb.predelay} disabled={locked} onCommit={(predelay) => setReverb({ predelay: Number(predelay) })} />
        </div>
      )}
      <label className="finishing__toggle audiofx__toggle">
        <input
          type="checkbox"
          checked={compressor !== null}
          disabled={locked}
          onChange={(event) => update({ compressor: event.target.checked ? { ...DEFAULT_COMPRESSOR } : null })}
        />
        {t('inspector.compressor')}
      </label>
      {compressor === null ? null : (
        <>
          <div className="field-row">
            <Field label={t('inspector.compThreshold')} type="number" min={-60} max={0} step={1} value={compressor.threshold} disabled={locked} onCommit={(threshold) => setCompressor({ threshold: Number(threshold) })} />
            <Field label={t('inspector.compRatio')} type="number" min={1} max={20} step={0.5} value={compressor.ratio} disabled={locked} onCommit={(ratio) => setCompressor({ ratio: Number(ratio) })} />
            <Field label={t('inspector.compMakeup')} type="number" min={0} max={24} step={1} value={compressor.makeup} disabled={locked} onCommit={(makeup) => setCompressor({ makeup: Number(makeup) })} />
          </div>
          <div className="field-row">
            <Field label={t('inspector.compAttack')} type="number" min={0.01} max={2000} step={1} value={compressor.attack} disabled={locked} onCommit={(attack) => setCompressor({ attack: Number(attack) })} />
            <Field label={t('inspector.compRelease')} type="number" min={1} max={9000} step={10} value={compressor.release} disabled={locked} onCommit={(release) => setCompressor({ release: Number(release) })} />
          </div>
        </>
      )}
      <label className="finishing__toggle audiofx__toggle">
        <input
          type="checkbox"
          checked={multiband !== null}
          disabled={locked}
          onChange={(event) => update({ multiband: event.target.checked ? { ...DEFAULT_MULTIBAND, low: { ...DEFAULT_BAND }, mid: { ...DEFAULT_BAND }, high: { ...DEFAULT_BAND } } : null })}
        />
        {t('inspector.multiband')}
      </label>
      {multiband === null ? null : (
        <>
          <div className="field-row">
            <Field label={t('inspector.mbLowHz')} type="number" min={20} max={2000} step={10} value={multiband.lowHz} disabled={locked} onCommit={(lowHz) => setMultiband({ lowHz: Number(lowHz) })} />
            <Field label={t('inspector.mbHighHz')} type="number" min={1000} max={20000} step={100} value={multiband.highHz} disabled={locked} onCommit={(highHz) => setMultiband({ highHz: Number(highHz) })} />
          </div>
          {BANDS.map((band) => (
            <div className="field-row" key={band}>
              <Field label={t(BAND_LABEL[band].threshold)} type="number" min={-60} max={0} step={1} value={multiband[band].threshold} disabled={locked} onCommit={(threshold) => setBand(band, { threshold: Number(threshold) })} />
              <Field label={t(BAND_LABEL[band].ratio)} type="number" min={1} max={20} step={0.5} value={multiband[band].ratio} disabled={locked} onCommit={(ratio) => setBand(band, { ratio: Number(ratio) })} />
              <Field label={t(BAND_LABEL[band].makeup)} type="number" min={-12} max={24} step={1} value={multiband[band].makeup} disabled={locked} onCommit={(makeup) => setBand(band, { makeup: Number(makeup) })} />
            </div>
          ))}
        </>
      )}
      <p className="inspector__meta">{t('inspector.audioHint')}</p>
    </section>
  );
}
