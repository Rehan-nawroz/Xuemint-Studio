import type { Project } from '@mintdit/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { Field } from './Field.js';

export function FilmSection({ project, store }: { project: Project; store: StoreApi<EditorState> }) {
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'project.update', args }]);
  };
  return (
    <section className="inspector__section" aria-label="Film">
      <h3>Film</h3>
      <Field label="Project name" value={project.name} onCommit={(name) => update({ name })} />
      <div className="field-row">
        <Field label="Width" type="number" min={16} step={1} value={project.width} onCommit={(width) => update({ width })} />
        <Field label="Height" type="number" min={16} step={1} value={project.height} onCommit={(height) => update({ height })} />
      </div>
      <div className="field-row">
        <Field label="FPS" type="number" min={1} max={240} step={0.001} value={project.fps} onCommit={(fps) => update({ fps })} />
        <Field label="Background" type="color" value={project.background} onCommit={(background) => update({ background })} />
      </div>
    </section>
  );
}
