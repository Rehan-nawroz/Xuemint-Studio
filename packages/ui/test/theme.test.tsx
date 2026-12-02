// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_THEME, THEME_KEY, readStoredTheme, resolveTheme, setTheme } from '../src/app/theme.js';
import { ThemeToggle } from '../src/components/ThemeToggle.js';

beforeEach(() => {
  document.cookie = `${THEME_KEY}=; Max-Age=0; Path=/`;
  window.localStorage.clear();
  setTheme('dark');
  document.cookie = `${THEME_KEY}=; Max-Age=0; Path=/`;
  window.localStorage.clear();
});

describe('theme preference', () => {
  it('starts dark when no choice is stored', () => {
    expect(DEFAULT_THEME).toBe('dark');
    expect(resolveTheme(null)).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
  });

  it('switches between dark and light and remembers the choice', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    expect(document.documentElement.dataset.theme).toBe('dark');
    await user.click(screen.getByRole('button', { name: /switch to light theme/i }));

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.cookie).toContain(`${THEME_KEY}=light`);
    expect(screen.getByRole('button', { name: /switch to dark theme/i })).toBeInTheDocument();
  });

  it('remembers the choice when the Studio port changes', () => {
    setTheme('light');
    window.localStorage.clear();

    expect(readStoredTheme()).toBe('light');
  });
});
