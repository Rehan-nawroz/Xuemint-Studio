import { useEffect, useRef } from 'react';
import { useT } from '../i18n/index.js';
import { ChatStep } from './ChatStep.js';
import { Markdown } from './Markdown.js';
import type { ChatItem } from './useChat.js';

export function MessageList({
  items,
  running,
}: {
  items: ChatItem[];
  running: boolean;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const t = useT();

  /* Follow new output only while the reader is already at the end of the thread. */
  useEffect(() => {
    const element = list.current;
    if (element === null || !stick.current) return;
    element.scrollTop = element.scrollHeight;
  }, [items]);

  return (
    <div
      className="chat-thread"
      ref={list}
      onScroll={(event) => {
        const element = event.currentTarget;
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72;
      }}
    >
      {items.map((item, index) => {
        if (item.kind === 'tool') return <ChatStep key={item.id} item={item} />;
        const streaming = running && item.role === 'assistant' && index === items.length - 1;
        if (item.role === 'user') {
          return (
            <div key={item.id} className="chat-msg chat-msg--user">
              <div className="chat-msg__stack">
                {item.pictures === undefined || item.pictures.length === 0 ? null : (
                  <div className="chat-shots">
                    {item.pictures.map((picture, at) => (
                      <img
                        key={`${item.id}_${at}`}
                        className="chat-shot"
                        src={`data:${picture.mime};base64,${picture.data}`}
                        alt={item.pictures !== undefined && item.pictures.length > 1 ? t('chat.attachedPictureN', { n: at + 1 }) : t('chat.attachedPicture')}
                      />
                    ))}
                  </div>
                )}
                {item.content === '' ? null : <p className="chat-bubble">{item.content}</p>}
              </div>
              <span className="chat-you" aria-hidden="true" />
            </div>
          );
        }
        return (
          <div key={item.id} className="chat-msg chat-msg--assistant">
            <Markdown text={item.content} />
            {streaming ? <span className="chat-caret" aria-hidden="true" /> : null}
          </div>
        );
      })}
    </div>
  );
}
