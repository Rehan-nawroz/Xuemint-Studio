import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.js';

export type MenuItem =
  | { label: string; onSelect: () => void; shortcut?: string; disabled?: boolean; checked?: boolean }
  | { separator: true };

export type Menu = { id: string; label: string; items: MenuItem[] };

export function StudioMenu({ menus }: { menus: Menu[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open === null) return;
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && bar.current?.contains(event.target) === true) return;
      setOpen(null);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <nav className="menubar" aria-label="Main menu" ref={bar}>
      {menus.map((menu) => {
        const expanded = open === menu.id;
        return (
          <div className="menubar__item" key={menu.id}>
            <button
              type="button"
              className={`menubar__button${expanded ? ' menubar__button--open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={expanded}
              aria-controls={`menu-${menu.id}`}
              onClick={() => setOpen(expanded ? null : menu.id)}
            >
              {menu.label}
            </button>
            {expanded ? (
              <div className="menubar__list" role="menu" id={`menu-${menu.id}`} aria-label={menu.label}>
                {menu.items.map((item, index) =>
                  'separator' in item ? (
                    <div className="menubar__separator" role="separator" key={`separator-${index}`} />
                  ) : (
                    <button
                      type="button"
                      className="menubar__action"
                      role="menuitem"
                      key={item.label}
                      disabled={item.disabled === true}
                      onClick={() => {
                        setOpen(null);
                        item.onSelect();
                      }}
                    >
                      <span className="menubar__check">{item.checked === true ? <Icon name="check" size={12} /> : null}</span>
                      <span>{item.label}</span>
                      {item.shortcut === undefined ? null : <kbd>{item.shortcut}</kbd>}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
