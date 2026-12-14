import { useEffect, useRef, useState } from 'react';
import type { StudioApi } from '../api/client.js';
import { describeError } from '../api/client.js';
import { Button } from '../components/Button.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import type { BrowserBounds, BrowserSnapshot, BrowserTabState } from '../bridge.js';

const EMPTY: BrowserSnapshot = { tabs: [], activeTabId: null, visible: false };

/**
 * Browser chrome for the desktop shell. Pages live in native isolated views inside the
 * viewport rectangle; the web build keeps the same panel as a short explanation.
 */
export function BrowserPanel({
  dir,
  client,
  active = true,
}: {
  dir?: string;
  client?: StudioApi;
  active?: boolean;
}) {
  const t = useT();
  const bridge = window.xuemint?.browser;
  const viewport = useRef<HTMLDivElement>(null);
  const creating = useRef(false);
  const [snapshot, setSnapshot] = useState<BrowserSnapshot>(EMPTY);
  const [hydrated, setHydrated] = useState(false);
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [includeShot, setIncludeShot] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const activeTab = snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId) ?? snapshot.tabs[0] ?? null;

  useEffect(() => {
    if (bridge === undefined) return;
    const stop = bridge.onEvent((next) => setSnapshot(next));
    void bridge
      .state()
      .then((next) => {
        setSnapshot(next);
        setHydrated(true);
      })
      .catch(() => setHydrated(true));
    return stop;
  }, [bridge]);

  useEffect(() => {
    if (bridge === undefined) return;
    if (!active) {
      void bridge.setVisible(false).catch(() => undefined);
      return;
    }
    if (!hydrated || snapshot.tabs.length > 0 || creating.current) return;
    creating.current = true;
    void bridge
      .create()
      .catch((error: unknown) => setMessage(describeError(error)))
      .finally(() => {
        creating.current = false;
      });
  }, [active, bridge, hydrated, snapshot.tabs.length]);

  useEffect(() => {
    if (bridge === undefined) return;
    const node = viewport.current;
    if (node === null) return;
    let cancelled = false;
    const sync = (): void => {
      if (!active) {
        void bridge.setVisible(false).catch(() => undefined);
        return;
      }
      const rect = node.getBoundingClientRect();
      const clipper = node.closest('.side-panel__content')?.getBoundingClientRect() ?? null;
      const clippedOut =
        clipper !== null &&
        (rect.top < clipper.top - 1 || rect.left < clipper.left - 1 || rect.bottom > clipper.bottom + 1 || rect.right > clipper.right + 1);
      if (rect.width < 1 || rect.height < 1 || clippedOut) {
        void bridge.setVisible(false).catch(() => undefined);
        return;
      }
      const bounds: BrowserBounds = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      void bridge
        .setBounds(bounds)
        .then(() => {
          if (!cancelled) return bridge.setVisible(true);
          return undefined;
        })
        .catch(() => undefined);
    };
    sync();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(node);
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    return () => {
      cancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
      void bridge.setVisible(false).catch(() => undefined);
    };
  }, [active, bridge, snapshot.tabs.length, saveOpen]);

  useEffect(() => {
    if (editing) return;
    setAddress(activeTab?.url ?? '');
  }, [activeTab?.id, activeTab?.url, editing]);

  function selectTab(tab: BrowserTabState): void {
    if (bridge === undefined) return;
    setEditing(false);
    setMessage(null);
    void bridge.select(tab.id).catch((error: unknown) => setMessage(describeError(error)));
  }

  function closeTab(tab: BrowserTabState): void {
    if (bridge === undefined) return;
    setMessage(null);
    void bridge.close(tab.id).catch((error: unknown) => setMessage(describeError(error)));
  }

  function newTab(): void {
    if (bridge === undefined) return;
    setEditing(false);
    setMessage(null);
    void bridge.create().catch((error: unknown) => setMessage(describeError(error)));
  }

  async function navigate(): Promise<void> {
    if (bridge === undefined || activeTab === null) return;
    setEditing(false);
    setMessage(null);
    setSaved(null);
    try {
      const error = await bridge.navigate(activeTab.id, address);
      if (error !== null) setMessage(error);
    } catch (cause) {
      setMessage(describeError(cause));
    }
  }

  async function clearData(): Promise<void> {
    if (bridge === undefined) return;
    try {
      await bridge.clearData();
      setConfirmClear(false);
      setSaved(null);
      setMessage('Browsing data cleared.');
    } catch (cause) {
      setMessage(describeError(cause));
    }
  }

  async function saveReference(): Promise<void> {
    if (bridge === undefined || client === undefined || dir === undefined || activeTab === null || activeTab.url === '') return;
    setSaving(true);
    setMessage(null);
    setSaved(null);
    try {
      let screenshot: string | null = null;
      if (includeShot) {
        try {
          screenshot = await bridge.capture(activeTab.id);
        } catch {
          screenshot = null;
        }
      }
      await client.post(`api/projects/${encodeURIComponent(dir)}/browser/reference`, {
        url: activeTab.url,
        title: activeTab.title,
        screenshot,
      });
      setSaveOpen(false);
      setSaved(screenshot === null && includeShot ? t('browser.savedNoShot') : t('browser.savedToCanvas'));
    } catch (cause) {
      setMessage(describeError(cause));
    } finally {
      setSaving(false);
    }
  }

  if (bridge === undefined) {
    return (
      <section className="browser-panel" aria-label={t('browser.title')}>
        <div className="browser-panel__empty">
          <Icon name="globe" size={20} />
          <h3>{t('browser.researchTitle')}</h3>
          <p>{t('browser.researchDesc')}</p>
        </div>
      </section>
    );
  }

  const notice = message ?? activeTab?.error ?? null;

  return (
    <section className="browser-panel" aria-label={t('browser.title')}>
      <div className="browser-tabs" role="tablist" aria-label={t('browser.tabsAria')}>
        {snapshot.tabs.map((tab) => (
          <div key={tab.id} className={`browser-tab${tab.id === activeTab?.id ? ' browser-tab--active' : ''}`}>
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeTab?.id}
              className="browser-tab__title"
              title={tab.title}
              onClick={() => selectTab(tab)}
            >
              {tab.loading ? (
                <span className="browser-tab__spinner" aria-label={t('common.loading')} />
              ) : tab.favicon !== null ? (
                <img className="browser-tab__icon" src={tab.favicon} alt="" referrerPolicy="no-referrer" />
              ) : (
                <Icon name="globe" size={11} />
              )}
              <span>{tab.title}</span>
            </button>
            <button type="button" className="browser-tab__close" aria-label={t('browser.closeTab', { title: tab.title })} onClick={() => closeTab(tab)}>
              <Icon name="close" size={10} />
            </button>
          </div>
        ))}
        <button type="button" className="browser-tabs__new" aria-label={t('browser.newTab')} title={t('browser.newTab')} onClick={newTab}>
          <Icon name="plus" size={12} />
        </button>
      </div>

      {activeTab === null ? (
        <div className="browser-panel__empty">
          <Icon name="globe" size={20} />
          <h3>{t('browser.startTabTitle')}</h3>
          <p>{t('browser.startTabDesc')}</p>
          <Button onClick={newTab}>
            <Icon name="plus" /> {t('browser.newTab')}
          </Button>
        </div>
      ) : (
        <>
          <div className="browser-toolbar">
            <button
              type="button"
              className="browser-toolbar__button"
              aria-label={t('browser.back')}
              title={t('browser.back')}
              disabled={!activeTab.canGoBack}
              onClick={() => void bridge.back(activeTab.id)}
            >
              <Icon name="arrowLeft" size={13} />
            </button>
            <button
              type="button"
              className="browser-toolbar__button"
              aria-label={t('browser.forward')}
              title={t('browser.forward')}
              disabled={!activeTab.canGoForward}
              onClick={() => void bridge.forward(activeTab.id)}
            >
              <Icon name="arrowLeft" size={13} className="browser-toolbar__flip" />
            </button>
            <button
              type="button"
              className="browser-toolbar__button"
              aria-label={activeTab.loading ? t('browser.stopLoading') : t('browser.reload')}
              title={activeTab.loading ? t('browser.stopLoading') : t('browser.reload')}
              onClick={() => void (activeTab.loading ? bridge.stop(activeTab.id) : bridge.reload(activeTab.id))}
            >
              <Icon name={activeTab.loading ? 'close' : 'refresh'} size={13} />
            </button>
            <form
              className="browser-address"
              onSubmit={(event) => {
                event.preventDefault();
                void navigate();
              }}
            >
              <Icon name="lock" size={11} />
              <input
                aria-label={t('browser.addressAria')}
                value={address}
                placeholder={t('browser.addressPlaceholder')}
                spellCheck={false}
                onChange={(event) => {
                  setEditing(true);
                  setAddress(event.target.value);
                }}
                onFocus={() => setEditing(true)}
                onBlur={() => setEditing(false)}
              />
            </form>
            <button
              type="button"
              className="browser-toolbar__button"
              aria-label={t('browser.openSystem')}
              title={t('browser.openSystem')}
              disabled={activeTab.url === ''}
              onClick={() => void window.xuemint?.openExternal(activeTab.url)}
            >
              <Icon name="open" size={13} />
            </button>
            <button
              type="button"
              className="browser-toolbar__button"
              aria-label={t('browser.saveToCanvas')}
              title={t('browser.saveToCanvas')}
              disabled={activeTab.url === ''}
              onClick={() => {
                setSaveOpen((open) => !open);
                setIncludeShot(true);
              }}
            >
              <Icon name="snapshot" size={13} />
            </button>
          </div>

          {saveOpen ? (
            <div className="browser-save" aria-label={t('browser.saveReference')}>
              <span className="browser-save__title">{t('browser.saveHeading')}</span>
              <label className="browser-save__check">
                <input type="checkbox" checked={includeShot} onChange={(event) => setIncludeShot(event.target.checked)} />
                {t('browser.includeScreenshot')}
              </label>
              <Button variant="ghost" onClick={() => setSaveOpen(false)} disabled={saving}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" onClick={() => void saveReference()} disabled={saving}>
                {saving ? t('common.saving') : t('browser.saveReference')}
              </Button>
            </div>
          ) : null}

          {notice !== null ? (
            <div className="browser-notice" role="alert">
              {notice}
            </div>
          ) : null}
          {saved !== null ? <div className="browser-notice browser-notice--ok">{saved}</div> : null}

          <div className="browser-viewport" ref={viewport} data-testid="browser-viewport">
            {activeTab.url === '' ? <p className="browser-viewport__hint">{t('browser.enterAddress')}</p> : null}
          </div>
        </>
      )}

      {confirmClear ? (
        <div className="browser-clear">
          <span>{t('browser.clearConfirm')}</span>
          <Button variant="ghost" onClick={() => setConfirmClear(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={() => void clearData()}>
            {t('browser.clearData')}
          </Button>
        </div>
      ) : (
        <div className="browser-panel__footer">
          <span className="browser-panel__sandbox">{t('browser.sandboxed')}</span>
          <button type="button" className="browser-panel__clear" onClick={() => setConfirmClear(true)}>
            {t('browser.clearBrowsingData')}
          </button>
        </div>
      )}
    </section>
  );
}
