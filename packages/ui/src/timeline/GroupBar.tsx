import { groupMembers, groupSpan } from '@xuemint/schema';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand';
import type { EditorState } from '../store/editor.js';
import { usePlural, useT } from '../i18n/index.js';

/**
 * The layer-group strip above the film timeline: one chip per group with its name, member
 * count, span, collapse toggle, selection and ungroup action. Collapsed groups hide their
 * member clips in the timeline without changing the film.
 */
export function GroupBar({ store }: { store: StoreApi<EditorState> }) {
  const t = useT();
  const plural = usePlural();
  const project = useStore(store, (state) => state.project);
  const selectedGroupId = useStore(store, (state) => state.selectedGroupId);
  if (project === null) return null;
  const groups = project.groups;
  if (groups.length === 0) return null;
  const linkedGroups = new Set(project.links.filter((link) => link.target.kind === 'group').map((link) => (link.target.kind === 'group' ? link.target.groupId : '')));
  const update = (groupId: string, args: Record<string, unknown>): void => {
    void store.getState().apply([{ op: 'group.update', args: { groupId, ...args } }]);
  };
  return (
    <div className="group-bar" role="toolbar" aria-label={t('timeline.groupsAria')} data-testid="group-bar">
      {groups.map((group) => {
        const members = groupMembers(project.tracks, group.id);
        const span = groupSpan(project.tracks, group.id);
        const name = group.name !== '' ? group.name : group.id;
        const selected = selectedGroupId === group.id;
        return (
          <div
            key={group.id}
            className={`group-chip${selected ? ' group-chip--selected' : ''}${group.collapsed ? ' group-chip--collapsed' : ''}`}
            data-testid={`group-chip-${group.id}`}
            data-group-id={group.id}
            data-collapsed={group.collapsed ? 'true' : undefined}
            data-link={linkedGroups.has(group.id) ? 'true' : undefined}
          >
            <button
              type="button"
              className="group-chip__name"
              aria-pressed={selected}
              title={name}
              onClick={() => store.getState().selectGroup(selected ? null : group.id)}
            >
              <span className="group-chip__badge" aria-hidden="true">G</span>
              {linkedGroups.has(group.id) ? <span className="group-chip__badge group-chip__badge--link" aria-hidden="true">L</span> : null}
              <span className="group-chip__label">{name}</span>
              <span className="group-chip__count">{plural('common.clip', members.length)}</span>
              {members.length > 0 ? (
                <span className="group-chip__span" aria-hidden="true">
                  {span.start.toFixed(1)}–{span.end.toFixed(1)}s
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="group-chip__toggle"
              aria-label={group.collapsed ? t('timeline.groupExpand') : t('timeline.groupCollapse')}
              aria-pressed={group.collapsed}
              title={group.collapsed ? t('timeline.groupExpand') : t('timeline.groupCollapse')}
              onClick={() => update(group.id, { collapsed: !group.collapsed })}
            >
              {group.collapsed ? '▸' : '▾'}
            </button>
            <button
              type="button"
              className="group-chip__remove"
              aria-label={`${t('timeline.groupUngroup')} ${name}`}
              title={t('timeline.groupUngroup')}
              onClick={() => {
                void store.getState().apply([{ op: 'group.remove', args: { groupId: group.id } }]);
                if (selected) store.getState().selectGroup(null);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
