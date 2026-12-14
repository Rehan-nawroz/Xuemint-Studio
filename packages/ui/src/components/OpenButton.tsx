// From Uiverse.io by ZacharyCrespin - https://uiverse.io/ZacharyCrespin/dull-dragonfly-23
// MIT License, Copyright (c) ZacharyCrespin (Zachary Crespin)

/**
 * A film's open action: a flat button standing on a nine-step shadow stack.
 * Hovering drops the whole stack away and deepens the colour.
 *
 * The original is a 17px button on a white face with a grey stack trailing
 * 18px down-right. Here the face and the stack use the studio accent instead,
 * and both are drawn smaller so the button sits in a 53px list row without
 * its shadow tail spilling over the delete button or the next row; the stack
 * steps are kept, just set closer together.
 */
import { useT } from '../i18n/index.js';

export function OpenButton({
  label,
  onClick,
}: {
  /** The button's accessible name, e.g. "Open Trip". */
  label: string;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button type="button" className="film-open" aria-label={label} title={label} onClick={onClick}>
      {t('common.open')}
    </button>
  );
}
