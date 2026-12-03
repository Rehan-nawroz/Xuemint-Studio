import { Icon } from '../components/Icon.js';
import { toolTitle } from './tool-label.js';
import type { ChatItem } from './useChat.js';

export function ToolCard({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  const running = item.status === 'running';
  const failed = item.status === 'failed';
  const dotted = item.call.name.replaceAll('_', '.');
  const detail = item.summary !== '' && item.summary !== item.call.name && item.summary !== dotted ? item.summary : '';
  const state = running ? 'Working' : failed ? 'Failed' : item.risk === 'read' || item.revision === null ? 'Done' : `rev ${item.revision}`;
  return (
    <article
      className={`chat-tool chat-tool--${item.risk}${failed ? ' chat-tool--failed' : ''}`}
      aria-label={`Tool ${item.call.name}`}
    >
      <span className={`chat-tool__mark${running ? ' chat-tool__mark--running' : ''}`} aria-hidden="true">
        {running ? <span className="chat-tool__spinner" /> : <Icon name={failed ? 'close' : 'check'} size={11} />}
      </span>
      <span className="chat-tool__body">
        <strong>{toolTitle(item.call.name, running)}</strong>
        {detail === '' ? null : <span className="chat-tool__summary">{detail}</span>}
        {failed && item.error !== undefined ? <span className="chat-tool__error">{item.error}</span> : null}
      </span>
      <span className="chat-tool__state" role={running ? 'status' : undefined}>{state}</span>
    </article>
  );
}