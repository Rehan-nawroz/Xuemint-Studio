import { useEffect, useMemo, useRef, useState } from 'react';
import type { Asset } from '@xuemint/schema';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT, type MessageKey } from '../i18n/index.js';

type LibraryItem = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  width: number | null;
  height: number | null;
  duration: number | null;
  orientation: 'landscape' | 'portrait' | 'square' | 'none';
  license: string;
  credit: string;
  description: string;
  tags?: string[];
  bpm?: number | null;
  category?: string;
  loop?: boolean;
};

type KindFilter = 'all' | 'image' | 'video' | 'audio';

const CATEGORY_KEY: Record<string, MessageKey> = {
  whoosh: 'media.catWhoosh',
  impact: 'media.catImpact',
  riser: 'media.catRiser',
  foley: 'media.catFoley',
  ambience: 'media.catAmbience',
  drums: 'media.catDrums',
  music: 'media.catMusic',
  tone: 'media.catTone',
};

export function LibraryBrowser({
  dir,
  client,
  onImported,
}: {
  dir: string;
  client: StudioApi;
  onImported: (asset: Asset) => void;
}) {
  const t = useT();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [category, setCategory] = useState('all');
  const [tag, setTag] = useState('all');
  const [bpmMin, setBpmMin] = useState('');
  const [bpmMax, setBpmMax] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let live = true;
    void client
      .get<{ items: LibraryItem[] }>('api/library')
      .then((reply) => {
        if (live) setItems(reply.items);
      })
      .catch((failure: unknown) => {
        if (live) setError(describeError(failure));
      });
    return () => {
      live = false;
    };
  }, [client]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    [],
  );

  const categories = useMemo(
    () =>
      [...new Set((items ?? []).map((item) => item.category).filter((value): value is string => typeof value === 'string' && value !== ''))].sort(),
    [items],
  );
  const tags = useMemo(() => [...new Set((items ?? []).flatMap((item) => item.tags ?? []))].sort(), [items]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const min = bpmMin.trim() === '' ? null : Number(bpmMin);
    const max = bpmMax.trim() === '' ? null : Number(bpmMax);
    return (items ?? []).filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false;
      if (category !== 'all' && item.category !== category) return false;
      if (tag !== 'all' && !(item.tags ?? []).includes(tag)) return false;
      if (min !== null && Number.isFinite(min) && (item.bpm === null || item.bpm === undefined || item.bpm < min)) return false;
      if (max !== null && Number.isFinite(max) && (item.bpm === null || item.bpm === undefined || item.bpm > max)) return false;
      if (needle === '') return true;
      return `${item.name} ${item.description} ${item.credit} ${(item.tags ?? []).join(' ')} ${item.category ?? ''}`.toLowerCase().includes(needle);
    });
  }, [items, kind, category, tag, bpmMin, bpmMax, query]);

  const chosen = filtered.find((item) => item.id === selected) ?? null;

  async function add(item: LibraryItem): Promise<void> {
    setImporting(item.id);
    setError(null);
    try {
      const reply = await client.post<{ asset: Asset }>(`api/projects/${encodeURIComponent(dir)}/library/${item.id}`);
      setAdded((current) => new Set(current).add(item.id));
      onImported(reply.asset);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setImporting(null);
    }
  }

  function toggleAudition(item: LibraryItem): void {
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    if (playing === item.id) {
      audio.pause();
      setPlaying(null);
      return;
    }
    audio.onended = () => setPlaying((current) => (current === item.id ? null : current));
    audio.src = `api/library/${item.id}/file`;
    audio.currentTime = 0;
    setPlaying(item.id);
    try {
      const started = audio.play();
      if (started !== undefined) void started.catch(() => setPlaying(null));
    } catch {
      setPlaying(null);
    }
  }

  function categoryLabel(value: string): string {
    const key = CATEGORY_KEY[value];
    return key === undefined ? value : t(key);
  }

  return (
    <section className="library" aria-label={t('media.tabFree')}>
      <div className="library__filters">
        <label className="media-pool__search">
          <Icon name="search" size={13} />
          <input
            type="search"
            value={query}
            placeholder={t('media.searchFreePlaceholder')}
            aria-label={t('media.searchFreePlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="library__kinds" role="group" aria-label={t('media.typeAria')}>
          {(['all', 'image', 'video', 'audio'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="library__kind"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {value === 'all' ? t('common.all') : value === 'image' ? t('media.stills') : value === 'video' ? t('media.clips') : t('track.audio')}
            </button>
          ))}
        </div>
        <div className="library__sounds">
          <label className="field">
            <span className="field__label">{t('media.category')}</span>
            <select
              className="field__input"
              aria-label={t('media.category')}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="all">{t('media.allCategories')}</option>
              {categories.map((value) => (
                <option key={value} value={value}>
                  {categoryLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t('media.tag')}</span>
            <select className="field__input" aria-label={t('media.tag')} value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="all">{t('media.allTags')}</option>
              {tags.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t('media.bpmMin')}</span>
            <input
              className="field__input"
              type="number"
              min={20}
              max={400}
              aria-label={t('media.bpmMin')}
              placeholder="60"
              value={bpmMin}
              onChange={(event) => setBpmMin(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field__label">{t('media.bpmMax')}</span>
            <input
              className="field__input"
              type="number"
              min={20}
              max={400}
              aria-label={t('media.bpmMax')}
              placeholder="180"
              value={bpmMax}
              onChange={(event) => setBpmMax(event.target.value)}
            />
          </label>
        </div>
      </div>
      {error === null ? null : <p role="alert" className="media-pool__error">{error}</p>}
      {items === null ? (
        <p className="media-pool__empty">{t('media.readingFree')}</p>
      ) : filtered.length === 0 ? (
        <p className="media-pool__empty">{t('media.noFreeMatch')}</p>
      ) : (
        <div className="library__grid">
          {filtered.map((item) => (
            <div key={item.id} className="library__card-wrap">
              <button
                type="button"
                className="library__card"
                aria-pressed={selected === item.id}
                aria-label={t('media.previewNamed', { name: item.name })}
                onClick={() => setSelected((current) => (current === item.id ? null : item.id))}
              >
                {item.kind === 'audio' ? (
                  <span className="library__sound"><Icon name="music" size={22} /></span>
                ) : item.kind === 'video' ? (
                  <video
                    className="library__clip"
                    src={`api/library/${item.id}/file`}
                    muted
                    playsInline
                    preload="metadata"
                    aria-hidden="true"
                  />
                ) : (
                  <img src={`api/library/${item.id}/file`} alt="" loading="lazy" />
                )}
                <span className="library__card-name">{item.name}</span>
                <span className="library__card-meta">
                  {item.kind === 'audio'
                    ? item.bpm === null || item.bpm === undefined
                      ? t('track.audio')
                      : t('media.bpmLabel', { bpm: item.bpm })
                    : item.kind === 'video'
                      ? t('media.clip')
                      : t('media.still')}
                </span>
              </button>
              {item.kind === 'audio' ? (
                <button
                  type="button"
                  className="library__audition"
                  aria-pressed={playing === item.id}
                  aria-label={playing === item.id ? t('media.stopNamed', { name: item.name }) : t('media.auditionNamed', { name: item.name })}
                  onClick={() => toggleAudition(item)}
                >
                  <Icon name={playing === item.id ? 'pause' : 'play'} size={12} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {chosen === null ? null : (
        <aside className="library__detail" aria-label={t('media.detailsAria', { name: chosen.name })}>
          <button type="button" className="library__close" aria-label={t('media.closePreview')} onClick={() => setSelected(null)}>
            <Icon name="close" size={12} />
          </button>
          <div className="library__preview">
            {chosen.kind === 'image' ? (
              <img src={`api/library/${chosen.id}/file`} alt={chosen.name} />
            ) : chosen.kind === 'video' ? (
              <video src={`api/library/${chosen.id}/file`} controls preload="metadata" />
            ) : (
              <audio src={`api/library/${chosen.id}/file`} controls preload="metadata" />
            )}
          </div>
          <div className="library__detail-copy">
            <h3>{chosen.name}</h3>
            <p>{chosen.description}</p>
            {(chosen.tags ?? []).length > 0 ? (
              <p className="library__tags">{chosen.tags!.map((value) => `#${value}`).join(' ')}</p>
            ) : null}
            <p className="library__license">
              {chosen.license} · {chosen.credit}
            </p>
            <button
              type="button"
              className="button button--primary"
              disabled={importing !== null || added.has(chosen.id)}
              onClick={() => void add(chosen)}
            >
              {added.has(chosen.id) ? t('media.inProject') : importing === chosen.id ? t('common.importing') : t('media.importToProject')}
            </button>
          </div>
        </aside>
      )}
    </section>
  );
}
