import { useEffect, useState } from 'react';
import type { Asset, Project } from '@xuemint/schema';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { mediaFitLabel, mismatchCopy, projectFitLabel } from './media-fit.js';

export type MediaFitChoice = 'match' | 'keep';

export function MediaMismatchDialog({
  asset,
  project,
  onChoose,
}: {
  asset: Asset;
  project: Project;
  onChoose: (choice: MediaFitChoice, skip: boolean) => void;
}) {
  const t = useT();
  const [skip, setSkip] = useState(false);
  const close = (choice: MediaFitChoice): void => onChoose(choice, skip);

  useEffect(() => {
    function escape(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onChoose('keep', skip);
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onChoose, skip]);

  return (
    <div className="scrim">
      <div className="dialog media-fit" role="dialog" aria-modal="true" aria-labelledby="media-fit-title" aria-describedby="media-fit-copy">
        <header className="media-fit__head">
          <h2 className="media-fit__title" id="media-fit-title">{t('app.name')}</h2>
          <button
            type="button"
            className="icon-button media-fit__close"
            aria-label={t('common.close')}
            title={t('media.mismatchKeep')}
            onClick={() => close('keep')}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <p className="media-fit__copy" id="media-fit-copy">{mismatchCopy(project, asset, t)}</p>
        <div className="media-fit__choices">
          <div className="media-fit__choice">
            <span className="media-fit__eyebrow">{t('media.mismatchMatch')}</span>
            <Button variant="primary" className="media-fit__button" onClick={() => close('match')} autoFocus>
              <bdi>{mediaFitLabel(asset, t)}</bdi>
            </Button>
          </div>
          <div className="media-fit__choice">
            <span className="media-fit__eyebrow">{t('media.mismatchKeep')}</span>
            <Button className="media-fit__button" onClick={() => close('keep')}>
              {projectFitLabel(project)}
            </Button>
          </div>
        </div>
        <label className="check media-fit__remember">
          <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />
          <span>{t('media.mismatchDontShow')}</span>
        </label>
      </div>
    </div>
  );
}
