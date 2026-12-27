import { LIGHTS_MAX, type Clip, type Project, type Track } from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

/** Per-clip 2.5D placement: depth toward the viewer and tilt around the layer's own axes. */
export function Scene3dSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const locked = track.locked;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.scene3d')}>
      <h3>{t('inspector.scene3d')}</h3>
      <p className="inspector__meta">{t('inspector.scene3dHint')}</p>
      <div className="field-row">
        <Field label={t('inspector.depth')} type="number" min={-4} max={0.9} step={0.01} value={clip.z} disabled={locked} onCommit={(z) => update({ z })} />
        <Field label={t('inspector.tiltX')} type="number" min={-180} max={180} step={1} value={clip.rotateX} disabled={locked} onCommit={(rotateX) => update({ rotateX })} />
        <Field label={t('inspector.tiltY')} type="number" min={-180} max={180} step={1} value={clip.rotateY} disabled={locked} onCommit={(rotateY) => update({ rotateY })} />
      </div>
    </section>
  );
}

/** Project-level virtual camera and point lights. */
export function CameraSection({ project, store }: { project: Project; store: StoreApi<EditorState> }) {
  const t = useT();
  const camera = project.camera;
  const setCamera = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'camera.set', args }]);
  };
  const addLight = (): void => {
    void store.getState().apply([{ op: 'light.add', args: { x: 0.5, y: 0.5, z: 1, color: '#FFFFFF', intensity: 1, radius: 2 } }]);
  };
  const updateLight = (lightId: string, args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'light.update', args: { lightId, ...args } }]);
  };
  const removeLight = (lightId: string): void => {
    void store.getState().apply([{ op: 'light.remove', args: { lightId } }]);
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.sceneCamera')}>
      <h3>{t('inspector.sceneCamera')}</h3>
      <p className="inspector__meta">{t('inspector.cameraHint')}</p>
      <label className="finishing__toggle">
        <input type="checkbox" checked={camera.enabled} onChange={(event) => setCamera({ enabled: event.target.checked })} />
        {t('inspector.cameraEnabled')}
      </label>
      <div className="field-row">
        <Field label={t('inspector.cameraX')} type="number" min={0} max={1} step={0.01} value={camera.x} onCommit={(x) => setCamera({ x })} />
        <Field label={t('inspector.cameraY')} type="number" min={0} max={1} step={0.01} value={camera.y} onCommit={(y) => setCamera({ y })} />
        <Field label={t('inspector.cameraZ')} type="number" min={0.2} max={4} step={0.01} value={camera.z} onCommit={(z) => setCamera({ z })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.cameraRotateX')} type="number" min={-90} max={90} step={1} value={camera.rotateX} onCommit={(rotateX) => setCamera({ rotateX })} />
        <Field label={t('inspector.cameraRotateY')} type="number" min={-90} max={90} step={1} value={camera.rotateY} onCommit={(rotateY) => setCamera({ rotateY })} />
        <Field label={t('inspector.cameraRotateZ')} type="number" min={-180} max={180} step={1} value={camera.rotateZ} onCommit={(rotateZ) => setCamera({ rotateZ })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.cameraFov')} type="number" min={10} max={120} step={0.1} value={Number(camera.fov.toFixed(2))} onCommit={(fov) => setCamera({ fov })} />
        <Field label={t('inspector.cameraFocus')} type="number" min={0.1} max={8} step={0.01} value={camera.focus} onCommit={(focus) => setCamera({ focus })} />
        <Field label={t('inspector.cameraAperture')} type="number" min={0} max={1} step={0.01} value={camera.aperture} onCommit={(aperture) => setCamera({ aperture })} />
      </div>
      <div className="finishing__head">
        <h4>{t('inspector.lights')}</h4>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          disabled={project.lights.length >= LIGHTS_MAX}
          onClick={addLight}
        >
          {t('inspector.lightAdd')}
        </button>
      </div>
      {project.lights.length === 0 ? <p className="inspector__meta">{t('inspector.lightsEmpty')}</p> : null}
      {project.lights.map((light, index) => (
        <div className="keyframes__prop" key={light.id} data-light-id={light.id}>
          <div className="keyframes__prop-head">
            <h4>{t('inspector.lightName', { n: index + 1 })}</h4>
            <button
              type="button"
              className="button button--ghost finishing__reset"
              aria-label={`${t('inspector.lightRemove')}: ${index + 1}`}
              onClick={() => removeLight(light.id)}
            >
              {t('inspector.lightRemove')}
            </button>
          </div>
          <div className="field-row">
            <Field label={t('inspector.lightX')} type="number" min={0} max={1} step={0.01} value={light.x} onCommit={(x) => updateLight(light.id, { x })} />
            <Field label={t('inspector.lightY')} type="number" min={0} max={1} step={0.01} value={light.y} onCommit={(y) => updateLight(light.id, { y })} />
            <Field label={t('inspector.lightZ')} type="number" min={-4} max={4} step={0.01} value={light.z} onCommit={(z) => updateLight(light.id, { z })} />
          </div>
          <div className="field-row">
            <Field label={t('inspector.lightColor')} type="color" value={light.color} onCommit={(color) => updateLight(light.id, { color })} />
            <Field label={t('inspector.lightIntensity')} type="number" min={0} max={2} step={0.01} value={light.intensity} onCommit={(intensity) => updateLight(light.id, { intensity })} />
            <Field label={t('inspector.lightRadius')} type="number" min={0.1} max={8} step={0.01} value={light.radius} onCommit={(radius) => updateLight(light.id, { radius })} />
          </div>
        </div>
      ))}
    </section>
  );
}
