import { useState } from 'react';
import { Icon, type IconName } from '../components/Icon.js';
import { useT } from '../i18n/index.js';
import { toolTitle } from './tool-label.js';
import type { ChatItem } from './useChat.js';

/** The row a step wears: an eye for reading, a pointer for editing, a spinner while it runs. */
function stepIcon(name: string, running: boolean, failed: boolean): IconName {
  if (failed) return 'close';
  if (running) return 'cursor';
  if (name === 'project_read' || name === 'canvas_read') return 'eye';
  if (name === 'project_render') return 'film';
  return 'cursor';
}

/**
 * One tool step, drawn like the reference's "Thought / Viewed" lines: a quiet
 * line with its own state, and a disclosure for the detail behind it.
 */
export function ChatStep({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const running = item.status === 'running';
  const failed = item.status === 'failed';
  const dotted = item.call.name.replaceAll('_', '.');
  const detail = item.summary !== '' && item.summary !== item.call.name && item.summary !== dotted ? item.summary : '';
  const state = running
    ? t('chat.working')
    : failed
      ? t('chat.failed')
      : item.risk === 'read' || item.revision === null
        ? t('chat.done')
        : t('common.revShort', { rev: item.revision });
  const expandable = detail !== '';

  const head = (
    <>
      <span className={`chat-step__icon${running ? ' chat-step__icon--busy' : ''}`} aria-hidden="true">
        {running ? <span className="chat-step__spinner" /> : <Icon name={stepIcon(item.call.name, running, failed)} size={11} />}
      </span>
      <span className="chat-step__label">{toolTitle(item.call.name, running)}</span>
      <span className="chat-step__state" role={running ? 'status' : undefined}>{state}</span>
      {expandable ? <Icon name="chevron" className="chat-step__chevron" size={11} /> : null}
    </>
  );

  return (
    <article
      className={`chat-step chat-step--${item.risk}${failed ? ' chat-step--failed' : ''}`}
      aria-label={t('chat.toolAria', { name: item.call.name })}
    >
      {expandable ? (
        <button
          type="button"
          className="chat-step__row"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {head}
        </button>
      ) : (
        <div className="chat-step__row">{head}</div>
      )}

      {detail === '' ? null : <p className="chat-step__value">{detail}</p>}
      {failed && item.error !== undefined ? <p className="chat-step__error">{item.error}</p> : null}
      {open ? (
        <dl className="chat-step__detail">
          <dt>{t('chat.step')}</dt>
          <dd>{dotted}</dd>
          <dt>{t('chat.state')}</dt>
          <dd>{state}</dd>
        </dl>
      ) : null}
    </article>
  );
}
