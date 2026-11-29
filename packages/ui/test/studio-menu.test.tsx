// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StudioMenu } from '../src/app/StudioMenu.js';
import type { Menu } from '../src/app/menu.js';

function menus(onNew = vi.fn(), onChild = vi.fn()): Menu[] {
  return [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New film', shortcut: 'Ctrl N', onSelect: onNew },
        { separator: true },
        { label: 'More', submenu: [{ label: 'Child action', onSelect: onChild }] },
        { label: 'Snap', checked: true, onSelect: () => {} },
        { label: 'Disabled', disabled: true, onSelect: () => {} },
      ],
    },
  ];
}

describe('StudioMenu', () => {
  it('opens a menu and runs an action', async () => {
    const onNew = vi.fn();
    const user = userEvent.setup();
    render(<StudioMenu menus={menus(onNew)} />);
    await user.click(screen.getByRole('button', { name: 'File' }));
    await user.click(screen.getByRole('menuitem', { name: /New film/ }));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem', { name: /New film/ })).not.toBeInTheDocument();
  });

  it('moves through nested items and returns with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<StudioMenu menus={menus()} />);
    const trigger = screen.getByRole('button', { name: 'File' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /New film/ })).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'More' })).toHaveFocus());
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Child action' })).toHaveFocus());
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'More' })).toHaveFocus());
    expect(screen.queryByRole('menuitem', { name: 'Child action' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('exposes checked items and closes on a click outside', async () => {
    const user = userEvent.setup();
    render(<StudioMenu menus={menus()} />);
    await user.click(screen.getByRole('button', { name: 'File' }));
    expect(screen.getByRole('menuitemcheckbox', { name: 'Snap' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });
});
