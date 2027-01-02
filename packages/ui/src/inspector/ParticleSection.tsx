import {
  PARTICLE_BLENDS,
  PARTICLE_FADES,
  PARTICLE_PRESETS,
  PARTICLE_SHAPES,
  PARTICLE_COUNT_MAX,
  resolveParticleLayer,
  type Clip,
  type ParticleLayer,
  type Track,
} from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { useT } from '../i18n/index.js';
import { Field } from './Field.js';

/**
 * Particle layer editor (A35): preset, count, seed, emitter, direction, spread, speed, gravity,
 * wind, turbulence, lifetime, size, colours, shape, blend, fade, trail and loop. Fields show the
 * preset-resolved value; editing one stores it as an override. Every change is one
 * `clip.setParticles` batch, so undo/redo and collaboration see it as a single edit.
 */
export function ParticleSection({ clip, track, store }: { clip: Clip; track: Track; store: StoreApi<EditorState> }) {
  const t = useT();
  const project = useStore(store, (state) => state.project);
  const layer = clip.particles;
  if (layer === null) return null;
  const locked = track.locked;
  const resolved = resolveParticleLayer(layer);
  const spriteAssets = (project?.assets ?? []).filter((asset) => asset.kind === 'image');
  const apply = (next: ParticleLayer): void => {
    void store.getState().apply([{ op: 'clip.setParticles', args: { clipId: clip.id, particles: next } }]);
  };
  const update = (patch: Partial<ParticleLayer>): void => {
    apply({ ...layer, ...patch });
  };
  const setEmitter = (patch: Partial<typeof resolved.emitter>): void => {
    update({ emitter: { ...resolved.emitter, ...patch } });
  };
  return (
    <section className="inspector__section" aria-label={t('inspector.particles')}>
      <h3>{t('inspector.particles')}</h3>
      <p className="inspector__meta">{t('inspector.particlesHint')}</p>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.particlesPreset')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.particlesPreset')}
            value={layer.preset}
            disabled={locked}
            onChange={(event) => apply({ preset: event.target.value as ParticleLayer['preset'], seed: layer.seed })}
          >
            {PARTICLE_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(`inspector.particlesPreset_${preset}`)}
              </option>
            ))}
          </select>
        </label>
        <Field label={t('inspector.particlesCount')} type="number" min={1} max={PARTICLE_COUNT_MAX} step={1} value={resolved.count} disabled={locked} onCommit={(count) => update({ count: Math.round(Number(count)) })} />
        <Field label={t('inspector.particlesSeed')} type="number" min={0} max={999999} step={1} value={resolved.seed} disabled={locked} onCommit={(seed) => update({ seed: Math.round(Number(seed)) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesEmitterX')} type="number" min={0} max={1} step={0.01} value={resolved.emitter.x} disabled={locked} onCommit={(x) => setEmitter({ x: Number(x) })} />
        <Field label={t('inspector.particlesEmitterY')} type="number" min={0} max={1} step={0.01} value={resolved.emitter.y} disabled={locked} onCommit={(y) => setEmitter({ y: Number(y) })} />
        <Field label={t('inspector.particlesEmitterW')} type="number" min={0} max={1} step={0.01} value={resolved.emitter.width} disabled={locked} onCommit={(width) => setEmitter({ width: Number(width) })} />
        <Field label={t('inspector.particlesEmitterH')} type="number" min={0} max={1} step={0.01} value={resolved.emitter.height} disabled={locked} onCommit={(height) => setEmitter({ height: Number(height) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesDirection')} type="number" min={-180} max={180} step={1} value={resolved.direction} disabled={locked} onCommit={(direction) => update({ direction: Number(direction) })} />
        <Field label={t('inspector.particlesSpread')} type="number" min={0} max={360} step={1} value={resolved.spread} disabled={locked} onCommit={(spread) => update({ spread: Number(spread) })} />
        <Field label={t('inspector.particlesSpeed')} type="number" min={0} max={4} step={0.01} value={resolved.speed} disabled={locked} onCommit={(speed) => update({ speed: Number(speed) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesGravity')} type="number" min={-4} max={4} step={0.01} value={resolved.gravity} disabled={locked} onCommit={(gravity) => update({ gravity: Number(gravity) })} />
        <Field label={t('inspector.particlesWind')} type="number" min={-4} max={4} step={0.01} value={resolved.wind} disabled={locked} onCommit={(wind) => update({ wind: Number(wind) })} />
        <Field label={t('inspector.particlesTurbulence')} type="number" min={0} max={2} step={0.01} value={resolved.turbulence} disabled={locked} onCommit={(turbulence) => update({ turbulence: Number(turbulence) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesLifetime')} type="number" min={0.1} max={30} step={0.1} value={resolved.lifetime} disabled={locked} onCommit={(lifetime) => update({ lifetime: Number(lifetime) })} />
        <Field label={t('inspector.particlesSize')} type="number" min={0.001} max={0.3} step={0.001} value={resolved.size} disabled={locked} onCommit={(size) => update({ size: Number(size) })} />
        <Field label={t('inspector.particlesSizeVariance')} type="number" min={0} max={1} step={0.01} value={resolved.sizeVariance} disabled={locked} onCommit={(sizeVariance) => update({ sizeVariance: Number(sizeVariance) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesOpacity')} type="number" min={0} max={1} step={0.01} value={resolved.opacity} disabled={locked} onCommit={(opacity) => update({ opacity: Number(opacity) })} />
        <Field label={t('inspector.particlesTrail')} type="number" min={0} max={1} step={0.01} value={resolved.trail} disabled={locked} onCommit={(trail) => update({ trail: Number(trail) })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.particlesColor')} type="color" value={resolved.color} disabled={locked} onCommit={(color) => update({ color: String(color) })} />
        <Field label={t('inspector.particlesColor2')} type="color" value={resolved.color2} disabled={locked} onCommit={(color2) => update({ color2: String(color2) })} />
      </div>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.particlesSprite')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.particlesSprite')}
            value={layer.sprite ?? ''}
            disabled={locked}
            onChange={(event) => update({ sprite: event.target.value === '' ? null : event.target.value })}
          >
            <option value="">{t('inspector.particlesSpriteNone')}</option>
            {spriteAssets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.path.split(/[\\/]/).pop() ?? asset.id}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.particlesShape')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.particlesShape')}
            value={resolved.shape}
            disabled={locked}
            onChange={(event) => update({ shape: event.target.value as ParticleLayer['shape'] })}
          >
            {PARTICLE_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {t(`inspector.particlesShape_${shape}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('inspector.particlesBlend')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.particlesBlend')}
            value={resolved.blend}
            disabled={locked}
            onChange={(event) => update({ blend: event.target.value as ParticleLayer['blend'] })}
          >
            {PARTICLE_BLENDS.map((blend) => (
              <option key={blend} value={blend}>
                {t(`inspector.particlesBlend_${blend}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">{t('inspector.particlesFade')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.particlesFade')}
            value={resolved.fade}
            disabled={locked}
            onChange={(event) => update({ fade: event.target.value as ParticleLayer['fade'] })}
          >
            {PARTICLE_FADES.map((fade) => (
              <option key={fade} value={fade}>
                {t(`inspector.particlesFade_${fade}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="finishing__toggle">
        <input type="checkbox" checked={resolved.loop} disabled={locked} onChange={(event) => update({ loop: event.target.checked })} />
        {t('inspector.particlesLoop')}
      </label>
    </section>
  );
}
