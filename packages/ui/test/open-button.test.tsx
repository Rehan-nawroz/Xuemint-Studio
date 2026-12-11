// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OpenButton } from '../src/components/OpenButton.js';

describe('OpenButton', () => {
  it('announces the film it opens and fires on click', async () => {
    const onClick = vi.fn();
    render(<OpenButton label="Open Trip" onClick={onClick} />);

    const button = screen.getByRole('button', { name: 'Open Trip' });
    expect(button).toHaveAttribute('title', 'Open Trip');
    expect(button).toHaveTextContent('Open');

    await userEvent.setup().click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
