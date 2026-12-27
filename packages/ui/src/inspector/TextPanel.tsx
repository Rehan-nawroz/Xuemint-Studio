import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  DEFAULT_TEXT_PATH,
  TEXT_ANIMATORS_MAX,
  TEXT_ANIMATOR_PROPERTIES,
  TEXT_ANIMATOR_RANGES,
  TEXT_MAX,
  TEXT_SELECTOR_TYPES,
  formatTextPathData,
  hasRunStyle,
  hasTextPath,
  parseTextPathData,
  resolveTextStyle,
  type Clip,
  type ClipText,
  type TextAnimation,
  type TextAnimator,
  type TextAnimatorProperty,
  type TextRun,
  type TextSelectorType,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import { Icon } from '../components/Icon.js';
import { useT, type MessageKey } from '../i18n/index.js';
import type { EditorState } from '../store/editor.js'
import { Field } from './Field.js';

const FONT_GROUPS = [
  { name: 'Display', fonts: ['Arial Black', 'Impact', 'Bahnschrift', 'Franklin Gothic Medium'] },
  { name: 'Sans', fonts: ['Segoe UI', 'Arial', 'Trebuchet MS', 'Verdana', 'Tahoma'] },
  { name: 'Serif', fonts: ['Georgia', 'Palatino Linotype', 'Cambria', 'Times New Roman'] },
  { name: 'Script', fonts: ['Segoe Script', 'Brush Script MT', 'Lucida Handwriting'] },
  { name: 'Mono', fonts: ['Consolas', 'Courier New'] },
];
const FONTS = FONT_GROUPS.flatMap((group) => group.fonts);

const SWATCHES = ['#FFFFFF', '#F6E7C1', '#FFD166', '#FF7A6B', '#7BF1C4', '#8AB4FF', '#E7B8FF', '#141414'];

type TextPatch = Partial<Omit<ClipText, 'value' | 'align' | 'x' | 'y'>> & {
  align?: ClipText['align'];
  x?: number | null;
  y?: number | null;
};

type Preset = { id: string; name: string; style: TextPatch };

const LOOK_BASE: TextPatch = {
  fontFamily: 'Arial',
  fontSize: 64,
  color: '#FFFFFF',
  bold: false,
  italic: false,
  underline: false,
  letterSpacing: 0,
  uppercase: false,
  outlineColor: '#000000',
  outlineWidth: 0,
  shadow: 0,
  shadowColor: '#000000',
  box: false,
  boxColor: '#000000',
  boxOpacity: 1,
  boxPadding: 18,
  animation: 'none',
};

function look(patch: TextPatch): TextPatch {
  return { ...LOOK_BASE, ...patch };
}

const PRESETS: Preset[] = [
  {
    id: 'clean',
    name: 'Clean',
    style: look({ fontFamily: 'Segoe UI', fontSize: 74, color: '#F8F5EF', letterSpacing: 3, shadow: 2 }),
  },
  {
    id: 'headline',
    name: 'Headline',
    style: look({
      fontFamily: 'Arial Black',
      fontSize: 104,
      bold: true,
      uppercase: true,
      letterSpacing: 0.5,
      outlineWidth: 4,
      shadow: 2,
      animation: 'rise',
    }),
  },
  {
    id: 'cinema',
    name: 'Cinema',
    style: look({
      fontFamily: 'Arial Black',
      fontSize: 112,
      bold: true,
      uppercase: true,
      letterSpacing: 2,
      outlineWidth: 7,
      shadow: 6,
      animation: 'rise',
    }),
  },
  {
    id: 'poster',
    name: 'Poster',
    style: look({
      fontFamily: 'Impact',
      fontSize: 122,
      color: '#F3D26B',
      bold: true,
      uppercase: true,
      letterSpacing: 1.5,
      outlineColor: '#1B1307',
      outlineWidth: 8,
      animation: 'stamp',
    }),
  },
  {
    id: 'editorial',
    name: 'Editorial',
    style: look({
      fontFamily: 'Georgia',
      fontSize: 84,
      color: '#F4E8D2',
      italic: true,
      outlineColor: '#211B13',
      outlineWidth: 1,
      shadow: 3,
      shadowColor: '#211B13',
      animation: 'fade',
    }),
  },
  {
    id: 'signature',
    name: 'Signature',
    style: look({
      fontFamily: 'Segoe Script',
      fontSize: 94,
      color: '#FFF1CA',
      outlineColor: '#4A2B18',
      outlineWidth: 2,
      shadow: 3,
      shadowColor: '#4A2B18',
      animation: 'fade',
    }),
  },
  {
    id: 'neon',
    name: 'Neon',
    style: look({
      fontFamily: 'Trebuchet MS',
      fontSize: 86,
      color: '#8AFBE0',
      bold: true,
      letterSpacing: 2,
      outlineColor: '#06352F',
      outlineWidth: 4,
      shadow: 10,
      shadowColor: '#2EE6C5',
      animation: 'pop',
    }),
  },
  {
    id: 'label',
    name: 'Label',
    style: look({
      fontFamily: 'Bahnschrift',
      fontSize: 62,
      color: '#F7F2E8',
      bold: true,
      uppercase: true,
      letterSpacing: 1.5,
      box: true,
      boxColor: '#0B0B0B',
      boxOpacity: 0.84,
      boxPadding: 24,
      animation: 'fade',
    }),
  },
  {
    id: 'gold',
    name: 'Gold',
    style: look({
      fontFamily: 'Palatino Linotype',
      fontSize: 96,
      color: '#E9C46A',
      bold: true,
      uppercase: true,
      letterSpacing: 1,
      outlineColor: '#3A2A0C',
      outlineWidth: 3,
      shadow: 3,
      shadowColor: '#1A1206',
      animation: 'zoom',
    }),
  },
];

const ANIMATIONS: { id: TextAnimation; key: string }[] = [
  { id: 'none', key: 'text.animNone' },
  { id: 'fade', key: 'text.animFade' },
  { id: 'rise', key: 'text.animRise' },
  { id: 'drop', key: 'text.animDrop' },
  { id: 'slide', key: 'text.animSlide' },
  { id: 'pop', key: 'text.animPop' },
  { id: 'zoom', key: 'text.animZoom' },
  { id: 'blur', key: 'text.animBlur' },
  { id: 'stamp', key: 'text.animStamp' },
  { id: 'slide-left', key: 'text.animSlideLeft' },
  { id: 'slide-right', key: 'text.animSlideRight' },
  { id: 'slide-up', key: 'text.animSlideUp' },
  { id: 'slide-down', key: 'text.animSlideDown' },
  { id: 'flip', key: 'text.animFlip' },
  { id: 'spin', key: 'text.animSpin' },
  { id: 'swing', key: 'text.animSwing' },
  { id: 'bounce', key: 'text.animBounce' },
  { id: 'elastic', key: 'text.animElastic' },
  { id: 'wave', key: 'text.animWave' },
  { id: 'scatter', key: 'text.animScatter' },
  { id: 'glitch', key: 'text.animGlitch' },
  { id: 'flicker', key: 'text.animFlicker' },
  { id: 'wipe', key: 'text.animWipe' },
  { id: 'shutter', key: 'text.animShutter' },
  { id: 'focus', key: 'text.animFocus' },
  { id: 'typewriter', key: 'text.animTypewriter' },
  { id: 'karaoke', key: 'text.animKaraoke' },
  { id: 'sway', key: 'text.animSway' },
  { id: 'iris', key: 'text.animIris' },
  { id: 'diagonal', key: 'text.animDiagonal' },
  { id: 'blinds', key: 'text.animBlinds' },
  { id: 'clock', key: 'text.animClock' },
  { id: 'split', key: 'text.animSplit' },
  { id: 'curtain', key: 'text.animCurtain' },
];

const FRAMES = ['none', 'solid', 'dashed', 'double'] as const;
const TEXTURES = ['none', 'grunge', 'distress', 'speckle', 'scanline', 'weathered'] as const;
const BLENDS = [
  'normal', 'screen', 'multiply', 'overlay', 'soft-light', 'hard-light', 'difference', 'exclusion', 'lighten', 'darken', 'color-dodge',
] as const;
const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back'] as const;
const EXITS = ['none', 'fade', 'blur', 'drop', 'rise', 'zoom-out', 'slide-left', 'slide-right', 'glitch', 'flicker', 'spin'] as const;

const FRAME_KEYS: Record<(typeof FRAMES)[number], MessageKey> = {
  none: 'text.fxFrameNone',
  solid: 'text.fxFrameSolid',
  dashed: 'text.fxFrameDashed',
  double: 'text.fxFrameDouble',
};
const TEXTURE_KEYS: Record<(typeof TEXTURES)[number], MessageKey> = {
  none: 'text.fxTextureNone',
  grunge: 'text.fxTextureGrunge',
  distress: 'text.fxTextureDistress',
  speckle: 'text.fxTextureSpeckle',
  scanline: 'text.fxTextureScanline',
  weathered: 'text.fxTextureWeathered',
};
const BLEND_KEYS: Record<(typeof BLENDS)[number], MessageKey> = {
  normal: 'text.blendNormal',
  screen: 'text.blendScreen',
  multiply: 'text.blendMultiply',
  overlay: 'text.blendOverlay',
  'soft-light': 'text.blendSoftLight',
  'hard-light': 'text.blendHardLight',
  difference: 'text.blendDifference',
  exclusion: 'text.blendExclusion',
  lighten: 'text.blendLighten',
  darken: 'text.blendDarken',
  'color-dodge': 'text.blendColorDodge',
};
const EASING_KEYS: Record<(typeof EASINGS)[number], MessageKey> = {
  linear: 'text.easeLinear',
  'ease-in': 'text.easeIn',
  'ease-out': 'text.easeOut',
  'ease-in-out': 'text.easeInOut',
  back: 'text.easeBack',
};
const EXIT_KEYS: Record<(typeof EXITS)[number], MessageKey> = {
  none: 'text.exitNone',
  fade: 'text.exitFade',
  blur: 'text.exitBlur',
  drop: 'text.exitDrop',
  rise: 'text.exitRise',
  'zoom-out': 'text.exitZoomOut',
  'slide-left': 'text.exitSlideLeft',
  'slide-right': 'text.exitSlideRight',
  glitch: 'text.exitGlitch',
  flicker: 'text.exitFlicker',
  spin: 'text.exitSpin',
};

function useTextDraft(store: StoreApi<EditorState>, clipId: string, remote: string) {
  const [value, setValue] = useState(remote);
  const valueRef = useRef(remote);
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    valueRef.current = remote;
    setValue(remote);
    pending.current = false;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, [clipId, remote]);

  function stopTimer(): void {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  function consume(): string {
    stopTimer();
    pending.current = false;
    return valueRef.current;
  }

  function edit(next: string): void {
    valueRef.current = next;
    setValue(next);
    pending.current = true;
    stopTimer();
    timer.current = setTimeout(() => {
      const current = consume();
      void store.getState().apply([{ op: 'clip.setText', args: { clipId, value: current } }]);
    }, 500);
  }

  function flush(): void {
    if (!pending.current) return;
    const current = consume();
    void store.getState().apply([{ op: 'clip.setText', args: { clipId, value: current } }]);
  }

  return { value, edit, flush, consume };
}

const RUN_KEYS = ['bold', 'italic', 'underline', 'fontFamily', 'fontSize', 'color'] as const;

/* Re-cut runs so the span [start, end) takes `patch` while the rest keeps the styling it had. */
function applyRunStyle(runs: readonly TextRun[], start: number, end: number, patch: Partial<TextRun>): TextRun[] {
  const bounds = new Set<number>([start, end]);
  for (const run of runs) {
    bounds.add(run.start);
    bounds.add(run.end);
  }
  const points = [...bounds].sort((a, b) => a - b);
  const out: TextRun[] = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    if (b <= a) continue;
    const active = runs.find((run) => run.start <= a && run.end >= b);
    const inside = a >= start && b <= end;
    if (active === undefined && !inside) continue;
    const props: Record<string, unknown> = {};
    if (active !== undefined) {
      for (const key of RUN_KEYS) {
        if (active[key] !== undefined) props[key] = active[key];
      }
    }
    if (inside) {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete props[key];
        else props[key] = value;
      }
    }
    const next = { start: a, end: b, ...props } as TextRun;
    if (hasRunStyle(next)) out.push(next);
  }
  return out;
}

export function TextPanel({
  store,
  track,
  clip,
  dir = '',
  onDone,
}: {
  store: StoreApi<EditorState>;
  track: Track;
  clip: Clip;
  dir?: string;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<'basic' | 'animation'>('basic');
  const t = useT();
  const draft = useTextDraft(store, clip.id, clip.text?.value ?? '');
  const [range, setRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [fontBusy, setFontBusy] = useState(false);
  const [fontError, setFontError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const fontInput = useRef<HTMLInputElement | null>(null);
  const text = clip.text;
  const style = resolveTextStyle(track, clip);
  const run = text === null ? undefined : text.runs.find((candidate) => candidate.start <= range.start && candidate.end > range.start);
  const runColor = run?.color ?? style.color;
  /* Hold the picked colour until the run comes back from the server, so the input never snaps
     back to the old colour and posts it again on its trailing change event. */
  const [colorDraft, setColorDraft] = useState(runColor);
  const sentColor = useRef(runColor.toUpperCase());
  useEffect(() => {
    setColorDraft(runColor);
    sentColor.current = runColor.toUpperCase();
  }, [runColor, clip.id, range.start, range.end]);
  const activePath = hasTextPath(style.path) ? style.path : null;
  const formattedPath = activePath === null ? '' : formatTextPathData(activePath);
  const [pathDraft, setPathDraft] = useState(formattedPath);
  const [pathError, setPathError] = useState(false);
  useEffect(() => {
    setPathDraft(formattedPath);
    setPathError(false);
  }, [clip.id, formattedPath]);
  if (text === null) return null;
  const locked = track.locked;
  const projectFonts = store.getState().project?.fonts ?? [];
  const fontFamilies = [...FONTS, ...projectFonts.map((font) => font.family)];
  const variableFont = projectFonts.find((font) => font.family === style.fontFamily && font.axes.length > 0) ?? null;

  function readSelection(): { start: number; end: number } {
    const element = areaRef.current;
    if (element === null) return range;
    return { start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 };
  }

  function styleRun(patch: Partial<TextRun>): void {
    const { start, end } = readSelection();
    if (end <= start) return;
    const value = draft.consume();
    const runs = applyRunStyle(clip.text!.runs, start, end, patch);
    void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value, runs } }]);
    setRange({ start, end });
  }

  async function addFont(file: File): Promise<void> {
    setFontError(null);
    setFontBusy(true);
    try {
      const response = await fetch(
        `api/projects/${encodeURIComponent(dir)}/fonts?name=${encodeURIComponent(file.name)}`,
        {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'x-xuemint-studio': '1', 'content-type': 'application/octet-stream' },
          body: file,
        },
      );
      const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? t('text.fontError'));
      await store.getState().reload();
    } catch (error) {
      setFontError(error instanceof Error ? error.message : t('text.fontError'));
    } finally {
      setFontBusy(false);
    }
  }

  function removeFont(fontId: string): void {
    void store.getState().apply([{ op: 'font.remove', args: { fontId } }]);
  }

  function updateClip(patch: Record<string, unknown>): void {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...patch } }]);
  }

  function commit(patch: TextPatch): void {
    const current = draft.consume();
    void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value: current, ...patch } }]);
  }

  function commitPath(): void {
    const parsed = parseTextPathData(pathDraft);
    if (parsed === null) {
      setPathError(true);
      return;
    }
    setPathError(false);
    if (formatTextPathData(parsed) === formattedPath) return;
    commit({ path: parsed });
  }

  function resetStyle(): void {
    const current = draft.consume();
    void store.getState().apply([
      { op: 'clip.setText', args: { clipId: clip.id, value: current, resetStyle: true } },
      { op: 'clip.update', args: { clipId: clip.id, scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0 } },
    ]);
  }

  function updateAnimator(index: number, patch: Partial<TextAnimator>): void {
    const next = style.animators.map((animator, i) => {
      if (i !== index) return animator;
      const merged = { ...animator, ...patch };
      const range = TEXT_ANIMATOR_RANGES[merged.property];
      return {
        ...merged,
        from: Math.max(range.min, Math.min(range.max, merged.from)),
        to: Math.max(range.min, Math.min(range.max, merged.to)),
      };
    });
    commit({ animators: next });
  }

  function addAnimator(): void {
    if (style.animators.length >= TEXT_ANIMATORS_MAX) return;
    commit({
      animators: [
        ...style.animators,
        { property: 'opacity', from: 0, to: 1, selector: { type: 'range', start: 0, end: 100, offset: 0, advanced: false } },
      ],
    });
  }

  function removeAnimator(index: number): void {
    commit({ animators: style.animators.filter((_, i) => i !== index) });
  }

  const defaultY = style.position === 'top' ? 0.08 : style.position === 'center' ? 0.5 : 0.92;
  const current = style as unknown as Record<string, unknown>;
  const frameHeight = store.getState().project?.height ?? 1080;
  const sizeScale = Math.min(2, Math.max(0.5, frameHeight / 1080));
  const presetSize = (preset: Preset) => Math.round((preset.style.fontSize ?? 64) * sizeScale);

  function applyPreset(preset: Preset): void {
    commit({ ...preset.style, fontSize: presetSize(preset) });
  }

  return (
    <section className="text-panel" aria-label={t('text.sectionAria')}>
      <header className="text-panel__head">
        <div>
          <span className="text-panel__eyebrow">{t('text.layer')}</span>
          <h2 className="text-panel__title">{t('text.title')}</h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={t('text.closePanel')}
          onClick={() => {
            draft.flush();
            onDone();
          }}
        >
          <Icon name="close" />
        </button>
      </header>

      <div className="text-panel__textbox">
        <textarea
          ref={areaRef}
          className="text-panel__textarea"
          aria-label={t('text.contentAria')}
          value={draft.value}
          maxLength={TEXT_MAX}
          disabled={locked}
          placeholder={t('text.placeholder')}
          onChange={(event) => draft.edit(event.target.value)}
          onSelect={() => setRange(readSelection())}
          onKeyUp={() => setRange(readSelection())}
          onMouseUp={() => setRange(readSelection())}
          onBlur={draft.flush}
        />
        <span className="text-panel__count">
          {draft.value.length} / {TEXT_MAX}
        </span>
      </div>

      <div className="text-panel__runs" role="group" aria-label={t('text.runAria')}>
        <button
          type="button"
          className="text-panel__tool text-panel__tool--bold"
          aria-label={t('text.runBold')}
          aria-pressed={run?.bold === true}
          disabled={locked || range.end <= range.start}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => styleRun({ bold: run?.bold === true ? undefined : true })}
        >
          B
        </button>
        <button
          type="button"
          className="text-panel__tool text-panel__tool--italic"
          aria-label={t('text.runItalic')}
          aria-pressed={run?.italic === true}
          disabled={locked || range.end <= range.start}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => styleRun({ italic: run?.italic === true ? undefined : true })}
        >
          I
        </button>
        <button
          type="button"
          className="text-panel__tool text-panel__tool--underline"
          aria-label={t('text.runUnderline')}
          aria-pressed={run?.underline === true}
          disabled={locked || range.end <= range.start}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => styleRun({ underline: run?.underline === true ? undefined : true })}
        >
          U
        </button>
        <input
          type="color"
          className="text-panel__run-color"
          aria-label={t('text.runColor')}
          value={colorDraft}
          disabled={locked || range.end <= range.start}
          onMouseDown={(event) => event.preventDefault()}
          onChange={(event) => {
            const next = event.target.value.toUpperCase();
            setColorDraft(next);
            if (next === sentColor.current) return;
            sentColor.current = next;
            styleRun({ color: next });
          }}
        />
        <button
          type="button"
          className="button text-panel__run-clear"
          aria-label={t('text.runClear')}
          disabled={locked || range.end <= range.start}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() =>
            styleRun({ bold: undefined, italic: undefined, underline: undefined, color: undefined, fontFamily: undefined, fontSize: undefined })
          }
        >
          {t('text.runClear')}
        </button>
        <span className="text-panel__hint">{t('text.runHint')}</span>
      </div>

      {locked ? <p className="text-panel__locked">{t('text.locked')}</p> : null}

      <div className="text-panel__tabs" role="tablist" aria-label={t('text.settingsAria')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'basic'}
          className={`text-panel__tab${tab === 'basic' ? ' is-active' : ''}`}
          onClick={() => setTab('basic')}
        >
          {t('text.tabBasic')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'animation'}
          className={`text-panel__tab${tab === 'animation' ? ' is-active' : ''}`}
          onClick={() => setTab('animation')}
        >
          {t('text.tabAnimation')}
        </button>
      </div>

      <fieldset className="text-panel__controls" disabled={locked}>
        {tab === 'basic' ? (
          <div className="text-panel__stack">
            <div className="text-panel__meta">
              <label className="field text-panel__font">
                <span className="field__label">{t('text.font')}</span>
                <select
                  className="field__input"
                  aria-label={t('text.font')}
                  value={style.fontFamily}
                  onChange={(event) => commit({ fontFamily: event.target.value })}
                >
                  {!fontFamilies.includes(style.fontFamily) ? <option value={style.fontFamily}>{style.fontFamily}</option> : null}
                  {FONT_GROUPS.map((group) => (
                    <optgroup key={group.name} label={group.name}>
                      {group.fonts.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  {projectFonts.length > 0 ? (
                    <optgroup label={t('text.projectFonts')}>
                      {projectFonts.map((font) => (
                        <option key={font.id} value={font.family}>
                          {font.family}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
              </label>
              <Field
                label={t('text.size')}
                type="number"
                value={style.fontSize}
                min={8}
                max={400}
                step={1}
                onCommit={(value) => commit({ fontSize: Number(value) })}
              />
              <Field
                label={t('text.color')}
                type="color"
                value={style.color}
                onCommit={(value) => commit({ color: String(value) })}
              />
            </div>

            <div className="text-panel__fonts">
              <input
                ref={fontInput}
                type="file"
                accept=".ttf,.otf,font/ttf,font/otf"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file !== undefined) void addFont(file);
                }}
              />
              <button
                type="button"
                className="button text-panel__wide"
                disabled={locked || fontBusy || dir === ''}
                onClick={() => fontInput.current?.click()}
              >
                {t('text.addFont')}
              </button>
              {projectFonts.length > 0 ? (
                <ul className="text-panel__font-list" aria-label={t('text.projectFonts')}>
                  {projectFonts.map((font) => (
                    <li key={font.id} className="text-panel__font-item">
                      <span className="text-panel__font-name">{font.family}</span>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t('text.removeFont', { family: font.family })}
                        disabled={locked}
                        onClick={() => removeFont(font.id)}
                      >
                        <Icon name="close" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {fontError !== null ? (
                <p className="text-panel__error" role="alert">
                  {fontError}
                </p>
              ) : null}
            </div>

            {variableFont !== null ? (
              <div className="text-panel__axes" role="group" aria-label={t('text.variableAxes')}>
                <div className="text-panel__axes-head">
                  <span className="field__label">{t('text.variableAxes')}</span>
                  <button
                    type="button"
                    className="button text-panel__axes-reset"
                    disabled={locked || style.fontVariations.length === 0}
                    onClick={() => commit({ fontVariations: [] })}
                  >
                    {t('text.variableAxesReset')}
                  </button>
                </div>
                {variableFont.axes.map((axis) => {
                  const current = style.fontVariations.find((entry) => entry.axis.toLowerCase() === axis.tag.toLowerCase());
                  return (
                    <Field
                      key={axis.tag}
                      label={axis.name === undefined ? axis.tag : `${axis.name} (${axis.tag})`}
                      type="number"
                      value={current?.value ?? axis.default}
                      min={axis.min}
                      max={axis.max}
                      step={1}
                      onCommit={(next) => {
                        const value = Math.min(axis.max, Math.max(axis.min, Number(next)));
                        const rest = style.fontVariations.filter((entry) => entry.axis.toLowerCase() !== axis.tag.toLowerCase());
                        commit({ fontVariations: [...rest, { axis: axis.tag, value }] });
                      }}
                    />
                  );
                })}
              </div>
            ) : null}

            <div className="text-panel__tools">
              <div className="text-panel__segmented" role="group" aria-label={t('text.styleAria')}>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--bold"
                  aria-label={t('text.bold')}
                  aria-pressed={style.bold}
                  onClick={() => commit({ bold: !style.bold })}
                >
                  B
                </button>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--italic"
                  aria-label={t('text.italic')}
                  aria-pressed={style.italic}
                  onClick={() => commit({ italic: !style.italic })}
                >
                  I
                </button>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--underline"
                  aria-label={t('text.underline')}
                  aria-pressed={style.underline}
                  onClick={() => commit({ underline: !style.underline })}
                >
                  U
                </button>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--case"
                  aria-label={t('text.uppercase')}
                  aria-pressed={style.uppercase}
                  onClick={() => commit({ uppercase: !style.uppercase })}
                >
                  AA
                </button>
              </div>
              <div className="text-panel__segmented" role="group" aria-label={t('text.alignAria')}>
                {(['left', 'center', 'right'] as const).map((align) => (
                  <button
                    key={align}
                    type="button"
                    className="text-panel__tool"
                    aria-label={align === 'left' ? t('text.alignLeft') : align === 'center' ? t('text.alignCenter') : t('text.alignRight')}
                    aria-pressed={text.align === align}
                    onClick={() => commit({ align })}
                  >
                    <Icon name={align === 'left' ? 'alignLeft' : align === 'center' ? 'alignCenter' : 'alignRight'} />
                  </button>
                ))}
              </div>
            </div>

            <div className="text-panel__presets" role="group" aria-label={t('text.presetsAria')}>
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`text-preset${isPresetActive(preset, current, presetSize(preset)) ? ' is-active' : ''}`}
                  aria-label={t('text.presetAria', { name: preset.name })}
                  onClick={() => applyPreset(preset)}
                >
                  <span className="text-preset__a" style={presetSample(preset.style)}>
                    Aa
                  </span>
                  <span className="text-preset__name">{preset.name}</span>
                </button>
              ))}
            </div>

            <Disclosure title={t('text.transform')} defaultOpen>
              <div className="text-panel__grid">
                <Field
                  label={t('text.horizontal')}
                  type="number"
                  value={Math.round((style.x ?? 0.5) * 1000) / 10}
                  min={0}
                  max={100}
                  step={0.1}
                  onCommit={(value) => commit({ x: Number(value) / 100, y: style.y ?? defaultY })}
                />
                <Field
                  label={t('text.vertical')}
                  type="number"
                  value={Math.round((style.y ?? defaultY) * 1000) / 10}
                  min={0}
                  max={100}
                  step={0.1}
                  onCommit={(value) => commit({ x: style.x ?? 0.5, y: Number(value) / 100 })}
                />
              </div>
              <button type="button" className="button text-panel__wide" onClick={() => commit({ x: null, y: null })}>
                {t('text.centreOnFrame')}
              </button>
              <div className="text-panel__grid">
                <Field
                  label={t('text.scale')}
                  type="number"
                  value={clip.scale}
                  min={0.05}
                  max={10}
                  step={0.05}
                  onCommit={(value) => updateClip({ scale: Number(value) })}
                />
                <Field
                  label={t('text.rotation')}
                  type="number"
                  value={clip.rotation}
                  min={-360}
                  max={360}
                  step={1}
                  onCommit={(value) => updateClip({ rotation: Number(value) })}
                />
                <Field
                  label={t('text.opacity')}
                  type="number"
                  value={Math.round(clip.opacity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  onCommit={(value) => updateClip({ opacity: Number(value) / 100 })}
                />
              </div>
            </Disclosure>

            <Disclosure title={t('text.fillOutline')}>
              <div className="text-panel__segmented" role="group" aria-label={t('text.fillStyle')}>
                <button
                  type="button"
                  className={`text-panel__tool text-panel__tool--label${style.fill === 'solid' ? ' is-active' : ''}`}
                  aria-label={t('text.fillSolid')}
                  aria-pressed={style.fill === 'solid'}
                  onClick={() => commit({ fill: 'solid' })}
                >
                  {t('text.fillSolid')}
                </button>
                <button
                  type="button"
                  className={`text-panel__tool text-panel__tool--label${style.fill === 'gradient' ? ' is-active' : ''}`}
                  aria-label={t('text.fillGradient')}
                  aria-pressed={style.fill === 'gradient'}
                  onClick={() => commit({ fill: 'gradient' })}
                >
                  {t('text.fillGradient')}
                </button>
              </div>
              {style.fill === 'gradient' ? (
                <div className="text-panel__grid">
                  <Field
                    label={t('text.fillColor2')}
                    type="color"
                    value={style.fillColor2}
                    onCommit={(value) => commit({ fillColor2: String(value) })}
                  />
                  <Field
                    label={t('text.fillAngle')}
                    type="number"
                    value={style.fillAngle}
                    min={0}
                    max={360}
                    step={5}
                    onCommit={(value) => commit({ fillAngle: Number(value) })}
                  />
                </div>
              ) : null}
              <div className="text-panel__swatches" role="group" aria-label={t('text.fillColors')}>
                {SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`text-panel__swatch${style.color === hex ? ' is-active' : ''}`}
                    style={{ background: hex }}
                    aria-label={t('text.fillAria', { hex })}
                    aria-pressed={style.color === hex}
                    onClick={() => commit({ color: hex })}
                  />
                ))}
              </div>
              <div className="text-panel__grid">
                <Field
                  label={t('text.outlineWidth')}
                  type="number"
                  value={style.outlineWidth}
                  min={0}
                  max={20}
                  step={0.5}
                  onCommit={(value) => commit({ outlineWidth: Number(value) })}
                />
                <Field
                  label={t('text.outlineColor')}
                  type="color"
                  value={style.outlineColor}
                  onCommit={(value) => commit({ outlineColor: String(value) })}
                />
                <Field
                  label={t('text.letterSpacing')}
                  type="number"
                  value={style.letterSpacing}
                  min={-20}
                  max={100}
                  step={0.5}
                  onCommit={(value) => commit({ letterSpacing: Number(value) })}
                />
              </div>
            </Disclosure>

            <Disclosure title={t('text.shadow')}>
              <div className="text-panel__grid">
                <Field
                  label={t('text.shadow')}
                  type="number"
                  value={style.shadow}
                  min={0}
                  max={20}
                  step={0.5}
                  onCommit={(value) => commit({ shadow: Number(value) })}
                />
                <Field
                  label={t('text.shadowColor')}
                  type="color"
                  value={style.shadowColor}
                  onCommit={(value) => commit({ shadowColor: String(value) })}
                />
              </div>
            </Disclosure>

            <Disclosure title={t('text.background')}>
              <label className="check text-panel__check">
                <input type="checkbox" checked={style.box} onChange={(event) => commit({ box: event.target.checked })} />
                {t('text.backgroundBox')}
              </label>
              <div className="text-panel__grid">
                <Field
                  label={t('text.boxColor')}
                  type="color"
                  value={style.boxColor}
                  onCommit={(value) => commit({ boxColor: String(value) })}
                />
                <Field
                  label={t('text.boxOpacity')}
                  type="number"
                  value={Math.round(style.boxOpacity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  onCommit={(value) => commit({ boxOpacity: Number(value) / 100 })}
                />
                <Field
                  label={t('text.boxPadding')}
                  type="number"
                  value={style.boxPadding}
                  min={0}
                  max={100}
                  step={1}
                  onCommit={(value) => commit({ boxPadding: Number(value) })}
                />
              </div>
            </Disclosure>
          </div>
        ) : (
          <div className="text-panel__stack">
            <div className="text-panel__animations" role="group" aria-label={t('text.animationAria')}>
              {ANIMATIONS.map((animation) => (
                <button
                  key={animation.id}
                  type="button"
                  className={`text-animation${style.animation === animation.id ? ' is-active' : ''}`}
                  aria-pressed={style.animation === animation.id}
                  onClick={() => commit({ animation: animation.id })}
                >
                  <span className={`text-animation__glyph text-animation__glyph--${animation.id}`}>A</span>
                  <span>{t(animation.key as Parameters<typeof t>[0])}</span>
                </button>
              ))}
            </div>
            <div className="text-panel__grid">
              <Field
                label={t('text.fadeIn')}
                type="number"
                value={clip.fadeIn}
                min={0}
                max={600}
                step={0.05}
                onCommit={(value) => updateClip({ fadeIn: Number(value) })}
              />
              <Field
                label={t('text.fadeOut')}
                type="number"
                value={clip.fadeOut}
                min={0}
                max={600}
                step={0.05}
                onCommit={(value) => updateClip({ fadeOut: Number(value) })}
              />
            </div>
            <div className="text-panel__stack">
              <div className="text-panel__segmented" role="group" aria-label={t('text.reveal')}>
                {(['none', 'words', 'letters'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`text-panel__tool text-panel__tool--label${style.reveal === mode ? ' is-active' : ''}`}
                    aria-label={mode === 'none' ? t('text.revealNone') : mode === 'words' ? t('text.revealWords') : t('text.revealLetters')}
                    aria-pressed={style.reveal === mode}
                    onClick={() => commit({ reveal: mode })}
                  >
                    {mode === 'none' ? t('text.revealNone') : mode === 'words' ? t('text.revealWords') : t('text.revealLetters')}
                  </button>
                ))}
              </div>
              {style.reveal !== 'none' ? (
                <Field
                  label={t('text.revealInterval')}
                  type="number"
                  value={style.revealInterval}
                  min={0.02}
                  max={5}
                  step={0.02}
                  onCommit={(value) => commit({ revealInterval: Number(value) })}
                />
              ) : null}
            </div>
            <div className="text-panel__grid">
              <Field
                label={t('text.highlightColor')}
                type="color"
                value={style.highlightColor}
                onCommit={(value) => commit({ highlightColor: String(value) })}
              />
              <Field
                label={t('text.curve')}
                type="number"
                value={style.curve}
                min={-180}
                max={180}
                step={1}
                onCommit={(value) => commit({ curve: Number(value) })}
              />
            </div>
            <Disclosure title={t('text.animators')} defaultOpen>
              <div className="text-panel__stack" data-testid="text-animators">
                {style.animators.length === 0 ? <p className="text-panel__hint">{t('text.animatorsNone')}</p> : null}
                {style.animators.map((animator, index) => (
                  <div key={index} className="text-animator" data-testid={`text-animator-${index}`}>
                    <div className="text-panel__grid">
                      <label className="field">
                        <span className="field__label">{t('text.animatorProperty')}</span>
                        <select
                          className="field__input"
                          aria-label={`${t('text.animatorProperty')} ${index + 1}`}
                          value={animator.property}
                          onChange={(event) => updateAnimator(index, { property: event.target.value as TextAnimatorProperty })}
                        >
                          {TEXT_ANIMATOR_PROPERTIES.map((property) => (
                            <option key={property} value={property}>
                              {property}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Field
                        label={`${t('text.animatorFrom')} ${index + 1}`}
                        type="number"
                        value={animator.from}
                        step={0.01}
                        onCommit={(value) => updateAnimator(index, { from: Number(value) })}
                      />
                      <Field
                        label={`${t('text.animatorTo')} ${index + 1}`}
                        type="number"
                        value={animator.to}
                        step={0.01}
                        onCommit={(value) => updateAnimator(index, { to: Number(value) })}
                      />
                    </div>
                    <div className="text-panel__grid">
                      <label className="field">
                        <span className="field__label">{t('text.animatorSelector')}</span>
                        <select
                          className="field__input"
                          aria-label={`${t('text.animatorSelector')} ${index + 1}`}
                          value={animator.selector.type}
                          onChange={(event) =>
                            updateAnimator(index, { selector: { ...animator.selector, type: event.target.value as TextSelectorType } })
                          }
                        >
                          {TEXT_SELECTOR_TYPES.map((type) => (
                            <option key={type} value={type}>
                              {t(`text.animatorUnit.${type}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Field
                        label={`${t('text.animatorStart')} ${index + 1}`}
                        type="number"
                        value={animator.selector.start}
                        min={0}
                        max={100}
                        step={1}
                        onCommit={(value) => updateAnimator(index, { selector: { ...animator.selector, start: Number(value) } })}
                      />
                      <Field
                        label={`${t('text.animatorEnd')} ${index + 1}`}
                        type="number"
                        value={animator.selector.end}
                        min={0}
                        max={100}
                        step={1}
                        onCommit={(value) => updateAnimator(index, { selector: { ...animator.selector, end: Number(value) } })}
                      />
                      <Field
                        label={`${t('text.animatorOffset')} ${index + 1}`}
                        type="number"
                        value={animator.selector.offset}
                        min={-100}
                        max={100}
                        step={1}
                        onCommit={(value) => updateAnimator(index, { selector: { ...animator.selector, offset: Number(value) } })}
                      />
                    </div>
                    <div className="text-panel__grid">
                      <label className="field text-panel__check">
                        <input
                          type="checkbox"
                          aria-label={`${t('text.animatorAdvanced')} ${index + 1}`}
                          checked={animator.selector.advanced}
                          onChange={(event) =>
                            updateAnimator(index, { selector: { ...animator.selector, advanced: event.target.checked } })
                          }
                        />
                        <span>{t('text.animatorAdvanced')}</span>
                      </label>
                      <button
                        type="button"
                        className="text-panel__tool text-panel__tool--label"
                        aria-label={`${t('text.animatorRemove')} ${index + 1}`}
                        onClick={() => removeAnimator(index)}
                      >
                        {t('text.animatorRemove')}
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--label"
                  data-testid="text-animator-add"
                  disabled={style.animators.length >= TEXT_ANIMATORS_MAX}
                  onClick={addAnimator}
                >
                  {t('text.animatorAdd')}
                </button>
              </div>
            </Disclosure>
            <div className="text-panel__stack" role="group" aria-label={t('text.path')}>
              <div className="text-panel__grid">
                <button
                  type="button"
                  className={`text-panel__tool text-panel__tool--label${activePath !== null ? ' is-active' : ''}`}
                  aria-pressed={activePath !== null}
                  onClick={() => commit({ path: activePath !== null ? null : DEFAULT_TEXT_PATH })}
                >
                  {activePath !== null ? t('text.pathRemove') : t('text.pathAdd')}
                </button>
                {activePath !== null ? (
                  <button
                    type="button"
                    className="text-panel__tool text-panel__tool--label"
                    onClick={() => {
                      setPathDraft(formatTextPathData(DEFAULT_TEXT_PATH));
                      setPathError(false);
                      commit({ path: DEFAULT_TEXT_PATH });
                    }}
                  >
                    {t('text.pathReset')}
                  </button>
                ) : null}
              </div>
              <span className="field__label">{t('text.path')}</span>
              {activePath !== null ? (
                <textarea
                  className="field__input text-panel__path-input"
                  aria-label={t('text.pathData')}
                  rows={2}
                  value={pathDraft}
                  spellCheck={false}
                  onChange={(event) => {
                    setPathDraft(event.target.value);
                    setPathError(false);
                  }}
                  onBlur={commitPath}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      commitPath();
                    }
                  }}
                />
              ) : null}
              {pathError ? (
                <p className="text-panel__hint" role="alert">
                  {t('text.pathError')}
                </p>
              ) : null}
              <p className="text-panel__hint">{t('text.pathHint')}</p>
            </div>
            <p className="text-panel__hint">{t('text.timingHint')}</p>
            <Disclosure title={t('text.fxTitle')}>
              <div className="text-panel__grid">
                <Field
                  label={t('text.fxGlow')}
                  type="number"
                  value={style.glow}
                  min={0}
                  max={60}
                  step={1}
                  onCommit={(value) => commit({ glow: Number(value) })}
                />
                <Field
                  label={t('text.fxGlowColor')}
                  type="color"
                  value={style.glowColor}
                  onCommit={(value) => commit({ glowColor: String(value) })}
                />
                <Field
                  label={t('text.fxGlowStrength')}
                  type="number"
                  value={style.glowStrength}
                  min={0}
                  max={1}
                  step={0.05}
                  onCommit={(value) => commit({ glowStrength: Number(value) })}
                />
                <Field
                  label={t('text.fxOutline2')}
                  type="number"
                  value={style.outline2Width}
                  min={0}
                  max={30}
                  step={1}
                  onCommit={(value) => commit({ outline2Width: Number(value) })}
                />
                <Field
                  label={t('text.fxOutline2Color')}
                  type="color"
                  value={style.outline2Color}
                  onCommit={(value) => commit({ outline2Color: String(value) })}
                />
              </div>
              <label className="field">
                <span className="field__label">{t('text.fxFrame')}</span>
                <select
                  className="field__input"
                  aria-label={t('text.fxFrame')}
                  value={style.frame}
                  onChange={(event) => commit({ frame: event.target.value as typeof style.frame })}
                >
                  {FRAMES.map((id) => (
                    <option key={id} value={id}>
                      {t(FRAME_KEYS[id])}
                    </option>
                  ))}
                </select>
              </label>
              <div className="text-panel__grid">
                <Field
                  label={t('text.fxFrameColor')}
                  type="color"
                  value={style.frameColor}
                  onCommit={(value) => commit({ frameColor: String(value) })}
                />
                <Field
                  label={t('text.fxFrameWidth')}
                  type="number"
                  value={style.frameWidth}
                  min={1}
                  max={20}
                  step={1}
                  onCommit={(value) => commit({ frameWidth: Number(value) })}
                />
                <Field
                  label={t('text.fxFramePadding')}
                  type="number"
                  value={style.framePadding}
                  min={0}
                  max={60}
                  step={1}
                  onCommit={(value) => commit({ framePadding: Number(value) })}
                />
              </div>
              <div className="text-panel__grid">
                <Field
                  label={t('text.fxExtrude')}
                  type="number"
                  value={style.extrude}
                  min={0}
                  max={24}
                  step={1}
                  onCommit={(value) => commit({ extrude: Number(value) })}
                />
                <Field
                  label={t('text.fxExtrudeAngle')}
                  type="number"
                  value={style.extrudeAngle}
                  min={-180}
                  max={180}
                  step={5}
                  onCommit={(value) => commit({ extrudeAngle: Number(value) })}
                />
                <Field
                  label={t('text.fxExtrudeColor')}
                  type="color"
                  value={style.extrudeColor}
                  onCommit={(value) => commit({ extrudeColor: String(value) })}
                />
                <Field
                  label={t('text.fxRgbSplit')}
                  type="number"
                  value={style.rgbSplit}
                  min={0}
                  max={30}
                  step={1}
                  onCommit={(value) => commit({ rgbSplit: Number(value) })}
                />
                <Field
                  label={t('text.fxRgbAngle')}
                  type="number"
                  value={style.rgbAngle}
                  min={0}
                  max={360}
                  step={5}
                  onCommit={(value) => commit({ rgbAngle: Number(value) })}
                />
              </div>
              <label className="field">
                <span className="field__label">{t('text.fxTexture')}</span>
                <select
                  className="field__input"
                  aria-label={t('text.fxTexture')}
                  value={style.texture}
                  onChange={(event) => commit({ texture: event.target.value as typeof style.texture })}
                >
                  {TEXTURES.map((id) => (
                    <option key={id} value={id}>
                      {t(TEXTURE_KEYS[id])}
                    </option>
                  ))}
                </select>
              </label>
              <div className="text-panel__grid">
                <Field
                  label={t('text.fxTextureStrength')}
                  type="number"
                  value={style.textureStrength}
                  min={0}
                  max={1}
                  step={0.05}
                  onCommit={(value) => commit({ textureStrength: Number(value) })}
                />
                <Field
                  label={t('text.fxMotionBlur')}
                  type="number"
                  value={style.motionBlur}
                  min={0}
                  max={120}
                  step={2}
                  onCommit={(value) => commit({ motionBlur: Number(value) })}
                />
                <Field
                  label={t('text.fxMotionBlurAngle')}
                  type="number"
                  value={style.motionBlurAngle}
                  min={-180}
                  max={180}
                  step={5}
                  onCommit={(value) => commit({ motionBlurAngle: Number(value) })}
                />
                <Field
                  label={t('text.fxShadowLayers')}
                  type="number"
                  value={style.shadowLayers}
                  min={0}
                  max={8}
                  step={1}
                  onCommit={(value) => commit({ shadowLayers: Number(value) })}
                />
                <Field
                  label={t('text.fxShadowBlur')}
                  type="number"
                  value={style.shadowBlur}
                  min={0}
                  max={20}
                  step={0.5}
                  onCommit={(value) => commit({ shadowBlur: Number(value) })}
                />
              </div>
              <label className="field">
                <span className="field__label">{t('text.fxBlend')}</span>
                <select
                  className="field__input"
                  aria-label={t('text.fxBlend')}
                  value={style.textBlend}
                  onChange={(event) => commit({ textBlend: event.target.value as typeof style.textBlend })}
                >
                  {BLENDS.map((id) => (
                    <option key={id} value={id}>
                      {t(BLEND_KEYS[id])}
                    </option>
                  ))}
                </select>
              </label>
              <div className="text-panel__grid">
                <label className="field">
                  <span className="field__label">{t('text.fxEasing')}</span>
                  <select
                    className="field__input"
                    aria-label={t('text.fxEasing')}
                    value={style.easing}
                    onChange={(event) => commit({ easing: event.target.value as typeof style.easing })}
                  >
                    {EASINGS.map((id) => (
                      <option key={id} value={id}>
                        {t(EASING_KEYS[id])}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field__label">{t('text.fxExit')}</span>
                  <select
                    className="field__input"
                    aria-label={t('text.fxExit')}
                    value={style.exitAnimation}
                    onChange={(event) => commit({ exitAnimation: event.target.value as typeof style.exitAnimation })}
                  >
                    {EXITS.map((id) => (
                      <option key={id} value={id}>
                        {t(EXIT_KEYS[id])}
                      </option>
                    ))}
                  </select>
                </label>
                <Field
                  label={t('text.fxExitDuration')}
                  type="number"
                  value={style.exitDuration}
                  min={0}
                  max={5}
                  step={0.05}
                  onCommit={(value) => commit({ exitDuration: Number(value) })}
                />
              </div>
            </Disclosure>
          </div>
        )}
      </fieldset>

      <footer className="text-panel__footer">
        <button type="button" className="button" disabled={locked} onClick={resetStyle}>
          {t('text.resetStyle')}
        </button>
        <button
          type="button"
          className="button button--primary"
          onClick={() => {
            draft.flush();
            onDone();
          }}
        >
          {t('common.done')}
        </button>
      </footer>
    </section>
  );
}

function isPresetActive(preset: Preset, current: Record<string, unknown>, fontSize: number): boolean {
  return Object.entries(preset.style).every(([key, value]) =>
    key === 'fontSize' ? current[key] === fontSize : current[key] === value,
  );
}

function presetSample(style: TextPatch): CSSProperties {
  const stroke = style.outlineWidth ?? 0;
  return {
    fontFamily: style.fontFamily,
    fontSize: 19,
    fontWeight: style.bold ? 800 : 500,
    fontStyle: style.italic ? 'italic' : 'normal',
    textDecoration: style.underline ? 'underline' : 'none',
    textDecorationThickness: '0.06em',
    letterSpacing: Math.min(1.2, (style.letterSpacing ?? 0) * 0.35),
    lineHeight: 1.05,
    color: style.color,
    textTransform: style.uppercase ? 'uppercase' : 'none',
    background: style.box ? hexTint(style.boxColor ?? '#000000', style.boxOpacity ?? 1) : undefined,
    padding: style.box ? '2px 5px' : undefined,
    borderRadius: style.box ? 2 : undefined,
    textShadow: (style.shadow ?? 0) > 0 ? `0 1px 0 ${style.shadowColor ?? '#000000'}` : undefined,
    WebkitTextStroke:
      stroke > 0 ? `${Math.min(1.1, 0.35 + stroke * 0.08)}px ${style.outlineColor ?? '#000000'}` : undefined,
    paintOrder: 'stroke fill',
  };
}

function hexTint(hex: string, opacity: number): string {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

function Disclosure({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className="text-panel__section" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="text-panel__summary">
        <span>{title}</span>
        <Icon name="chevron" size={12} className="text-panel__chevron" />
      </summary>
      <div className="text-panel__section-body">{children}</div>
    </details>
  );
}
