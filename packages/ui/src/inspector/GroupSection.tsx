import {
  canJoinGroup,
  compOfTrack,
  findComp,
  groupMembers,
  groupSpan,
  newId,
  type Clip,
  type LayerGroup,
  type Project,
  type Track,
} from '@xuemint/schema';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { usePlural, useT } from '../i18n/index.js';
import { Field } from './Field.js';
import { LOOK_KEYS, MOTION_KEYS } from './FinishingSection.js';
import { LOOK_IDS, MOTIONS } from '@xuemint/schema';

function memberLabel(project: Project, clip: Clip): string {
  if (clip.nullObject) return clip.id;
  if (clip.compId != null) return findComp(project, clip.compId)?.name ?? clip.compId;
  const asset = project.assets.find((candidate) => candidate.id === clip.assetId);
  return asset === undefined ? clip.id : (asset.path.split('/').pop() ?? asset.path);
}

/**
 * The layer-group editor: a group's name, collapse state, shared transform (position, scale,
 * rotation, opacity, motion), group-level look and colour sliders, its members and span, and
 * the ungroup action. Group keyframes, advanced grade, VFX and selective key are available
 * through the MCP/CLI/agent tools.
 */
export function GroupSection({
  group,
  project,
  store,
}: {
  group: LayerGroup;
  project: Project;
  store: StoreApi<EditorState>;
}) {
  const t = useT();
  const plural = usePlural();
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'group.update', args: { groupId: group.id, ...args } }]);
  };
  const members = groupMembers(project.tracks, group.id);
  const span = groupSpan(project.tracks, group.id);
  const names = members.map((member) => memberLabel(project, member)).join(', ');
  return (
    <section className="inspector__section" aria-label={t('inspector.group')} data-testid="inspector-group">
      <div className="finishing__head">
        <h3>{t('inspector.group')}</h3>
        <button
          type="button"
          className="button button--ghost finishing__reset"
          data-testid="group-close"
          onClick={() => store.getState().selectGroup(null)}
        >
          {t('inspector.groupClose')}
        </button>
      </div>
      <Field label={t('inspector.groupName')} value={group.name} onCommit={(name) => update({ name: String(name) })} />
      <label className="finishing__toggle">
        <input
          type="checkbox"
          checked={group.collapsed}
          onChange={(event) => update({ collapsed: event.target.checked })}
        />
        {t('inspector.groupCollapsed')}
      </label>
      <div className="field-row">
        <Field label={t('inspector.x')} type="number" min={0} max={1} step={0.01} value={group.x} onCommit={(x) => update({ x })} />
        <Field label={t('inspector.y')} type="number" min={0} max={1} step={0.01} value={group.y} onCommit={(y) => update({ y })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.scale')} type="number" min={0.05} max={10} step={0.01} value={group.scale} onCommit={(scale) => update({ scale })} />
        <Field label={t('inspector.rotation')} type="number" min={-360} max={360} step={0.1} value={group.rotation} onCommit={(rotation) => update({ rotation })} />
      </div>
      <Field label={t('inspector.opacity')} type="number" min={0} max={1} step={0.01} value={group.opacity} onCommit={(opacity) => update({ opacity })} />
      <label className="field">
        <span className="field__label">{t('inspector.groupMotion')}</span>
        <select
          className="field__input"
          aria-label={t('inspector.groupMotion')}
          value={group.motion}
          onChange={(event) => update({ motion: event.target.value })}
        >
          {MOTIONS.map((motion) => (
            <option key={motion} value={motion}>
              {t(MOTION_KEYS[motion])}
            </option>
          ))}
        </select>
      </label>
      <Field
        label={t('inspector.motionStrength')}
        type="number"
        min={0}
        max={2}
        step={0.1}
        value={group.motionStrength}
        disabled={group.motion === 'none'}
        onCommit={(motionStrength) => update({ motionStrength })}
      />
      <label className="field">
        <span className="field__label">{t('inspector.groupLook')}</span>
        <select
          className="field__input"
          aria-label={t('inspector.groupLook')}
          value={group.look}
          onChange={(event) => update({ look: event.target.value })}
        >
          {LOOK_IDS.map((id) => (
            <option key={id} value={id}>
              {t(LOOK_KEYS[id])}
            </option>
          ))}
        </select>
      </label>
      <Field
        label={t('inspector.lookStrength')}
        type="number"
        min={0}
        max={1}
        step={0.01}
        value={group.lookStrength}
        disabled={group.look === 'none'}
        onCommit={(lookStrength) => update({ lookStrength })}
      />
      <div className="field-row">
        <Field label={t('inspector.brightness')} type="number" min={-1} max={1} step={0.01} value={group.brightness} onCommit={(brightness) => update({ brightness })} />
        <Field label={t('inspector.contrast')} type="number" min={-0.9} max={2} step={0.01} value={group.contrast} onCommit={(contrast) => update({ contrast })} />
      </div>
      <div className="field-row">
        <Field label={t('inspector.saturation')} type="number" min={-1} max={2} step={0.01} value={group.saturation} onCommit={(saturation) => update({ saturation })} />
        <Field label={t('inspector.temperature')} type="number" min={-1} max={1} step={0.01} value={group.temperature} onCommit={(temperature) => update({ temperature })} />
      </div>
      <Field label={t('inspector.invert')} type="number" min={0} max={1} step={0.05} value={group.invert} onCommit={(invert) => update({ invert })} />
      <p className="inspector__meta" data-testid="group-members">
        {members.length === 0
          ? t('inspector.groupEmpty')
          : t('inspector.groupMembers', { count: plural('common.clip', members.length), names })}
      </p>
      {members.length > 0 ? (
        <p className="inspector__meta" data-testid="group-span">
          {t('inspector.groupSpan', { start: span.start.toFixed(2), end: span.end.toFixed(2) })}
        </p>
      ) : null}
      <button
        type="button"
        className="button button--ghost"
        data-testid="ungroup"
        onClick={() => {
          void store.getState().apply([{ op: 'group.remove', args: { groupId: group.id } }]);
          store.getState().selectGroup(null);
        }}
      >
        {t('inspector.groupUngroup')}
      </button>
      <p className="inspector__meta">{t('inspector.groupHint')}</p>
    </section>
  );
}

/**
 * The clip-side layer-group picker: put a root-film picture, composition or null object clip
 * into a group (or take it out), or start a new group with this clip as its first member.
 */
export function ClipGroupSection({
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
  if (clip.text !== null || clip.adjustment) return null;
  if (track.kind !== 'video') return null;
  if (!canJoinGroup(clip)) return null;
  const container = project.compositions === undefined ? null : compOfTrack(project, track.id);
  if (container !== null) return null;
  const groups = project.groups;
  const locked = track.locked;
  const update = (args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'clip.update', args: { clipId: clip.id, ...args } }]);
  };
  const makeGroup = (): void => {
    const id = newId('grp');
    const name = t('inspector.groupDefaultName', { count: groups.length + 1 });
    void store.getState().apply([{ op: 'group.add', args: { id, name, clipIds: [clip.id] } }]).then((ok) => {
      if (ok) store.getState().selectGroup(id);
    });
  };
  const missing = clip.groupId !== null && !groups.some((group) => group.id === clip.groupId);
  return (
    <section className="inspector__section" aria-label={t('inspector.layerGroup')} data-testid="inspector-clip-group">
      <h3>{t('inspector.layerGroup')}</h3>
      <div className="field-row">
        <label className="field">
          <span className="field__label">{t('inspector.groupLayer')}</span>
          <select
            className="field__input"
            aria-label={t('inspector.groupLayer')}
            value={clip.groupId ?? ''}
            disabled={locked}
            onChange={(event) => update({ groupId: event.target.value === '' ? null : event.target.value })}
          >
            <option value="">{t('common.none')}</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name !== '' ? group.name : group.id}
              </option>
            ))}
            {missing && clip.groupId !== null ? (
              <option value={clip.groupId}>{t('inspector.groupMissing', { id: clip.groupId })}</option>
            ) : null}
          </select>
        </label>
      </div>
      <button
        type="button"
        className="button button--ghost"
        data-testid="make-group"
        disabled={locked}
        onClick={makeGroup}
      >
        {t('inspector.groupMake')}
      </button>
      <p className="inspector__meta">{t('inspector.groupHint')}</p>
    </section>
  );
}
