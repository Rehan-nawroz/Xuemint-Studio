import { useEffect } from 'react';
import { Icon } from './Icon.js';

const SHORTCUTS: Array<[string, string]> = [
  ['Space', 'Play or pause'],
  ['S', 'Split the clip at the playhead'],
  ['Delete', 'Remove the selected clip'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Shift Z', 'Redo'],
  ['+ / −', 'Zoom the timeline'],
  ['← →', 'Step one frame'],
];

export function HelpDialog({ kind, onClose }: { kind: 'shortcuts' | 'about'; onClose: () => void }) {
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const title = kind === 'shortcuts' ? 'Keyboard shortcuts' : 'About Mintdit Studio';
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
            <img src="/brand/identity/mintdit-d-symbol-mono-d6336c.svg" alt="" width="34" height="34" />
            <p>A quiet, local editing room for films, cuts and captions. Everything stays on this machine.</p>
            <p className="about__note">Technical preview · revision-safe · no cloud upload.</p>
          </div>
        )}
      </div>
    </div>
  );
}
