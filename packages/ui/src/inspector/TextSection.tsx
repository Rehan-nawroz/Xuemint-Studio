import type { Clip } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import { useT } from '../i18n/index.js';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

export function TextSection({ clip, store }: { clip: Clip; store: StoreApi<EditorState> }) {
  const t = useT();
  const text = clip.text;
  if (text === null) return null;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.setText', args: { clipId: clip.id, value: text.value, ...args } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('text.sectionAria')}>
      <h3>{t('text.title')}</h3>
      <Field label={t('text.title')} value={text.value} onCommit={(value) => update({ value })} />
      <div className="field-row">
        <Field label={t('text.size')} type="number" min={1} max={400} step={1} value={text.fontSize} onCommit={(fontSize) => update({ fontSize })} />
        <Field label={t('text.color')} type="color" value={text.color} onCommit={(color) => update({ color })} />
      </div>
      <label className="field">
        <span className="field__label">{t('text.align')}</span>
        <select
          className="field__input"
          aria-label={t('text.align')}
          value={text.align}
          onChange={(event) => update({ align: event.target.value })}
        >
          <option value="left">{t('text.left')}</option>
          <option value="center">{t('text.center')}</option>
          <option value="right">{t('text.right')}</option>
        </select>
      </label>
    </section>
  );
}
