// @vitest-environment jsdom
import './setup.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { LoadingScreen } from '../src/components/LoadingScreen.js';

function mediaQueryList(query: string, matches: boolean): MediaQueryList {
  return {
    matches,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  } as MediaQueryList;
}

beforeEach(() => {
  vi.useFakeTimers();
  // The splash falls back to a still word when motion is reduced; that keeps
  // the test out of WebGL while still exercising the real component.
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => mediaQueryList(query, true),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LoadingScreen', () => {
  it('assembles the orb and the name, then fades away', () => {
    render(<LoadingScreen />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading Xuemint Studio');
    expect(document.querySelector('.loading-screen__name')?.textContent).toBe('XUEMINT STUDIO');
    expect(document.querySelector('.loading-screen__orb .brand-orb')).not.toBeNull();
    expect(document.querySelectorAll('.loading-screen__shard')).toHaveLength(9);
    expect(document.querySelector('.loading-screen')).toHaveClass('loading-screen--still');

    act(() => {
      vi.advanceTimersByTime(2899);
    });
    expect(document.querySelector('.loading-screen')).not.toHaveClass('loading-screen--leaving');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.querySelector('.loading-screen')).toHaveClass('loading-screen--leaving');

    act(() => {
      vi.advanceTimersByTime(480);
    });
    expect(document.querySelector('.loading-screen')).toBeNull();
  });
});
