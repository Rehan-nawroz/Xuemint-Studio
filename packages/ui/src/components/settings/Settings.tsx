import {
  createContext,
  Fragment,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../Icon.js';

/** Below this panel width the rail sits above the pane instead of beside it. */
const STACK_BELOW = 672;

export type SettingsNavSection = {
  id: string;
  label: string;
  icon?: ReactNode;
  /** A short fact after the label: a count, or the current value. */
  meta?: ReactNode;
  /** Sidebar group heading shown above the first section in that group. */
  group?: string;
};

type LayoutContextValue = { stacked: boolean };

const LayoutContext = createContext<LayoutContextValue>({ stacked: false });

/**
 * The settings surface: a rail of sections and one pane. The rail becomes a
 * column once the panel is wide enough; a container observer keeps the arrow
 * keys facing the same way as the CSS.
 */
export function SettingsPanel({
  sections,
  value,
  onValueChange,
  label,
  heading,
  note,
  searchValue = '',
  onSearchChange,
  searchLabel,
  searchPlaceholder,
  searchClearLabel,
  children,
}: {
  sections: readonly SettingsNavSection[];
  value: string;
  onValueChange: (id: string) => void;
  label: string;
  heading: ReactNode;
  note?: ReactNode;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchClearLabel?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const [stacked, setStacked] = useState(false);

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setStacked(entry.contentRect.width < STACK_BELOW);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const axis = stacked ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (!axis.includes(event.key) && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const at = sections.findIndex((section) => section.id === value);
    let next = at < 0 ? 0 : at;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = sections.length - 1;
    else {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      next = (next + step + sections.length) % sections.length;
    }
    const target = sections[next];
    if (target === undefined) return;
    onValueChange(target.id);
    list.current?.querySelector<HTMLElement>(`#settings-tab-${target.id}`)?.focus();
  }

  let previousGroup: string | undefined;

  return (
    <LayoutContext.Provider value={{ stacked }}>
      <div ref={root} className="settings-panel" data-layout={stacked ? 'stacked' : 'columns'}>
        <nav className="settings-panel__nav" aria-label={label}>
          <div className="settings-panel__head">{heading}</div>
          {onSearchChange === undefined ? null : (
            <div className="settings-panel__search">
              <Icon name="search" size={14} />
              <input
                type="search"
                value={searchValue}
                onChange={(event) => onSearchChange(event.target.value)}
                aria-label={searchLabel}
                placeholder={searchPlaceholder ?? searchLabel}
                autoComplete="off"
                spellCheck={false}
              />
              {searchValue === '' ? null : (
                <button
                  type="button"
                  className="settings-panel__search-clear"
                  aria-label={searchClearLabel}
                  title={searchClearLabel}
                  onClick={() => onSearchChange('')}
                >
                  <Icon name="close" size={11} />
                </button>
              )}
            </div>
          )}
          {sections.length === 0 ? null : (
            <div
              ref={list}
              className="settings-panel__tabs"
              role="tablist"
              aria-orientation={stacked ? 'horizontal' : 'vertical'}
              aria-labelledby="settings-title"
              onKeyDown={onKeyDown}
            >
              {sections.map((section) => {
                const showGroup = section.group !== undefined && section.group !== previousGroup;
                previousGroup = section.group;
                return (
                  <Fragment key={section.id}>
                    {showGroup ? (
                      <div className="settings-nav__group-label" role="presentation">{section.group}</div>
                    ) : null}
                    <button
                      id={`settings-tab-${section.id}`}
                      type="button"
                      role="tab"
                      className="settings-tab"
                      aria-selected={section.id === value}
                      aria-controls={`settings-pane-${section.id}`}
                      tabIndex={section.id === value ? 0 : -1}
                      onClick={() => onValueChange(section.id)}
                    >
                      {section.icon === undefined ? null : (
                        <span className="settings-tab__icon" aria-hidden="true">{section.icon}</span>
                      )}
                      <span className="settings-tab__label">{section.label}</span>
                      {section.meta === undefined ? null : <span className="settings-tab__meta">{section.meta}</span>}
                    </button>
                  </Fragment>
                );
              })}
            </div>
          )}
          {note === undefined ? null : <div className="settings-panel__note">{note}</div>}
        </nav>
        <div className="settings-panel__panes">{children}</div>
      </div>
    </LayoutContext.Provider>
  );
}

/** One section of the panel, with its own scrolling column and header. */
export function SettingsPane({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={`settings-pane-${id}`}
      className="settings-pane"
      role="tabpanel"
      aria-labelledby={`settings-tab-${id}`}
      tabIndex={0}
    >
      <div className="settings-pane__inner">
        <header className="settings-pane__head">
          <div className="settings-pane__copy">
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          {actions === undefined ? null : <div className="settings-pane__actions">{actions}</div>}
        </header>
        {children}
      </div>
    </section>
  );
}

/** A titled set of hairline-separated rows. */
export function SettingsGroup({
  title,
  description,
  action,
  children,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="settings-group" aria-labelledby={title === undefined ? undefined : id}>
      {title === undefined && action === undefined ? null : (
        <div className="settings-group__head">
          <div className="settings-group__copy">
            {title === undefined ? null : <h3 id={id}>{title}</h3>}
            {description === undefined ? null : <p>{description}</p>}
          </div>
          {action === undefined ? null : <div className="settings-group__action">{action}</div>}
        </div>
      )}
      <div className="settings-group__rows">{children}</div>
    </section>
  );
}

/** A rounded card of rows with a small heading above it, like the Appearance page. */
export function SettingsCard({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="settings-card" aria-labelledby={label === undefined ? undefined : id}>
      {label === undefined ? null : <h3 id={id} className="settings-card__label">{label}</h3>}
      <div className="settings-card__rows">{children}</div>
    </section>
  );
}

type RowContextValue = { labelId: string; descriptionId?: string; disabled: boolean };

const RowContext = createContext<RowContextValue | null>(null);

/** One setting: copy on the start side, its control on the end side. */
export function SettingsRow({
  label,
  description,
  note,
  stacked = false,
  disabled = false,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  note?: ReactNode;
  stacked?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const labelId = useId();
  const descriptionId = useId();
  return (
    <RowContext.Provider value={{ labelId, descriptionId, disabled }}>
      <div
        className={`settings-row${stacked ? ' settings-row--stacked' : ''}`}
        data-disabled={disabled ? '' : undefined}
      >
        <div className="settings-row__copy">
          <span id={labelId} className="settings-row__label">{label}</span>
          {description === undefined ? null : (
            <span id={descriptionId} className="settings-row__desc">{description}</span>
          )}
          {note === undefined ? null : <span className="settings-row__note">{note}</span>}
        </div>
        {children === undefined ? null : <div className="settings-row__control">{children}</div>}
      </div>
    </RowContext.Provider>
  );
}

/** An on/off switch that names itself from its `SettingsRow`. */
export function SettingsSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const row = useContext(RowContext);
  return (
    <button
      type="button"
      role="switch"
      className="settings-switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel === undefined ? row?.labelId : undefined}
      aria-describedby={ariaLabel === undefined ? row?.descriptionId : undefined}
      disabled={disabled || row?.disabled === true}
      onClick={() => onChange(!checked)}
    >
      <span className="settings-switch__thumb" aria-hidden="true" />
    </button>
  );
}

export type SettingsSegmentedOption = {
  value: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
};

/** Two to four exclusive choices in one track, on native radios. */
export function SettingsSegmented({
  options,
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  options: readonly SettingsSegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const row = useContext(RowContext);
  const name = useId();
  return (
    <div
      className="settings-segmented"
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel === undefined ? row?.labelId : undefined}
      aria-describedby={ariaLabel === undefined ? row?.descriptionId : undefined}
      data-disabled={disabled || row?.disabled === true ? '' : undefined}
    >
      {options.map((option) => (
        <label key={option.value} className="settings-segmented__option" data-checked={option.value === value ? '' : undefined}>
          <input
            type="radio"
            className="sr-only"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled || row?.disabled === true || option.disabled === true}
            onChange={() => onChange(option.value)}
          />
          {option.icon === undefined ? null : <span aria-hidden="true" className="settings-segmented__icon">{option.icon}</span>}
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}
