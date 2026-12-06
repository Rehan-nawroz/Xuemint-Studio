// @vitest-environment jsdom
import './setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PluginReadme } from '../src/plugins/PluginReadme.js';

const base = {
  repository: 'Rehan-nawroz/xuemint-plugins',
  commit: 'a'.repeat(40),
  path: 'plugins/title-pack',
};

describe('PluginReadme', () => {
  it('renders links and relative images through the Studio proxy', () => {
    render(<PluginReadme {...base} readme={'# Title\n\n[Docs](docs/guide.md) ![Card](images/card.png)'} />);
    expect(screen.queryByRole('heading', { name: 'Title' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', `https://github.com/${base.repository}/blob/${base.commit}/plugins/title-pack/docs/guide.md`);
    const image = screen.getByRole('img', { name: 'Card' });
    expect(image.getAttribute('src')).toContain('/api/plugin-catalog/asset?');
    expect(image.getAttribute('src')).toContain('path=plugins%2Ftitle-pack%2Fimages%2Fcard.png');
  });

  it('keeps a readme that is only a title', () => {
    render(<PluginReadme {...base} readme={'# Title\n'} />);
    expect(screen.getByRole('heading', { name: 'Title' })).toBeInTheDocument();
  });

  it('strips active content and turns other image hosts into alt text', () => {
    render(<PluginReadme {...base} readme={'<script>alert(1)</script>\n\n<iframe src="https://example.com"></iframe>\n\n![Remote](https://example.com/card.png)'} />);
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Remote')).toHaveClass('plugin-readme-alt');
  });

  it('caps a long readme and links to the source', () => {
    render(<PluginReadme {...base} readme={'x'.repeat(200_001)} />);
    expect(screen.getByText('Open on GitHub')).toHaveAttribute('href', `https://github.com/${base.repository}/blob/${base.commit}/plugins/title-pack/README.md`);
  });
});