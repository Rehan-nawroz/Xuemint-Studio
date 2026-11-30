import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.js';
import { hasSubmenu, isSeparator, type MenuItem } from '../app/menu.js';

export type MenuPoint = { x: number; y: number };

function enabledButtons(list: HTMLElement): HTMLButtonElement[] {
  return Array.from(list.querySelectorAll<HTMLButtonElement>(':scope > .popmenu__row > .popmenu__action:not(:disabled)'));
}

function listOf(element: Element | null): HTMLElement | null {
  return element instanceof HTMLElement ? element.closest<HTMLElement>('.popmenu__list') : null;
}

function MenuEntries({
  items,
  depth,
  open,
  onOpen,
  onAction,
}: {
  items: MenuItem[];
  depth: number;
  open: number | null;
  onOpen: (index: number | null) => void;
  onAction: (item: MenuItem) => void;
}) {
  return (
    <div className="popmenu__list" role="menu">
      {items.map((item, index) => {
        if (isSeparator(item)) return <div className="popmenu__separator" role="separator" key={`sep-${depth}-${index}`} />;
        if (hasSubmenu(item)) {
          const expanded = open === index;
          return (
            <div
              className="popmenu__row popmenu__row--sub"
              key={`${depth}-${index}-${item.label}`}
              data-index={index}
              onPointerEnter={() => onOpen(index)}
            >
              <button
                type="button"
                className={`popmenu__action${expanded ? ' popmenu__action--open' : ''}`}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={expanded}
                disabled={item.disabled}
                onClick={() => onOpen(expanded ? null : index)}
              >
                <span className="popmenu__check" aria-hidden="true">{item.checked === true ? <Icon name="check" size={12} /> : null}</span>
                <span className="popmenu__label">{item.label}</span>
                {item.shortcut === undefined ? null : <kbd>{item.shortcut}</kbd>}
                <Icon name="chevron" size={12} className="popmenu__arrow" />
              </button>
              {expanded ? (
                <div className="popmenu__sub">
                  <MenuEntries
                    items={item.submenu}
                    depth={depth + 1}
                    open={null}
                    onOpen={() => undefined}
                    onAction={onAction}
                  />
                </div>
              ) : null}
            </div>
          );
        }
        const role = item.radio === true ? 'menuitemradio' : item.checked === undefined ? 'menuitem' : 'menuitemcheckbox';
        return (
          <div className="popmenu__row" key={`${depth}-${index}-${item.label}`}>
            <button
              type="button"
              className="popmenu__action"
              role={role}
              aria-checked={item.checked === undefined ? undefined : item.checked}
              disabled={item.disabled}
              onClick={() => onAction(item)}
            >
              <span className="popmenu__check" aria-hidden="true">{item.checked === true ? <Icon name="check" size={12} /> : null}</span>
              <span className="popmenu__label">{item.label}</span>
              {item.shortcut === undefined ? null : <kbd>{item.shortcut}</kbd>}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** A compact popup menu anchored to a point, with nested submenus and keyboard travel. */
export function FlyoutMenu({
  point,
  items,
  label = 'Menu',
  onClose,
}: {
  point: MenuPoint;
  items: MenuItem[];
  label?: string;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [position, setPosition] = useState(point);
  const [flip, setFlip] = useState(false);

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight;
    const left = Math.max(8, Math.min(point.x, viewportWidth - width - 8));
    const top = Math.max(8, Math.min(point.y, viewportHeight - height - 8));
    setPosition({ x: left, y: top });
    setFlip(point.x > viewportWidth * 0.62);
  }, [point]);

  useEffect(() => {
    const element = root.current;
    element?.querySelector<HTMLButtonElement>('.popmenu__action:not(:disabled)')?.focus();
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && root.current?.contains(event.target) === true) return;
      onClose();
    };
    const escape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [onClose]);

  function action(item: MenuItem): void {
    if (isSeparator(item)) return;
    item.onSelect?.();
    onClose();
  }

  function keyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    const active = document.activeElement;
    const list = listOf(active);
    if (list === null) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = enabledButtons(list);
      if (buttons.length === 0) return;
      const at = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
      return;
    }
    if (event.key === 'ArrowRight') {
      const row = active instanceof HTMLElement ? active.closest<HTMLElement>('.popmenu__row--sub') : null;
      if (row === null) return;
      event.preventDefault();
      const at = Number(row.dataset.index);
      setOpen(at);
      requestAnimationFrame(() => {
        const sub = row.querySelector<HTMLElement>('.popmenu__sub');
        if (sub !== null) enabledButtons(sub)[0]?.focus();
      });
      return;
    }
    if (event.key === 'ArrowLeft') {
      const parent = list.parentElement?.closest<HTMLElement>('.popmenu__row--sub');
      if (parent === null || parent === undefined) return;
      event.preventDefault();
      const trigger = parent.querySelector<HTMLButtonElement>(':scope > .popmenu__action');
      setOpen(null);
      trigger?.focus();
    }
  }

  return createPortal(
    <div
      ref={root}
      className={`popmenu${flip ? ' popmenu--flip' : ''}`}
      style={{ left: position.x, top: position.y }}
      role="menu"
      aria-label={label}
      onKeyDown={keyDown}
    >
      <MenuEntries items={items} depth={0} open={open} onOpen={setOpen} onAction={action} />
    </div>,
    document.body,
  );
}
