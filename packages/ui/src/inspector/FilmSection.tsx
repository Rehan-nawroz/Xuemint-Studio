import type { Project } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

export function FilmSection({ project, store }: { project: Project; store: StoreApi<EditorState> }) {
  const t = useT();
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'project.update', args }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.film')}>
      <h3>{t('inspector.film')}</h3>
      <Field label={t('inspector.projectName')} value={project.name} onCommit={(name) => update({ name })} />
      <div className="field-row">
        <Field label={t('inspector.width')} type="number" min={16} step={1} value={project.width} onCommit={(width) => update({ width })} />
        <Field label={t('inspector.height')} type="number" min={16} step={1} value={project.height} onCommit={(height) => update({ height })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.fps')} type="number" min={1} max={240} step={0.001} value={project.fps} onCommit={(fps) => update({ fps })} />
        <Field label={t('inspector.background')} type="color" value={project.background} onCommit={(background) => update({ background })} />
      </div>
    </section>
  );
}
