import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import { curveLayout, textChunks, type Asset } from '@xuemint/schema';
import type { EditorState, Op, Selection } from '../store/editor.js';
import type { StudioApi } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import {
  ALL_TEXT_PRESETS,
  CAPTION_PRESETS,
  CATEGORY_ORDER,
  EFFECT_PRESETS,
  FILTER_PRESETS,
  STICKER_PRESETS,
  TEMPLATE_PRESETS,
  TRANSITION_PRESETS,
  VFX_PRESETS,
  type CaptionPreset,
  type EffectPreset,
  type FilterPreset,
  type TemplatePreset,
  type TextPreset,
  type TextStyleFields,
  type TransitionPreset,
  type VfxPreset,
} from './catalog.js';
import {
  adjustmentOps,
  captionStyleOps,
  effectOps,
  filterOps,
  readFavorites,
  templateOps,
  textPresetOps,
  toggleFavorite,
  transitionOps,
  vfxOps,
} from './apply.js';
import { effectMotion, filterGradeStyle, previewSrc, transitionPreviewKey, vfxPresetPreview } from './previews.js';

/** The creative sections the rail offers; Media and the workspaces live outside this panel. */
export type LibrarySection = 'audio' | 'text' | 'stickers' | 'effects' | 'transitions' | 'filters' | 'captions' | 'templates' | 'adjustments';

export const LIBRARY_SECTIONS: Array<{ id: LibrarySection; label: string }> = [
  { id: 'audio', label: 'Audio' },
  { id: 'text', label: 'Text' },
  { id: 'stickers', label: 'Stickers' },
  { id: 'effects', label: 'Effects' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'filters', label: 'Filters' },
  { id: 'captions', label: 'Captions' },
  { id: 'templates', label: 'Templates' },
  { id: 'adjustments', label: 'Adjustments' },
];

/** Narrowing for the rail: workspace ids that the creative panel serves. */
export function isLibrarySection(id: string): id is LibrarySection {
  return LIBRARY_SECTIONS.some((section) => section.id === id);
}

type CatalogItem = {
  id: string;
  name: string;
  category: string;
  /** Extra lowercase words matched by the search box (tags, sample words, …). */
  search?: string;
  thumb: React.ReactNode;
  apply: () => void | Promise<void>;
};

const TITLES: Record<LibrarySection, { heading: string; hint: string }> = {
  audio: { heading: 'Audio', hint: 'Sound in this film' },
  text: { heading: 'Text', hint: 'Titles and subtitles' },
  stickers: { heading: 'Stickers', hint: 'Place art on the canvas' },
  effects: { heading: 'Effects', hint: 'Camera motion & visual FX' },
  transitions: { heading: 'Transitions', hint: 'How cuts arrive' },
  filters: { heading: 'Filters', hint: 'Grades and tones' },
  captions: { heading: 'Captions', hint: 'How captions read' },
  templates: { heading: 'Templates', hint: 'Dress the whole film' },
  adjustments: { heading: 'Adjustments', hint: 'Fine tune the picture' },
};

/* ---- small thumb renderers: previews are drawn, never downloaded ---- */

function outlineShadow(style: TextStyleFields, scale: number): string {
  const parts: string[] = [];
  const w = style.outlineWidth * scale;
  if (w > 0) parts.push(`${w}px 0 0 ${style.outlineColor}`, `-${w}px 0 0 ${style.outlineColor}`, `0 ${w}px 0 ${style.outlineColor}`, `0 -${w}px 0 ${style.outlineColor}`);
  if (style.shadow > 0) parts.push(`${style.shadow * scale}px ${style.shadow * scale}px 0 ${style.shadowColor}`);
  return parts.join(', ');
}

function animationBadge(animation: string | undefined): React.ReactNode {
  if (animation === undefined || animation === 'none') return null;
  return (
    <span className="creative__badge" data-animation={animation} aria-hidden="true">
      ✦
    </span>
  );
}

function textThumb(preset: TextPreset): React.ReactNode {
  const style = preset.style;
  const label = preset.value ?? 'Aa';
  const gradient = style.fill === 'gradient';
  const curved = (style.curve ?? 0) !== 0;
  const colourStyle: React.CSSProperties = gradient
    ? {
        color: 'transparent',
        backgroundImage: `linear-gradient(${style.fillAngle ?? 180}deg, ${style.color}, ${style.fillColor2 ?? '#000000'})`,
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
      }
    : { color: style.color };
  const glyphStyle: React.CSSProperties = {
    fontFamily: style.fontFamily,
    fontWeight: style.bold ? 800 : 400,
    fontStyle: style.italic ? 'italic' : 'normal',
    letterSpacing: curved ? undefined : `${(style.letterSpacing ?? 0) / 16}em`,
    textTransform: style.uppercase ? 'uppercase' : 'none',
    textShadow: outlineShadow(style, 0.32),
    backgroundColor: style.box ? `rgba(20, 22, 24, ${style.boxOpacity ?? 1})` : undefined,
    padding: style.box ? '4px 12px' : undefined,
    borderRadius: style.box ? 'var(--radius)' : undefined,
    ...colourStyle,
  };
  if (curved) {
    const layout = curveLayout(label, style.curve ?? 0, 12, (style.letterSpacing ?? 0) * 0.4);
    const scale = Math.min(1, 64 / Math.max(1, layout.width));
    return (
      <span className="creative__textthumb">
        <span
          className="creative__glyph creative__glyph--curve"
          style={{ ...glyphStyle, width: layout.width * scale, height: layout.height * scale }}
        >
          {layout.chars.map((glyph, index) =>
            glyph.char === ' ' ? null : (
              <span
                key={`${glyph.line}-${glyph.index}-${index}`}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: `translate(-50%, -50%) translate(${glyph.x * scale}px, ${glyph.y * scale}px) rotate(${glyph.rotation}deg)`,
                }}
              >
                {style.uppercase ? glyph.char.toUpperCase() : glyph.char}
              </span>
            ),
          )}
        </span>
        {animationBadge(style.animation)}
      </span>
    );
  }
  const pieces =
    preset.runs !== undefined && preset.runs.length > 0 && preset.value !== undefined && !gradient
      ? textChunks(preset.value, preset.runs)
      : null;
  return (
    <span className="creative__textthumb">
      <span
        className={`creative__glyph${preset.value !== undefined ? ' creative__glyph--sample' : ''}`}
        style={glyphStyle}
      >
        {pieces === null
          ? label
          : pieces.map((chunk, index) => (
              <span key={`${chunk.start}-${chunk.end}-${index}`} style={{ color: chunk.run?.color }}>
                {chunk.text}
              </span>
            ))}
      </span>
      {animationBadge(style.animation)}
    </span>
  );
}

const LOOK_HUE: Record<FilterPreset['look'], number> = {
  none: 0,
  warm: 32,
  cool: 210,
  mono: 0,
  vintage: 38,
  cinematic: 222,
  vivid: 338,
};

function filterGradient(preset: FilterPreset): string {
  const hue = LOOK_HUE[preset.look];
  const sat = preset.look === 'mono' ? 8 : Math.round(46 + (preset.tone.saturation ?? 0) * 30);
  const light = Math.round(56 + (preset.tone.brightness ?? 0) * 60);
  return `linear-gradient(135deg, hsl(${hue}, ${sat}%, ${light}%), hsl(${hue + 16}, ${sat}%, ${Math.max(18, light - 24)}%))`;
}

function stickerThumb(id: string, name: string): React.ReactNode {
  return <img className="creative__sticker" src={`/api/stickers/${id}.png`} alt={name} width={52} height={52} />;
}

/* ---- effect and filter previews: a real still with the preset painted on it ---- */

/** A picture effect: the still carries its camera, which plays while the card is hovered. */
function motionThumb(preset: EffectPreset): React.ReactNode {
  const motion = effectMotion(preset);
  return (
    <span className="creative__preview" data-motion={motion.key} style={{ '--fx-strength': motion.strength } as React.CSSProperties}>
      <img className="creative__preview-img" src={previewSrc(preset.id)} alt="" loading="lazy" draggable={false} />
    </span>
  );
}

/** A visual-effect preset preview: the still wears CSS approximations of the VFX stack. */
function vfxThumb(preset: VfxPreset): React.ReactNode {
  const fx = vfxPresetPreview(preset);
  return (
    <span className="creative__preview" data-motion="breathe" style={{ '--fx-strength': 0.8 } as React.CSSProperties}>
      <img
        className="creative__preview-img"
        src={previewSrc(preset.id)}
        alt=""
        loading="lazy"
        draggable={false}
        style={{ filter: fx.filter ?? undefined, transform: fx.transform ?? undefined }}
      />
      {fx.tint !== null ? (
        <span
          className="creative__preview-tint"
          style={{ background: fx.tint, opacity: fx.tintOpacity, mixBlendMode: fx.tintBlend as React.CSSProperties['mixBlendMode'] }}
        />
      ) : null}
      {fx.scanlines ? <span className="creative__preview-scanlines" aria-hidden="true" /> : null}
      {fx.vignette > 0 ? <span className="creative__preview-vignette" style={{ opacity: fx.vignette }} aria-hidden="true" /> : null}
      {fx.letterbox > 0 ? (
        <>
          <span className="creative__preview-bar creative__preview-bar--top" style={{ height: `${fx.letterbox * 100}%` }} aria-hidden="true" />
          <span className="creative__preview-bar creative__preview-bar--bottom" style={{ height: `${fx.letterbox * 100}%` }} aria-hidden="true" />
        </>
      ) : null}
    </span>
  );
}

/** A transition preset preview: hover animates the cut style on a real still. */
function transitionThumb(preset: TransitionPreset): React.ReactNode {
  const key = transitionPreviewKey(preset.kind);
  return (
    <span className="creative__preview" data-motion={key} style={{ '--fx-strength': 1 } as React.CSSProperties}>
      <img className="creative__preview-img" src={previewSrc(preset.id)} alt="" loading="lazy" draggable={false} />
      <span className="creative__trans-pill">{preset.duration.toFixed(2)}s</span>
    </span>
  );
}

/** A grade: the still already wears the tone, with a warm/cool wash for the temperature. */
function gradeThumb(preset: FilterPreset): React.ReactNode {
  const grade = filterGradeStyle(preset);
  return (
    <span className="creative__preview" data-motion="breathe" style={{ '--fx-strength': 1 } as React.CSSProperties}>
      <img
        className="creative__preview-img"
        src={previewSrc(preset.id)}
        alt=""
        loading="lazy"
        draggable={false}
        style={{ filter: grade.filter ?? undefined }}
      />
      {grade.tint !== null ? (
        <span className="creative__preview-tint" style={{ background: grade.tint, opacity: grade.tintOpacity }} />
      ) : null}
    </span>
  );
}

function captionThumb(preset: CaptionPreset): React.ReactNode {
  const style = preset.style;
  const gradient = style.fill === 'gradient';
  return (
    <span className={`creative__caption creative__caption--${preset.position}`}>
      <span className="creative__textthumb">
        <span
          className="creative__glyph creative__glyph--small"
          style={{
            fontFamily: style.fontFamily,
            fontWeight: style.bold ? 800 : 400,
            fontStyle: style.italic ? 'italic' : 'normal',
            textTransform: style.uppercase ? 'uppercase' : 'none',
            textShadow: outlineShadow(style, 0.28),
            backgroundColor: style.box ? `rgba(20, 22, 24, ${style.boxOpacity ?? 1})` : undefined,
            padding: style.box ? '2px 8px' : undefined,
            borderRadius: style.box ? 'calc(var(--radius) / 2)' : undefined,
            ...(gradient
              ? {
                  color: 'transparent',
                  backgroundImage: `linear-gradient(${style.fillAngle ?? 180}deg, ${style.color}, ${style.fillColor2 ?? '#000000'})`,
                  WebkitBackgroundClip: 'text',
                  backgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }
              : { color: style.color }),
          }}
        >
          Caption
        </span>
        {animationBadge(style.animation)}
      </span>
    </span>
  );
}

function templateThumb(preset: TemplatePreset, filter?: FilterPreset, text?: TextPreset): React.ReactNode {
  return (
    <span className="creative__template" style={{ background: filter !== undefined ? filterGradient(filter) : 'var(--surface-sunken)' }}>
      <span className="creative__template-chip" style={{ fontFamily: text?.style.fontFamily }}>
        {preset.name}
      </span>
    </span>
  );
}

/* ---- the panel ---- */

export function LibraryPanel({
  store,
  dir,
  client,
  section,
  onInsert,
}: {
  store: StoreApi<EditorState>;
  dir: string;
  client?: StudioApi;
  section: LibrarySection;
  /** The editor guards insertion so mismatched media can ask how to fit the project. */
  onInsert?: (asset: Asset) => void;
}) {
  const project = useStore(store, (state) => state.project);
  const selection = useStore(store, (state) => state.selection);
  const playhead = useStore(store, (state) => state.playhead);
  const t = useT();
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => readFavorites(section));
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    setCategory('all');
    setQuery('');
    setFavorites(readFavorites(section));
    setPending(null);
  }, [section]);

  if (project === null) return null;

  const title = TITLES[section];
  const categories =
    section === 'effects'
      ? [...(CATEGORY_ORDER.effects ?? []), ...(CATEGORY_ORDER.vfx ?? [])]
      : (CATEGORY_ORDER[section] ?? []);

  function run(ops: Op[]): void {
    if (ops.length === 0) return;
    void store.getState().apply(ops);
  }

  function insertAsset(asset: Asset): void {
    if (onInsert !== undefined) {
      onInsert(asset);
      return;
    }
    const current = store.getState().project;
    if (current === null) return;
    const kind = asset.kind === 'audio' ? 'audio' : 'video';
    const track = current.tracks.find((candidate) => candidate.kind === kind);
    const trackId = track?.id ?? `trk-${kind}-main`;
    const ops: Op[] = [];
    if (track === undefined) ops.push({ op: 'track.add', args: { id: trackId, kind } });
    const duration = asset.duration !== null && asset.duration > 0 ? asset.duration : 5;
    ops.push({ op: 'clip.add', args: { trackId, assetId: asset.id, start: playhead, duration } });
    run(ops);
  }

  async function addSticker(id: string): Promise<void> {
    if (client === undefined) return;
    setPending(id);
    try {
      const { asset } = await client.post<{ asset: Asset }>(`/api/projects/${encodeURIComponent(dir)}/stickers/${id}`);
      insertAsset(asset);
    } catch {
      store.getState().notify('error', 'That sticker could not be added.');
    } finally {
      setPending(null);
    }
  }

  const items: CatalogItem[] = useMemo(() => {
    const targets: Selection | null = selection;
    if (section === 'text') {
      return ALL_TEXT_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        search: [preset.name, preset.category, preset.value ?? '', ...(preset.tags ?? [])].join(' ').toLowerCase(),
        thumb: textThumb(preset),
        apply: () => run(textPresetOps(project, preset, playhead)),
      }));
    }
    if (section === 'stickers') {
      return STICKER_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        thumb: stickerThumb(preset.id, preset.name),
        apply: () => addSticker(preset.id),
      }));
    }
    if (section === 'effects') {
      const motions: CatalogItem[] = EFFECT_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        search: [preset.name, preset.category, preset.motion, 'motion', 'camera', ...preset.tags].join(' ').toLowerCase(),
        thumb: motionThumb(preset),
        apply: () => run(effectOps(project, preset, targets)),
      }));
      const visuals: CatalogItem[] = VFX_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        search: [preset.name, preset.category, 'vfx', 'effect', ...preset.effects.map((e) => e.id), ...preset.tags].join(' ').toLowerCase(),
        thumb: vfxThumb(preset),
        apply: () => run(vfxOps(project, preset, targets)),
      }));
      return [...motions, ...visuals];
    }
    if (section === 'transitions') {
      return TRANSITION_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        search: [preset.name, preset.category, preset.kind, 'transition', ...preset.tags].join(' ').toLowerCase(),
        thumb: transitionThumb(preset),
        apply: () => run(transitionOps(project, preset, targets)),
      }));
    }
    if (section === 'filters') {
      return FILTER_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        thumb: gradeThumb(preset),
        apply: () => run(filterOps(project, preset, targets)),
      }));
    }
    if (section === 'captions') {
      return CAPTION_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        thumb: captionThumb(preset),
        apply: () => run(captionStyleOps(project, preset)),
      }));
    }
    return TEMPLATE_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      category: preset.category,
      thumb: templateThumb(
        preset,
        FILTER_PRESETS.find((entry) => entry.id === preset.filter),
        ALL_TEXT_PRESETS.find((entry) => entry.id === preset.text),
      ),
      apply: () => run(templateOps(project, preset, playhead)),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, project, selection, playhead, pending]);

  const visible = items.filter((item) => {
    const needle = query.trim().toLowerCase();
    if (needle !== '' && !item.name.toLowerCase().includes(needle) && !(item.search?.includes(needle) ?? false)) {
      return false;
    }
    if (category === 'all') return true;
    if (category === 'favorites') return favorites.includes(item.id);
    return item.category === category;
  });

  return (
    <div className="creative" data-testid="library-panel" data-section={section}>
      <header className="dock__head">
        <span className="dock__title">{title.heading}</span>
        <span className="dock__meta">{title.hint}</span>
      </header>
      <div className="creative__search">
        <Icon name="search" size={14} />
        <input
          type="search"
          value={query}
          placeholder={`Search ${title.heading.toLowerCase()}`}
          aria-label={`Search ${title.heading.toLowerCase()}`}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {section === 'audio' ? (
        <AudioSection project={project} onInsert={insertAsset} />
      ) : section === 'adjustments' ? (
        <AdjustSection store={store} selection={selection} />
      ) : (
        <>
          <nav className="creative__categories" aria-label={`${title.heading} categories`}>
            <button type="button" className="creative__category" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>
              All
            </button>
            <button
              type="button"
              className="creative__category"
              aria-pressed={category === 'favorites'}
              onClick={() => setCategory('favorites')}
            >
              <Icon name="star" size={12} />
              Favorites
            </button>
            {categories.map((entry) => (
              <button
                key={entry}
                type="button"
                className="creative__category"
                aria-pressed={category === entry}
                onClick={() => setCategory(entry)}
              >
                {entry.charAt(0).toUpperCase() + entry.slice(1)}
              </button>
            ))}
          </nav>
          <div className="creative__grid" data-testid="library-grid">
            {visible.map((item) => (
              <div key={item.id} className="creative__card" data-testid={`library-item-${item.id}`}>
                <button
                  type="button"
                  className="creative__thumb"
                  title={`Add ${item.name}`}
                  aria-label={`Add ${item.name}`}
                  disabled={pending === item.id}
                  onClick={() => void item.apply()}
                >
                  {item.thumb}
                </button>
                <div className="creative__row">
                  <span className="creative__name">{item.name}</span>
                  <button
                    type="button"
                    className="creative__fav"
                    aria-label={`Favorite ${item.name}`}
                    aria-pressed={favorites.includes(item.id)}
                    onClick={() => setFavorites(toggleFavorite(section, item.id))}
                  >
                    <Icon name="star" size={12} />
                  </button>
                </div>
              </div>
            ))}
            {visible.length === 0 ? <p className="creative__empty">{t('library.noMatch')}</p> : null}
          </div>
        </>
      )}
    </div>
  );
}

/* ---- audio: the film's sound, one click to place ---- */

function AudioSection({ project, onInsert }: { project: EditorState['project']; onInsert: (asset: Asset) => void }) {
  const t = useT();
  const audio = (project?.assets ?? []).filter((asset) => asset.kind === 'audio');
  if (audio.length === 0) {
    return (
      <div className="creative__empty">
        <p>{t('library.noAudio')}</p>
        <p className="creative__hint">{t('library.noAudioHint')}</p>
      </div>
    );
  }
  return (
    <ul className="creative__audio" data-testid="library-audio">
      {audio.map((asset) => (
        <li key={asset.id} className="creative__audio-row">
          <button type="button" className="creative__audio-add" onClick={() => onInsert(asset)}>
            <Icon name="music" size={14} />
            <span className="creative__name">{asset.path.split(/[\\/]/).pop() ?? asset.path}</span>
            <span className="dock__meta">{asset.duration !== null && asset.duration > 0 ? `${asset.duration.toFixed(1)}s` : ''}</span>
            <Icon name="plus" size={13} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---- adjustments: the fine dials, sent as ordinary clip updates ---- */

const SLIDERS: Array<{ key: 'brightness' | 'contrast' | 'saturation' | 'temperature' | 'opacity'; label: string; min: number; max: number; fallback: number }> = [
  { key: 'brightness', label: 'Brightness', min: -1, max: 1, fallback: 0 },
  { key: 'contrast', label: 'Contrast', min: -0.9, max: 1, fallback: 0 },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, fallback: 0 },
  { key: 'temperature', label: 'Temperature', min: -1, max: 1, fallback: 0 },
  { key: 'opacity', label: 'Opacity', min: 0, max: 1, fallback: 1 },
];

function AdjustSection({ store, selection }: { store: StoreApi<EditorState>; selection: Selection | null }) {
  const project = useStore(store, (state) => state.project);
  const clip =
    selection === null
      ? null
      : (project?.tracks.find((track) => track.id === selection.trackId)?.clips.find((entry) => entry.id === selection.clipId) ?? null);
  const [values, setValues] = useState<Record<string, number>>({});

  useEffect(() => {
    setValues({});
  }, [selection?.clipId, selection?.trackId]);

  function current(key: string, fallback: number): number {
    const stored = values[key];
    if (stored !== undefined) return stored;
    if (clip !== null && key in clip) return (clip as unknown as Record<string, number>)[key] ?? fallback;
    return fallback;
  }

  function commit(key: string, value: number): void {
    setValues((prev) => ({ ...prev, [key]: value }));
    const current2 = store.getState().project;
    if (current2 === null) return;
    void store.getState().apply(adjustmentOps(current2, { [key]: value }, selection));
  }

  function reset(): void {
    setValues({ brightness: 0, contrast: 0, saturation: 0, temperature: 0, opacity: 1 });
    const current2 = store.getState().project;
    if (current2 === null) return;
    void store
      .getState()
      .apply(adjustmentOps(current2, { brightness: 0, contrast: 0, saturation: 0, temperature: 0, opacity: 1 }, selection));
  }

  return (
    <div className="creative__adjust" data-testid="library-adjust">
      <p className="creative__hint">{clip === null ? 'Applies to every picture clip.' : `Adjusting ${clip.id}`}</p>
      {SLIDERS.map((slider) => (
        <label key={slider.key} className="creative__slider">
          <span className="creative__slider-label">
            {slider.label}
            <span className="dock__meta">{current(slider.key, slider.fallback).toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={slider.min}
            max={slider.max}
            step={0.01}
            value={current(slider.key, slider.fallback)}
            onChange={(event) => commit(slider.key, Number(event.target.value))}
          />
        </label>
      ))}
      <button type="button" className="button button--ghost" onClick={reset}>
        Reset
      </button>
    </div>
  );
}