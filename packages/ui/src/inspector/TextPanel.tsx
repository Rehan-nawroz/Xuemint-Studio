import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TEXT_MAX, resolveTextStyle, type Clip, type ClipText, type TextAnimation, type Track } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import { Icon } from '../components/Icon.js';
import type { EditorState } from '../store/editor.js'
import { Field } from './Field.js';

const FONTS = [
  'Arial',
  'Arial Black',
  'Georgia',
  'Trebuchet MS',
  'Verdana',
  'Times New Roman',
  'Courier New',
  'Segoe Script',
  'Impact',
  'Comic Sans MS',
];

type TextPatch = Partial<Omit<ClipText, 'value' | 'align' | 'x' | 'y'>> & {
  align?: ClipText['align'];
  x?: number | null;
  y?: number | null;
};

type Preset = { id: string; name: string; style: TextPatch };

const PRESETS: Preset[] = [
  {
    id: 'minimal',
    name: 'Minimal',
    style: {
      fontFamily: 'Arial',
      fontSize: 52,
      color: '#FFFFFF',
      bold: false,
      italic: false,
      underline: false,
      letterSpacing: 0,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 0,
      box: false,
      animation: 'none',
    },
  },
  {
    id: 'bold',
    name: 'Bold',
    style: {
      fontFamily: 'Arial',
      fontSize: 58,
      color: '#FFFFFF',
      bold: true,
      italic: false,
      underline: false,
      letterSpacing: 0,
      outlineColor: '#000000',
      outlineWidth: 4,
      shadow: 0,
      box: false,
      animation: 'fade',
    },
  },
  {
    id: 'editorial',
    name: 'Editorial',
    style: {
      fontFamily: 'Georgia',
      fontSize: 52,
      color: '#F5EFE4',
      bold: false,
      italic: true,
      underline: false,
      letterSpacing: 0.5,
      outlineColor: '#1B1712',
      outlineWidth: 1,
      shadow: 2,
      shadowColor: '#1B1712',
      box: false,
      animation: 'fade',
    },
  },
  {
    id: 'script',
    name: 'Script',
    style: {
      fontFamily: 'Segoe Script',
      fontSize: 54,
      color: '#FFF4D6',
      bold: false,
      italic: false,
      underline: false,
      letterSpacing: 0,
      outlineColor: '#3B2416',
      outlineWidth: 2,
      shadow: 3,
      shadowColor: '#3B2416',
      box: false,
      animation: 'fade',
    },
  },
  {
    id: 'cinema',
    name: 'Cinema',
    style: {
      fontFamily: 'Arial Black',
      fontSize: 62,
      color: '#FFFFFF',
      bold: true,
      italic: false,
      underline: false,
      letterSpacing: 1.5,
      outlineColor: '#000000',
      outlineWidth: 6,
      shadow: 4,
      shadowColor: '#000000',
      box: false,
      animation: 'rise',
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    style: {
      fontFamily: 'Trebuchet MS',
      fontSize: 54,
      color: '#7CF7D4',
      bold: true,
      italic: false,
      underline: false,
      letterSpacing: 1,
      outlineColor: '#0B3A34',
      outlineWidth: 4,
      shadow: 7,
      shadowColor: '#2EE6C5',
      box: false,
      animation: 'pop',
    },
  },
  {
    id: 'boxed',
    name: 'Boxed',
    style: {
      fontFamily: 'Arial',
      fontSize: 46,
      color: '#FFFFFF',
      bold: false,
      italic: false,
      underline: false,
      letterSpacing: 0,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: 0,
      box: true,
      boxColor: '#111111',
      boxOpacity: 0.72,
      animation: 'fade',
    },
  },
  {
    id: 'pop',
    name: 'Pop',
    style: {
      fontFamily: 'Arial Black',
      fontSize: 58,
      color: '#FFE066',
      bold: true,
      italic: false,
      underline: false,
      letterSpacing: 0.5,
      outlineColor: '#3B2A00',
      outlineWidth: 5,
      shadow: 3,
      shadowColor: '#3B2A00',
      box: false,
      animation: 'pop',
    },
  },
];

const ANIMATIONS: { id: TextAnimation; name: string }[] = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade' },
  { id: 'rise', name: 'Rise' },
  { id: 'pop', name: 'Pop' },
];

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

export function TextPanel({
  store,
  track,
  clip,
  onDone,
}: {
  store: StoreApi<EditorState>;
  track: Track;
  clip: Clip;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<'basic' | 'animation'>('basic');
  const draft = useTextDraft(store, clip.id, clip.text?.value ?? '');
  const text = clip.text;
  if (text === null) return null;
  const style = resolveTextStyle(track, clip);
  const locked = track.locked;

  function updateClip(patch: Record<string, unknown>): void {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...patch } }]);
  }

  function commit(patch: TextPatch): void {
    const current = draft.consume();
    void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value: current, ...patch } }]);
  }

  function resetStyle(): void {
    const current = draft.consume();
    void store.getState().apply([
      { op: 'clip.setText', args: { clipId: clip.id, value: current, resetStyle: true } },
      { op: 'clip.update', args: { clipId: clip.id, scale: 1, rotation: 0, opacity: 1, fadeIn: 0, fadeOut: 0 } },
    ]);
  }

  const defaultY = style.position === 'top' ? 0.08 : style.position === 'center' ? 0.5 : 0.92;
  const current = style as unknown as Record<string, unknown>;

  return (
    <section className="text-panel" aria-label="Text">
      <header className="text-panel__head">
        <div>
          <span className="text-panel__eyebrow">Text layer</span>
          <h2 className="text-panel__title">Text</h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close text panel"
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
          className="text-panel__textarea"
          aria-label="Text content"
          value={draft.value}
          maxLength={TEXT_MAX}
          disabled={locked}
          placeholder="Type your words"
          onChange={(event) => draft.edit(event.target.value)}
          onBlur={draft.flush}
        />
        <span className="text-panel__count">
          {draft.value.length} / {TEXT_MAX}
        </span>
      </div>

      {locked ? <p className="text-panel__locked">This track is locked. Unlock it to edit the text.</p> : null}

      <div className="text-panel__tabs" role="tablist" aria-label="Text settings">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'basic'}
          className={`text-panel__tab${tab === 'basic' ? ' is-active' : ''}`}
          onClick={() => setTab('basic')}
        >
          Basic
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'animation'}
          className={`text-panel__tab${tab === 'animation' ? ' is-active' : ''}`}
          onClick={() => setTab('animation')}
        >
          Animation
        </button>
      </div>

      <fieldset className="text-panel__controls" disabled={locked}>
        {tab === 'basic' ? (
          <div className="text-panel__stack">
            <div className="text-panel__meta">
              <label className="field text-panel__font">
                <span className="field__label">Font</span>
                <select
                  className="field__input"
                  aria-label="Font"
                  value={style.fontFamily}
                  onChange={(event) => commit({ fontFamily: event.target.value })}
                >
                  {[...new Set([...FONTS, style.fontFamily])].map((font) => (
                    <option key={font} value={font}>
                      {font}
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label="Size"
                type="number"
                value={style.fontSize}
                min={8}
                max={400}
                step={1}
                onCommit={(value) => commit({ fontSize: Number(value) })}
              />
              <Field
                label="Color"
                type="color"
                value={style.color}
                onCommit={(value) => commit({ color: String(value) })}
              />
            </div>

            <div className="text-panel__tools">
              <div className="text-panel__segmented" role="group" aria-label="Text style">
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--bold"
                  aria-label="Bold"
                  aria-pressed={style.bold}
                  onClick={() => commit({ bold: !style.bold })}
                >
                  B
                </button>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--italic"
                  aria-label="Italic"
                  aria-pressed={style.italic}
                  onClick={() => commit({ italic: !style.italic })}
                >
                  I
                </button>
                <button
                  type="button"
                  className="text-panel__tool text-panel__tool--underline"
                  aria-label="Underline"
                  aria-pressed={style.underline}
                  onClick={() => commit({ underline: !style.underline })}
                >
                  U
                </button>
              </div>
              <div className="text-panel__segmented" role="group" aria-label="Text alignment">
                {(['left', 'center', 'right'] as const).map((align) => (
                  <button
                    key={align}
                    type="button"
                    className="text-panel__tool"
                    aria-label={`Align ${align}`}
                    aria-pressed={text.align === align}
                    onClick={() => commit({ align })}
                  >
                    <Icon name={align === 'left' ? 'alignLeft' : align === 'center' ? 'alignCenter' : 'alignRight'} />
                  </button>
                ))}
              </div>
            </div>

            <div className="text-panel__presets" role="group" aria-label="Text presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`text-preset${isPresetActive(preset, current) ? ' is-active' : ''}`}
                  aria-label={`${preset.name} preset`}
                  onClick={() => commit({ ...preset.style })}
                >
                  <span
                    className="text-preset__a"
                    style={{
                      fontFamily: preset.style.fontFamily,
                      fontWeight: preset.style.bold ? 700 : 400,
                      fontStyle: preset.style.italic ? 'italic' : 'normal',
                      textDecoration: preset.style.underline ? 'underline' : 'none',
                      color: preset.style.color,
                      WebkitTextStroke:
                        preset.style.outlineWidth && preset.style.outlineWidth > 0
                          ? `1px ${preset.style.outlineColor}`
                          : undefined,
                    }}
                  >
                    A
                  </span>
                  <span className="text-preset__name">{preset.name}</span>
                </button>
              ))}
            </div>

            <Disclosure title="Transform" defaultOpen>
              <div className="text-panel__grid">
                <Field
                  label="Horizontal"
                  type="number"
                  value={Math.round((style.x ?? 0.5) * 1000) / 10}
                  min={0}
                  max={100}
                  step={0.1}
                  onCommit={(value) => commit({ x: Number(value) / 100, y: style.y ?? defaultY })}
                />
                <Field
                  label="Vertical"
                  type="number"
                  value={Math.round((style.y ?? defaultY) * 1000) / 10}
                  min={0}
                  max={100}
                  step={0.1}
                  onCommit={(value) => commit({ x: style.x ?? 0.5, y: Number(value) / 100 })}
                />
              </div>
              <button type="button" className="button text-panel__wide" onClick={() => commit({ x: null, y: null })}>
                Centre on frame
              </button>
              <div className="text-panel__grid">
                <Field
                  label="Scale"
                  type="number"
                  value={clip.scale}
                  min={0.05}
                  max={10}
                  step={0.05}
                  onCommit={(value) => updateClip({ scale: Number(value) })}
                />
                <Field
                  label="Rotation"
                  type="number"
                  value={clip.rotation}
                  min={-360}
                  max={360}
                  step={1}
                  onCommit={(value) => updateClip({ rotation: Number(value) })}
                />
                <Field
                  label="Opacity"
                  type="number"
                  value={Math.round(clip.opacity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  onCommit={(value) => updateClip({ opacity: Number(value) / 100 })}
                />
              </div>
            </Disclosure>

            <Disclosure title="Fill & outline">
              <div className="text-panel__grid">
                <Field
                  label="Outline width"
                  type="number"
                  value={style.outlineWidth}
                  min={0}
                  max={20}
                  step={0.5}
                  onCommit={(value) => commit({ outlineWidth: Number(value) })}
                />
                <Field
                  label="Outline color"
                  type="color"
                  value={style.outlineColor}
                  onCommit={(value) => commit({ outlineColor: String(value) })}
                />
                <Field
                  label="Letter spacing"
                  type="number"
                  value={style.letterSpacing}
                  min={-20}
                  max={100}
                  step={0.5}
                  onCommit={(value) => commit({ letterSpacing: Number(value) })}
                />
              </div>
            </Disclosure>

            <Disclosure title="Shadow">
              <div className="text-panel__grid">
                <Field
                  label="Shadow"
                  type="number"
                  value={style.shadow}
                  min={0}
                  max={20}
                  step={0.5}
                  onCommit={(value) => commit({ shadow: Number(value) })}
                />
                <Field
                  label="Shadow color"
                  type="color"
                  value={style.shadowColor}
                  onCommit={(value) => commit({ shadowColor: String(value) })}
                />
              </div>
            </Disclosure>

            <Disclosure title="Background">
              <label className="check text-panel__check">
                <input type="checkbox" checked={style.box} onChange={(event) => commit({ box: event.target.checked })} />
                Background box
              </label>
              <div className="text-panel__grid">
                <Field
                  label="Box color"
                  type="color"
                  value={style.boxColor}
                  onCommit={(value) => commit({ boxColor: String(value) })}
                />
                <Field
                  label="Box opacity"
                  type="number"
                  value={Math.round(style.boxOpacity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  onCommit={(value) => commit({ boxOpacity: Number(value) / 100 })}
                />
              </div>
            </Disclosure>
          </div>
        ) : (
          <div className="text-panel__stack">
            <div className="text-panel__animations" role="group" aria-label="Animation">
              {ANIMATIONS.map((animation) => (
                <button
                  key={animation.id}
                  type="button"
                  className={`text-animation${style.animation === animation.id ? ' is-active' : ''}`}
                  aria-pressed={style.animation === animation.id}
                  onClick={() => commit({ animation: animation.id })}
                >
                  <span className={`text-animation__glyph text-animation__glyph--${animation.id}`}>A</span>
                  <span>{animation.name}</span>
                </button>
              ))}
            </div>
            <div className="text-panel__grid">
              <Field
                label="Fade in"
                type="number"
                value={clip.fadeIn}
                min={0}
                max={600}
                step={0.05}
                onCommit={(value) => updateClip({ fadeIn: Number(value) })}
              />
              <Field
                label="Fade out"
                type="number"
                value={clip.fadeOut}
                min={0}
                max={600}
                step={0.05}
                onCommit={(value) => updateClip({ fadeOut: Number(value) })}
              />
            </div>
            <p className="text-panel__hint">Entrance timing uses fade in; exit timing uses fade out. The preview and the final film share it.</p>
          </div>
        )}
      </fieldset>

      <footer className="text-panel__footer">
        <button type="button" className="button" disabled={locked} onClick={resetStyle}>
          Reset style
        </button>
        <button
          type="button"
          className="button button--primary"
          onClick={() => {
            draft.flush();
            onDone();
          }}
        >
          Done
        </button>
      </footer>
    </section>
  );
}

function isPresetActive(preset: Preset, current: Record<string, unknown>): boolean {
  return Object.entries(preset.style).every(([key, value]) => current[key] === value);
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
