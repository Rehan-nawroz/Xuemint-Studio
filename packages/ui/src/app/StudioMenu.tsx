import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { hasSubmenu, isSeparator, type Menu, type MenuItem } from './menu.js';

type FocusRequest = { path: number[]; seq: number };

function pathOf(indexes: number[]): string {
  return indexes.join('.');
}

function actionsIn(list: HTMLElement): HTMLButtonElement[] {
  const actions: HTMLButtonElement[] = [];
  for (const child of Array.from(list.children)) {
    if (!child.classList.contains('menubar__row')) continue;
    const action = child.querySelector<HTMLButtonElement>('.menubar__action');
    if (action !== null && !action.disabled) actions.push(action);
  }
  return actions;
}

export function StudioMenu({ menus }: { menus: Menu[] }) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const [submenu, setSubmenu] = useState<number[]>([]);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const bar = useRef<HTMLElement | null>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const sequence = useRef(0);

  function requestFocus(path: number[]): void {
    sequence.current += 1;
    setFocusRequest({ path, seq: sequence.current });
  }

  function closeMenu(restoreFocus = true): void {
    const current = open;
    setOpen(null);
    setSubmenu([]);
    setFocusRequest(null);
    if (restoreFocus && current !== null) triggers.current.get(current)?.focus();
  }

  function showMenu(id: string, focus = true): void {
    setOpen(id);
    setSubmenu([]);
    if (focus) requestFocus([]);
  }

  useEffect(() => {
    if (open === null || focusRequest === null) return;
    const root = bar.current?.querySelector<HTMLElement>(`#menu-${open}`);
    if (root === undefined || root === null) return;
    let list: HTMLElement | null = root;
    if (focusRequest.path.length > 0) {
      list = root.querySelector<HTMLElement>(`[data-menu-row="${pathOf(focusRequest.path)}"] > .menubar__list`);
    }
    if (list === null) return;
    actionsIn(list)[0]?.focus();
  }, [open, focusRequest]);

  useEffect(() => {
    if (open === null) return;
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && bar.current?.contains(event.target) === true) return;
      closeMenu(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  function focusTop(delta: number): void {
    const buttons = menus.map((menu) => triggers.current.get(menu.id)).filter((button): button is HTMLButtonElement => button !== undefined);
    if (buttons.length === 0) return;
    const index = buttons.findIndex((button) => button === document.activeElement);
    const next = (index + delta + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  function onListKey(event: ReactKeyboardEvent<HTMLDivElement>, items: MenuItem[], path: number[]): void {
    if (!(event.target instanceof Element) || event.target.closest('.menubar__list') !== event.currentTarget) return;
    const list = event.currentTarget;
    const actions = actionsIn(list);
    const current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    const index = current === null ? -1 : actions.indexOf(current);

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (actions.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = index < 0 ? (step > 0 ? 0 : actions.length - 1) : (index + step + actions.length) % actions.length;
      actions[next]?.focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      actions[event.key === 'Home' ? 0 : actions.length - 1]?.focus();
      return;
    }
    if (event.key === 'ArrowRight') {
      if (path.length === 0 && current !== null && current.getAttribute('aria-haspopup') !== 'menu') {
        event.preventDefault();
        focusTop(1);
        return;
      }
      if (current !== null && current.getAttribute('aria-haspopup') === 'menu' && current.dataset.menuPath !== undefined) {
        event.preventDefault();
        const target = current.dataset.menuPath.split('.').map(Number);
        setSubmenu(target);
        requestFocus(target);
      }
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (path.length === 0) {
        focusTop(-1);
        return;
      }
      const parent = list.parentElement;
      const trigger = parent?.querySelector<HTMLButtonElement>('.menubar__action');
      setSubmenu(path.slice(0, -1));
      trigger?.focus();
      return;
    }
    if (event.key === 'Tab') {
      closeMenu(false);
    }
  }

  function renderList(items: MenuItem[], path: number[], label: string, root: boolean, id?: string): ReactNode {
    return (
      <div
        className={`menubar__list${root ? '' : ' menubar__list--sub'}`}
        role="menu"
        aria-label={label}
        id={root && id !== undefined ? `menu-${id}` : undefined}
        onKeyDown={(event) => onListKey(event, items, path)}
      >
        {items.map((item, index) => {
          if (isSeparator(item)) {
            return <div className="menubar__separator" role="separator" key={`separator-${pathOf([...path, index])}`} />;
          }
          const itemPath = [...path, index];
          const nested = hasSubmenu(item);
          const expanded = nested && submenu.length >= itemPath.length && itemPath.every((value, depth) => submenu[depth] === value);
          const role = nested ? 'menuitem' : item.radio === true ? 'menuitemradio' : item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem';
          return (
            <div
              className="menubar__row"
              data-menu-row={pathOf(itemPath)}
              key={`${pathOf(itemPath)}-${item.label}`}
              onPointerEnter={() => {
                if (nested && item.disabled !== true) setSubmenu(itemPath);
                else if (!nested && submenu.length > path.length) setSubmenu(path);
              }}
            >
              <button
                type="button"
                className={`menubar__action${nested ? ' menubar__action--submenu' : ''}`}
                role={role}
                aria-checked={item.checked === undefined ? undefined : item.checked}
                aria-haspopup={nested ? 'menu' : undefined}
                aria-expanded={nested ? expanded : undefined}
                data-menu-path={pathOf(itemPath)}
                title={item.label}
                disabled={item.disabled === true}
                onClick={() => {
                  if (nested) {
                    setSubmenu(itemPath);
                    requestFocus(itemPath);
                    return;
                  }
                  closeMenu(true);
                  item.onSelect?.();
                }}
              >
                <span className="menubar__check">{item.checked === true ? <Icon name="check" size={12} /> : null}</span>
                <span className="menubar__label">{item.label}</span>
                {nested ? (
                  <Icon name="chevron" size={12} className="menubar__arrow" />
                ) : item.shortcut === undefined ? null : (
                  <kbd>{item.shortcut}</kbd>
                )}
              </button>
              {expanded ? renderList(item.submenu ?? [], itemPath, item.label, false) : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <nav className="menubar" aria-label={t('menu.mainAria')} ref={bar}>
      {menus.map((menu) => {
        const expanded = open === menu.id;
        return (
          <div className="menubar__item" key={menu.id}>
            <button
              type="button"
              ref={(element) => {
                if (element === null) triggers.current.delete(menu.id);
                else triggers.current.set(menu.id, element);
              }}
              className={`menubar__button${expanded ? ' menubar__button--open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={expanded}
              aria-controls={`menu-${menu.id}`}
              onClick={() => {
                if (expanded) closeMenu(true);
                else showMenu(menu.id);
              }}
              onPointerEnter={() => {
                if (open !== null && open !== menu.id) showMenu(menu.id, false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (expanded) requestFocus([]);
                  else showMenu(menu.id);
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  focusTop(1);
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  focusTop(-1);
                } else if (event.key === 'Escape' && expanded) {
                  event.preventDefault();
                  closeMenu(true);
                }
              }}
            >
              {menu.label}
            </button>
            {expanded ? renderList(menu.items, [], menu.label, true, menu.id) : null}
          </div>
        );
      })}
    </nav>
  );
}
