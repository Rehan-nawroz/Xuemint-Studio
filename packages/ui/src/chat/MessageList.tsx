import { useEffect, useRef } from 'react';
import { Icon } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { ChatStep } from './ChatStep.js';
import { Markdown } from './Markdown.js';
import { editorIntro, editorName, starters } from './persona.js';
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
  const t = useT();

  /* Follow new output only while the reader is already at the end of the thread. */
  useEffect(() => {
    const element = list.current;
    if (element === null || !stick.current) return;
    element.scrollTop = element.scrollHeight;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="chat-intro">
        <p className="chat-intro__eyebrow">{t('chat.companion')}</p>
        <h4>{editorName(t)}</h4>
        <p className="chat-intro__copy">{editorIntro(t)}</p>
        <div className="chat-intro__prompts">
          {starters(t).map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="chat-suggest"
              onClick={() => onStarter?.(prompt)}
              disabled={running}
            >
              <Icon name="spark" size={11} />
              <span>{prompt}</span>
              <Icon name="arrowLeft" className="chat-suggest__go" size={12} />
            </button>
          ))}
        </div>
      </div>
    );
  }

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
