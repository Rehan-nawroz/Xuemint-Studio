import type { ChatItem } from './useChat.js';

export function ToolCard({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  return (
    <article className={`tool-card tool-card--${item.risk}`} aria-label={`Tool ${item.call.name}`}>
      <header className="tool-card__header">
        <strong>{item.summary}</strong>
        <code>{item.call.name}</code>
      </header>
      <footer className="tool-card__footer">
        {item.status === 'running' ? (
          <span className="tool-card__running" role="status">
            <span className="tool-card__spinner" aria-hidden="true" /> Running
          </span>
        ) : (
          <span>{item.revision === null ? 'Finished' : `rev ${item.revision}`}</span>
        )}
      </footer>
    </article>
  );
}