import { useEffect, useRef } from 'react';
import { Icon } from '../components/Icon.js';
import { ToolCard } from './ToolCard.js';
import { EDITOR, STARTERS } from './persona.js';
import type { ChatItem } from './useChat.js';

export function MessageList({
  items,
  running,
  onStarter,
}: {
  items: ChatItem[];
  running: boolean;
  onStarter?: (prompt: string) => void;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);

  /* Follow new output only while the reader is already at the end of the thread. */
  useEffect(() => {
    const element = list.current;
    if (element === null || !stick.current) return;
    element.scrollTop = element.scrollHeight;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="chat-start">
        <span className="chat-start__mark" aria-hidden="true">
          <Icon name="chat" size={16} />
        </span>
        <h4>{EDITOR.name}</h4>
        <p>{EDITOR.intro}</p>
        <div className="chat-start__prompts">
          {STARTERS.map((prompt) => (
            <button key={prompt} type="button" className="chat-start__prompt" onClick={() => onStarter?.(prompt)} disabled={running}>
              {prompt}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="chat__items"
      ref={list}
      onScroll={(event) => {
        const element = event.currentTarget;
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72;
      }}
    >
      {items.map((item, index) => {
        if (item.kind === 'tool') return <ToolCard key={item.id} item={item} />;
        const streaming = running && item.role === 'assistant' && index === items.length - 1;
        return (
          <div key={item.id} className={`chat-row chat-row--${item.role}`}>
            {item.role === 'assistant' ? <span className="chat-avatar" aria-hidden="true">M</span> : null}
            <p className={`chat__message chat__message--${item.role}`}>
              {item.content}
              {streaming ? <span className="chat-caret" aria-hidden="true" /> : null}
            </p>
          </div>
        );
      })}
    </div>
  );
}