// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GithubButton } from '../src/components/GithubButton.js';

describe('GithubButton', () => {
  it('links out to the repository in a new tab', () => {
    render(<GithubButton />);

    const link = screen.getByRole('link', { name: /on github/i });
    expect(link).toHaveAttribute('href', 'https://github.com/Rehan-nawroz/Xuemint-Studio');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(link).toHaveAttribute('title', 'Xuemint Studio on GitHub');
  });
});
