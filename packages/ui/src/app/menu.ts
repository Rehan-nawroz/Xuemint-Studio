export type MenuAction = {
  label: string;
  onSelect?: () => void;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  radio?: boolean;
  submenu?: MenuItem[];
};

export type MenuSeparator = { separator: true };

export type MenuItem = MenuAction | MenuSeparator;

export type Menu = { id: string; label: string; items: MenuItem[] };

export function isSeparator(item: MenuItem): item is MenuSeparator {
  return 'separator' in item && item.separator;
}

export function hasSubmenu(item: MenuItem): item is MenuAction & { submenu: MenuItem[] } {
  return !isSeparator(item) && item.submenu !== undefined && item.submenu.length > 0;
}
