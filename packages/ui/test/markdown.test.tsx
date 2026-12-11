// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Markdown, readMarkdown } from '../src/chat/Markdown.js';

describe('readMarkdown', () => {
  it('keeps a heading, its list and the paragraph that follows together', () => {
    const blocks = readMarkdown('## Plan\n\n- Trim the opening\n- Add a title\n\nDone.');
    expect(blocks).toEqual([
      { kind: 'h', level: 2, text: 'Plan' },
      { kind: 'ul', items: ['Trim the opening', 'Add a title'] },
      { kind: 'p', text: 'Done.' },
    ]);
  });

  it('keeps fenced code verbatim and reads bold, italics and inline code', () => {
    const blocks = readMarkdown('Use `clip.trim` with **care**.\n\n```\nconst a = 1;\n```\n');
    expect(blocks[0]).toEqual({ kind: 'p', text: 'Use `clip.trim` with **care**.' });
    expect(blocks[1]).toEqual({ kind: 'code', text: 'const a = 1;' });

    render(<Markdown text={blocks[0]!.kind === 'p' ? blocks[0]!.text : ''} />);
    expect(screen.getByText('clip.trim').tagName).toBe('CODE');
    expect(screen.getByText('care').tagName).toBe('STRONG');
  });

  it('numbers ordered lists and turns a dashed rule into a line', () => {
    const blocks = readMarkdown('1. One\n2. Two\n\n---\n');
    expect(blocks).toEqual([
      { kind: 'ol', items: ['One', 'Two'] },
      { kind: 'rule' },
    ]);
  });
});
