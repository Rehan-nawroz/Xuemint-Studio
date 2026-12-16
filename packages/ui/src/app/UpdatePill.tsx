import { Icon } from '../components/Icon.js';
import { updateView, useUpdates } from './updates.js';
import { VenomButton } from './VenomButton.js';

/**
 * The update affordance lives in the title bar so a released build is one click
 * away from the moment it is noticed. It stays out of the way until there is
 * something to download or a restart to finish.
 */
export function UpdatePill() {
  const updates = useUpdates();
  const view = updateView(updates.state);
  if (!updates.supported || view === null) return null;

  const act = view.action === 'download' ? updates.download : view.action === 'install' ? updates.install : view.action === 'retry' ? updates.check : undefined;

  return (
    <VenomButton
      className={`titlebar__update titlebar__update--${view.tone}`}
      tone={view.tone}
      title={view.title}
      ariaLabel={view.title}
      disabled={act === undefined}
      onClick={act}
    >
      {view.percent === null ? null : (
        <span className="titlebar__update-fill" style={{ width: `${view.percent}%` }} aria-hidden="true" />
      )}
      <Icon name={view.icon} size={12} />
      <span className="titlebar__update-label">{view.label}</span>
    </VenomButton>
  );
}
