// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MorphText } from '../src/components/MorphText.js';

describe('MorphText', () => {
  it('renders every word but announces only the first', () => {
    const { container } = render(<MorphText words={['cut', 'edit', 'film']} />);

    const words = [...container.querySelectorAll<HTMLElement>('.morph-text__word')];
    expect(words.map((word) => word.textContent)).toEqual(['cut', 'edit', 'film']);
    expect(words.map((word) => word.getAttribute('aria-hidden'))).toEqual([null, 'true', 'true']);
  });

  it('holds the slot open with the longest word, hidden from readers', () => {
    const { container } = render(<MorphText words={['cut', 'screenplay']} />);

    const anchor = container.querySelector('.morph-text__anchor');
    expect(anchor).toHaveTextContent('screenplay');
    expect(anchor).toHaveAttribute('aria-hidden', 'true');
  });

  it('offsets each word by one slot and runs the loop once per word', () => {
    const { container } = render(<MorphText words={['a', 'b', 'c', 'd']} morph={1} hold={1} />);

    const words = [...container.querySelectorAll<HTMLElement>('.morph-text__word')];
    // slot = 2s, cycle = 8s, so delays are 0s, 2s, 4s, 6s (jsdom drops a 0s delay).
    expect(words.map((word) => word.style.animation)).toEqual([
      expect.stringMatching(/^8s ease-in-out infinite morph-rot-\w+$/),
      expect.stringMatching(/^8s ease-in-out 2s infinite morph-rot-\w+$/),
      expect.stringMatching(/^8s ease-in-out 4s infinite morph-rot-\w+$/),
      expect.stringMatching(/^8s ease-in-out 6s infinite morph-rot-\w+$/),
    ]);
  });

  it('points the goo filter at a per-instance id', () => {    const first = render(<MorphText words={['cut']} />);
    const second = render(<MorphText words={['cut']} />);

    const filterOf = (node: HTMLElement) => {
      const shell = node.querySelector<HTMLElement>('.morph-text');
      const filter = node.querySelector('filter');
      expect(filter).not.toBeNull();
      expect(filter?.id).not.toBe('');
      expect(shell?.style.getPropertyValue('--morph-filter')).toBe(`url(#${filter?.id})`);
      return filter?.id;
    };

    const a = filterOf(first.container);
    const b = filterOf(second.container);
    expect(a).not.toBe(b);
  });

  it('keeps the keyframes out of the element, so heading text stays clean', () => {
    const { container, unmount } = render(<MorphText words={['cut']} />);

    expect(container.querySelector('style')).toBeNull();
    expect(container.textContent).toBe('cutcut');

    const sheet = [...document.head.querySelectorAll('style')].find((node) =>
      node.textContent?.includes('@keyframes morph-rot-'),
    );
    expect(sheet).toBeDefined();
    expect(sheet?.textContent).toContain('scale(0.8)');

    unmount();
    expect(
      [...document.head.querySelectorAll('style')].some((node) =>
        node.textContent?.includes('@keyframes morph-rot-'),
      ),
    ).toBe(false);
  });
});
