import { Icon } from '../components/Icon.js';

/**
 * The browser lives in the desktop shell, where tabs are native isolated views. The web build
 * keeps the side tab so the layout does not shift when the same project opens in either place.
 */
export function BrowserPanel() {
  return (
    <section className="browser-panel" aria-label="Browser">
      <div className="browser-panel__empty">
        <Icon name="globe" size={20} />
        <h3>Research beside the cut</h3>
        <p>Open the desktop app to browse reference pages in isolated tabs and save what you find to Canvas.</p>
      </div>
    </section>
  );
}