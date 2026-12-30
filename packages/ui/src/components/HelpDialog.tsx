import { useEffect } from 'react';
import { BrandOrb } from './brand/BrandOrb.js';
import { Icon } from './Icon.js';
import { useUpdates, versionLabel } from '../app/updates.js';
import { useT, type MessageKey } from '../i18n/index.js';

const SHORTCUTS: Array<[string, MessageKey]> = [
  ['Space', 'shortcut.playPause'],
  ['Ctrl /', 'shortcut.stop'],
  ['S', 'shortcut.split'],
  ['Delete', 'shortcut.delete'],
  ['Shift Delete', 'shortcut.rippleDelete'],
  ['Alt Delete', 'shortcut.closeGap'],
  ['Ctrl X / C / V', 'shortcut.clipboard'],
  ['Ctrl D', 'shortcut.duplicate'],
  ['Ctrl Z', 'shortcut.undo'],
  ['Ctrl Y', 'shortcut.redo'],
  ['← →', 'shortcut.stepFrame'],
  ['+ / −', 'shortcut.zoom'],
  ['Alt Enter', 'shortcut.fullscreen'],
  ['Ctrl N / O', 'shortcut.newOpen'],
  ['Ctrl I / E', 'shortcut.importExport'],
  ['Ctrl S', 'shortcut.save'],
  ['Ctrl Shift ,', 'shortcut.preferences'],
  ['Ctrl Alt T', 'shortcut.timeRemap'],
  ['Ctrl Alt K', 'shortcut.shortcuts'],
];

export function HelpDialog({ kind, onClose }: { kind: 'shortcuts' | 'about'; onClose: () => void }) {
  const version = useUpdates().state?.currentVersion ?? null;
  const t = useT();
  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  const title = kind === 'shortcuts' ? t('menu.keyboardShortcuts') : t('menu.about');
  return (
    <div className="scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="dialog dialog--help" role="dialog" aria-modal="true" aria-label={title}>
        <header className="dialog__header">
          <h2 className="dialog__title">{title}</h2>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose} autoFocus>
            <Icon name="close" />
          </button>
        </header>
        {kind === 'shortcuts' ? (
          <dl className="shortcut-list">
            {SHORTCUTS.map(([keys, key]) => (
              <div className="shortcut-list__row" key={keys}>
                <dt>{t(key)}</dt>
                <dd><kbd>{keys}</kbd></dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="about">
            <BrandOrb size={44} />
            <p>{t('help.aboutBody')}</p>
            <p className="about__version">{t('help.version', { version: versionLabel(version) })}</p>
            <p className="about__note">{t('help.aboutNote')}</p>
            <p className="about__legal">
              <a href="#/settings/privacy" onClick={onClose}>{t('legal.privacy')}</a>
              <span aria-hidden="true">·</span>
              <a href="#/settings/terms" onClick={onClose}>{t('legal.terms')}</a>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
