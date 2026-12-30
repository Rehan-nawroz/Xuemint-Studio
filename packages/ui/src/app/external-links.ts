import { getAppearance } from './theme.js';

/** Opens a link in the built-in browser when preferred and the editor side panel is available. */
export async function openExternalLink(url: string): Promise<void> {
  const browser = window.xuemint?.browser;
  const editorOpen = document.querySelector('[data-automation-id="studio-editor"]') !== null;
  if (getAppearance().builtinBrowser && browser !== undefined && editorOpen) {
    try {
      const snapshot = await browser.state();
      const activeId = snapshot.activeTabId ?? snapshot.tabs[0]?.id ?? null;
      if (activeId === null) await browser.create(url);
      else await browser.navigate(activeId, url);
      window.dispatchEvent(new Event('xuemint:show-browser'));
      return;
    } catch {
      // Fall back to the system browser when the built-in browser cannot open the link.
    }
  }
  const openExternal = window.xuemint?.openExternal;
  if (openExternal !== undefined) {
    try {
      await openExternal.call(window.xuemint, url);
      return;
    } catch {
      // Fall through to the web window opener.
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
