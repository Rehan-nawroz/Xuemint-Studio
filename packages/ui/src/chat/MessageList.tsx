import { ToolCard } from './ToolCard.js';
import type { ChatItem } from './useChat.js';

export function MessageList({ items }: { items: ChatItem[] }) {
  if (items.length === 0) return <p className="chat__empty">Ask the editor to change this film. Nothing is written until a batch is approved when needed.</p>;
  return (
    <div className="chat__items">
      {items.map((item) =>
        item.kind === 'message' ? (
          <p key={item.id} className={`chat__message chat__message--${item.role}`}>
            {item.content}
          </p>
        ) : (
          <ToolCard key={item.id} item={item} />
        ),
      )}
    </div>
  );
}