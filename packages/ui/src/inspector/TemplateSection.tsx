import {
  templateClipValues,
  templateOfComp,
  templateTargetKind,
  templateTargetRange,
  type Clip,
  type Project,
  type TemplateValue,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

export function TemplateSection({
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
  if (clip.compId === null) return null;
  const template = templateOfComp(project, clip.compId);
  if (template === undefined) return null;
  const locked = track.locked;
  const values = templateClipValues(clip, template);
  const setValue = (id: string, value: TemplateValue): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, templateValues: { ...clip.templateValues, [id]: value } } }]);
  };
  const reset = (): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, templateValues: {} } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.template')} data-testid="inspector-template">
      <h3>{t('inspector.template')}</h3>
      <p className="inspector__meta">{t('inspector.templateHint', { name: template.name })}</p>
      {template.properties.map((prop) => {
        const kind = templateTargetKind(prop.target.property);
        const range = templateTargetRange(prop.target.property);
        const value = values[prop.id] ?? prop.default;
        return (
          <Field
            key={prop.id}
            label={prop.label}
            type={kind === 'text' ? 'text' : kind === 'color' ? 'color' : 'number'}
            value={typeof value === 'string' || typeof value === 'number' ? value : String(value)}
            min={prop.minimum ?? range?.min}
            max={prop.maximum ?? range?.max}
            step={prop.target.property === 'duration' ? 0.1 : undefined}
            disabled={locked}
            onCommit={(next) => setValue(prop.id, next)}
          />
        );
      })}
      <div className="field-row">
        <button type="button" className="button" disabled={locked} onClick={reset}>
          {t('inspector.templateReset')}
        </button>
      </div>
    </section>
  );
}
