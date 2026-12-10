// From Uiverse.io by 20essentials - https://uiverse.io/20essentials/purple-rattlesnake-49
// MIT License, Copyright (c) 20essentials (Dominic)

/**
 * A film's open action, cut as a physical keycap: a bevelled cap face over a
 * recessed base, with the legend printed in its top-left corner. Pressing it
 * sinks the cap into the base.
 *
 * The original is an 80px square cap. Here it is drawn at 54×38 so it sits in
 * a 38px list row, and the word is longer than "OK", so the cap is wide rather
 * than square. Every offset in styles/chrome.css is that same geometry scaled
 * down; nothing else about it changes.
 */
export function KeycapButton({
  legend,
  label,
  onClick,
}: {
  /** The printed legend on the cap. Decorative, so it is hidden from readers. */
  legend: string;
  /** The button's accessible name, e.g. "Open Trip". */
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="keycap-button" aria-label={label} title={label} onClick={onClick}>
      <span className="keycap-button__letter" aria-hidden="true">{legend}</span>
    </button>
  );
}
