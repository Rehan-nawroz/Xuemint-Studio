import { useEffect, useState } from 'react';
import type { Asset, Project } from '@xuemint/schema';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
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
          <h2 className="media-fit__title" id="media-fit-title">Xuemint Studio</h2>
          <button
            type="button"
            className="icon-button media-fit__close"
            aria-label="Close"
            title="Keep current settings"
            onClick={() => close('keep')}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <p className="media-fit__copy" id="media-fit-copy">{mismatchCopy(project, asset)}</p>
        <div className="media-fit__choices">
          <div className="media-fit__choice">
            <span className="media-fit__eyebrow">Match to media</span>
            <Button variant="primary" className="media-fit__button" onClick={() => close('match')} autoFocus>
              {mediaFitLabel(asset)}
            </Button>
          </div>
          <div className="media-fit__choice">
            <span className="media-fit__eyebrow">Keep current settings</span>
            <Button className="media-fit__button" onClick={() => close('keep')}>
              {projectFitLabel(project)}
            </Button>
          </div>
        </div>
        <label className="check media-fit__remember">
          <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />
          <span>Don't show this again</span>
        </label>
      </div>
    </div>
  );
}
