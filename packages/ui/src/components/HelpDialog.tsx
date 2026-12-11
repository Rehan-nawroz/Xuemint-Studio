import { useEffect } from 'react';
import { BrandOrb } from './brand/BrandOrb.js';
import { Icon } from './Icon.js';
import { useUpdates, versionLabel } from '../app/updates.js';

const SHORTCUTS: Array<[string, string]> = [
  ['Space', 'Play or pause'],
  ['Ctrl /', 'Stop playback'],
  ['S', 'Split the clip at the playhead'],
  ['Delete', 'Remove the selected clip'],
  ['Shift Delete', 'Ripple delete and close the space'],
  ['Alt Delete', 'Close the gap before the selected clip'],
  ['Ctrl X / C / V', 'Cut, copy or paste a clip'],
  ['Ctrl D', 'Duplicate the selected clip'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Y', 'Redo'],
  ['← →', 'Step one frame'],
  ['+ / −', 'Zoom the timeline'],
  ['Alt Enter', 'Full screen or restore'],
  ['Ctrl N / O', 'New or open a film'],
  ['Ctrl I / E', 'Import media or open export'],
  ['Ctrl S', 'Confirm the film is saved'],
  ['Ctrl Shift ,', 'Open preferences'],
  ['Ctrl Alt K', 'Show this shortcut list'],
];

export function HelpDialog({ kind, onClose }: { kind: 'shortcuts' | 'about'; onClose: () => void }) {
  const version = useUpdates().state?.currentVersion ?? null;
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const title = kind === 'shortcuts' ? 'Keyboard shortcuts' : 'About Xuemint Studio';
  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog dialog--help" role="dialog" aria-modal="true" aria-label={title}>
        <header className="dialog__header">
          <h2 className="dialog__title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        {kind === 'shortcuts' ? (
          <dl className="shortcut-list">
            {SHORTCUTS.map(([keys, description]) => (
              <div className="shortcut-list__row" key={keys}>
                <dt>{description}</dt>
                <dd><kbd>{keys}</kbd></dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="about">
            <BrandOrb size={44} />
            <p>A quiet, local editing room for films, cuts and captions. Everything stays on this machine.</p>
            <p className="about__version">Version {versionLabel(version)}</p>
            <p className="about__note">Technical preview · revision-safe · no cloud upload.</p>
          </div>
        )}
      </div>
    </div>
  );
}
