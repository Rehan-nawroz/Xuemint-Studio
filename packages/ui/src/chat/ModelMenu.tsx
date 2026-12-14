import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeError, type StudioApi } from '../api/client.js';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import type { ChatModelChoice } from './transport.js';

type ProviderSummary = {
  id: string;
  label: string;
  kind: 'openai' | 'anthropic';
  model: string;
  hasSecret: boolean;
};

type ProviderModel = { id: string; label: string };

/**
 * The model the chat will use: providers come from Settings, the list from the provider's own
 * `/models` endpoint, and the pick travels with the next turn.
 */
export function ChatModelMenu({
  client,
  choice,
  disabled,
  onChoose,
  variant = 'field',
}: {
  client: StudioApi;
  choice: ChatModelChoice | null;
  disabled?: boolean;
  onChoose: (choice: ChatModelChoice) => void;
  /** `pill` is the compact model chip that sits inside the composer. */
  variant?: 'field' | 'pill';
}) {
  const [open, setOpen] = useState(false);
  const [providers, setProviders] = useState<ProviderSummary[] | null>(null);
  const [models, setModels] = useState<Record<string, ProviderModel[]>>({});
  const [active, setActive] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<
    { left: number; width: number; top: number | null; bottom: number | null; maxHeight: number } | null
  >(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const loaded = useRef(new Set<string>());
  const t = useT();

  const label = choice?.model ?? (variant === 'pill' ? t('chat.auto') : t('chat.chooseModel'));
  const provider = providers?.find((candidate) => candidate.id === (choice?.providerId ?? active));

  async function loadModels(id: string): Promise<void> {
    if (loaded.current.has(id) || loading === id) return;
    setLoading(id);
    setError(null);
    try {
      const body = await client.get<{ models: ProviderModel[] }>(`api/providers/${encodeURIComponent(id)}/models`);
      loaded.current.add(id);
      setModels((current) => ({ ...current, [id]: body.models }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(null);
    }
  }

  async function loadProviders(): Promise<void> {
    setError(null);
    try {
      const body = await client.get<{ providers: ProviderSummary[] }>('api/providers');
      setProviders(body.providers);
      const wanted = choice?.providerId !== undefined && body.providers.some((entry) => entry.id === choice.providerId)
        ? choice.providerId
        : body.providers[0]?.id ?? null;
      setActive(wanted);
      if (wanted !== null) void loadModels(wanted);
    } catch (failure) {
      setProviders([]);
      setError(describeError(failure));
    }
  }

  function toggle(): void {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (rect !== undefined) {
      const width = Math.max(280, rect.width);
      /* The composer sits at the bottom of the panel, so the list opens upward when it must. */
      const upward = rect.bottom + 380 > window.innerHeight;
      setPosition({
        left: Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8)),
        width,
        top: upward ? null : rect.bottom + 6,
        bottom: upward ? window.innerHeight - rect.top + 6 : null,
        maxHeight: Math.max(120, Math.min(360, upward ? rect.top - 14 : window.innerHeight - rect.bottom - 14)),
      });
    }
    setOpen(true);
    void loadProviders();
  }

  function choose(providerId: string, model: string): void {
    onChoose({ providerId, model });
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      if (panel.current?.contains(event.target) === true || trigger.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('.chat-models__row[aria-selected="true"]')?.focus();
  }, [open, models, active]);

  const list = active === null ? [] : models[active] ?? [];

  return (
    <div className="chat-models">
      <button
        ref={trigger}
        type="button"
        className={`chat-models__button${variant === 'pill' ? ' chat-models__button--pill' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('chat.modelAria', { label })}
        title={choice === null && variant === 'pill' ? t('chat.autoTitle') : label}
        disabled={disabled}
        onClick={toggle}
      >
        {variant === 'pill' ? null : <Icon name="spark" size={11} />}
        <span>{label}</span>
        <Icon name="chevron" size={12} />
      </button>
      {!open || position === null ? null : createPortal(
        <div
          ref={panel}
          className="chat-models__panel"
          style={{
            left: position.left,
            width: position.width,
            maxHeight: position.maxHeight,
            ...(position.top === null ? { bottom: position.bottom ?? 8 } : { top: position.top }),
          }}
          role="dialog"
          aria-label={t('chat.chooseModelAria')}
        >
          <header className="chat-models__head">
            <strong>{t('settings.model')}</strong>
            <button
              type="button"
              className="icon-button"
              aria-label={t('chat.refreshModels')}
              disabled={active === null || loading !== null}
              onClick={() => {
                if (active === null) return;
                loaded.current.delete(active);
                setModels((current) => ({ ...current, [active]: [] }));
                void loadModels(active);
              }}
            >
              <Icon name="refresh" size={12} />
            </button>
            <button type="button" className="icon-button" aria-label={t('chat.closeModelMenu')} onClick={() => setOpen(false)}>
              <Icon name="close" size={12} />
            </button>
          </header>

          {providers === null ? <p className="chat-models__note">{t('chat.readingProviders')}</p> : null}
          {providers !== null && providers.length === 0 ? (
            <p className="chat-models__note">{t('chat.noProviderPrefix')}<a href="#/settings">{t('common.settings')}</a>.</p>
          ) : null}

          {providers !== null && providers.length > 0 ? (
            <>
              {providers.length > 1 ? (
                <label className="chat-models__provider">
                  {t('chat.provider')}
                  <select
                    value={active ?? ''}
                    onChange={(event) => {
                      setActive(event.target.value);
                      setError(null);
                      void loadModels(event.target.value);
                    }}
                  >
                    {providers.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                  </select>
                </label>
              ) : (
                <p className="chat-models__provider-name">{provider?.label ?? providers[0]?.label}</p>
              )}

              {provider !== undefined && !provider.hasSecret ? (
                <p className="chat-models__note">{t('chat.noKeyPrefix')}<a href="#/settings">{t('common.settings')}</a>.</p>
              ) : null}
              {loading === active ? <p className="chat-models__note">{t('chat.askingModels')}</p> : null}
              {error === null ? null : <p className="chat-models__error" role="alert">{error}</p>}

              {loading === active || error !== null ? null : (
                <div className="chat-models__list">
                  {list.length === 0 ? <p className="chat-models__note">{t('chat.noModels')}</p> : null}
                  {list.map((model) => {
                    const selected = choice?.providerId === active && choice.model === model.id;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        className="chat-models__row"
                        aria-selected={selected}
                        onClick={() => choose(active!, model.id)}
                      >
                        <span>{model.label}</span>
                        {model.label === model.id ? null : <em>{model.id}</em>}
                        {selected ? <Icon name="check" size={12} /> : null}
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="chat-models__hint">{t('chat.modelKeyNote')}</p>
            </>
          ) : null}
        </div>,
        document.body,
      )}
    </div>
  );
}