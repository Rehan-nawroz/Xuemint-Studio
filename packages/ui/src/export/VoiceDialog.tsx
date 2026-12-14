import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { newId, type Asset } from '@xuemint/schema';
import type { EditorState } from '../store/editor.js';
import { describeError } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';

const VOICES = ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'] as const;
const USD_PER_MILLION_CHARACTERS = 15;

function costOf(characters: number): string {
  const amount = (characters / 1_000_000) * USD_PER_MILLION_CHARACTERS;
  if (amount === 0) return '$0.00';
  return amount < 0.01 ? `$${amount.toFixed(4)}` : `$${amount.toFixed(2)}`;
}

export function VoiceDialog({ store, dir, onClose }: { store: StoreApi<EditorState>; dir: string; onClose: () => void }) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const [text, setText] = useState('');
  const [voice, setVoice] = useState<string>('alloy');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asset, setAsset] = useState<Asset | null>(null);

  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [busy, onClose]);

  async function generate(): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === '' || !confirmed) return;
    setBusy(true);
    setError(null);
    const at = store.getState().playhead;
    try {
      const created = await store.getState().client.post<{ asset: Asset }>(
        `api/projects/${encodeURIComponent(dir)}/generate/voice`,
        { text: trimmed, voice, confirm: true },
      );
      setAsset(created.asset);
      await store.getState().load(dir);
      store.getState().seek(at);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function addToTimeline(): Promise<void> {
    if (asset === null || project === null) return;
    const current = store.getState().project;
    if (current === null) return;
    const track = current.tracks.find((candidate) => candidate.kind === 'audio');
    const trackId = track?.id ?? newId('trk');
    const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
    if (track === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind: 'audio' } });
    const duration = asset.duration !== null && asset.duration > 0 ? asset.duration : 5;
    ops.push({ op: 'clip.add', args: { trackId, assetId: asset.id, start: store.getState().playhead, duration } });
    if (await store.getState().apply(ops)) onClose();
  }

  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="dialog voice-over" role="dialog" aria-modal="true" aria-label={t('voice.title')}>
        <header className="dialog__header">
          <h2 className="dialog__title">{t('voice.title')}</h2>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose} disabled={busy}>
            <Icon name="close" />
          </button>
        </header>
        {asset === null ? (
          <>
            <p className="dialog__hint">{t('voice.desc')}</p>
            <label className="field">
              <span>{t('voice.script')}</span>
              <textarea
                aria-label={t('voice.scriptAria')}
                value={text}
                maxLength={4096}
                rows={5}
                placeholder={t('voice.placeholder')}
                onChange={(event) => setText(event.target.value)}
                autoFocus
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>{t('canvas.voice')}</span>
                <select aria-label={t('canvas.voice')} value={voice} onChange={(event) => setVoice(event.target.value)}>
                  {VOICES.map((name) => <option key={name} value={name}>{name[0]?.toUpperCase()}{name.slice(1)}</option>)}
                </select>
              </label>
              <div className="field">
                <span>{t('voice.characters')}</span>
                <output className="voice-over__count" aria-label={t('voice.characterCountAria')}>{text.length} / 4096</output>
              </div>
            </div>
            <p className="voice-over__cost">
              <span>{t('voice.price')}</span>
              <strong>{t('voice.estimatedCost', { cost: costOf(text.length) })}</strong>
            </p>
            <label className="check">
              <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              {t('voice.confirm')}
            </label>
            {error === null ? null : <p className="dialog__error" role="alert">{error}</p>}
            <div className="dialog__actions">
              <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
              <Button variant="primary" onClick={() => void generate()} disabled={busy || text.trim() === '' || !confirmed}>
                {busy ? t('voice.generating') : t('canvas.generate')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="voice-over__success"><Icon name="check" size={14} /> {t('voice.ready', { name: asset.path.split('/').at(-1) ?? '' })}</p>
            {error === null ? null : <p className="dialog__error" role="alert">{error}</p>}
            <div className="dialog__actions">
              <Button onClick={onClose}>{t('common.close')}</Button>
              <Button variant="primary" onClick={() => void addToTimeline()}>{t('canvas.addToTimeline')}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
