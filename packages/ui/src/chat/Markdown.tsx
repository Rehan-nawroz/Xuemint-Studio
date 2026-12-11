import type { ReactNode } from 'react';

/**
 * A very small Markdown reader for assistant replies: headings, lists, quotes,
 * fenced code, bold, italics and inline code. It builds React nodes, so model
 * output never becomes raw HTML.
 */

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rule' };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;

function inline(text: string, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let at = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index !== undefined && match.index > at) nodes.push(text.slice(at, match.index));
    const token = match[0];
    const part = `${key}-${index++}`;
    if (token.startsWith('**')) nodes.push(<strong key={part}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) nodes.push(<code key={part}>{token.slice(1, -1)}</code>);
    else nodes.push(<em key={part}>{token.slice(1, -1)}</em>);
    at = (match.index ?? 0) + token.length;
  }
  if (at < text.length) nodes.push(text.slice(at));
  return nodes;
}

/** Split a reply into blocks. Exported so the parsing can be checked without a render. */
export function readMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let code: string[] | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length > 0) blocks.push({ kind: 'p', text: paragraph.join(' ') });
    paragraph = [];
  };
  const flushList = (): void => {
    if (list !== null) blocks.push({ kind: list.ordered ? 'ol' : 'ul', items: list.items });
    list = null;
  };
  const flush = (): void => {
    flushParagraph();
    flushList();
  };

  for (const raw of source.replaceAll('\r\n', '\n').split('\n')) {
    const line = raw.trimEnd();
    if (code !== null) {
      if (line.trim().startsWith('```')) {
        blocks.push({ kind: 'code', text: code.join('\n') });
        code = null;
      } else {
        code.push(raw);
      }
      continue;
    }
    if (line.trim().startsWith('```')) {
      flush();
      code = [];
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(line.trim())) {
      flush();
      blocks.push({ kind: 'rule' });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading !== null) {
      flush();
      blocks.push({ kind: 'h', level: heading[1]!.length, text: heading[2]! });
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet !== null) {
      flushParagraph();
      if (list === null || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]!);
      continue;
    }
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (numbered !== null) {
      flushParagraph();
      if (list === null || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(numbered[1]!);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote !== null) {
      flush();
      blocks.push({ kind: 'quote', text: quote[1]! });
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  if (code !== null) blocks.push({ kind: 'code', text: code.join('\n') });
  flush();
  return blocks;
}

export function Markdown({ text }: { text: string }) {
  const blocks = readMarkdown(text);
  return (
    <div className="chat-md">
      {blocks.map((block, index) => {
        const key = `b${index}`;
        if (block.kind === 'h') {
          const level = block.level <= 2 ? 4 : block.level <= 4 ? 5 : 6;
          const Tag = `h${level}` as 'h4' | 'h5' | 'h6';
          return <Tag key={key}>{inline(block.text, key)}</Tag>;
        }
        if (block.kind === 'ul') {
          return (
            <ul key={key}>
              {block.items.map((item, at) => <li key={`${key}-${at}`}>{inline(item, `${key}-${at}`)}</li>)}
            </ul>
          );
        }
        if (block.kind === 'ol') {
          return (
            <ol key={key}>
              {block.items.map((item, at) => <li key={`${key}-${at}`}>{inline(item, `${key}-${at}`)}</li>)}
            </ol>
          );
        }
        if (block.kind === 'quote') return <blockquote key={key}>{inline(block.text, key)}</blockquote>;
        if (block.kind === 'rule') return <hr key={key} />;
        if (block.kind === 'code') return <pre key={key}><code>{block.text}</code></pre>;
        return <p key={key}>{inline(block.text, key)}</p>;
      })}
    </div>
  );
}
