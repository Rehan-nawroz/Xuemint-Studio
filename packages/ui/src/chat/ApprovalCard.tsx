import type { ChatCall } from './transport.js';
import { useT } from '../i18n/index.js';

function idsOf(call: ChatCall): string[] {
  try {
    const args = JSON.parse(call.arguments) as unknown;
    const found: string[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const entry of value) visit(entry);
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, entry] of Object.entries(value)) {
          if (typeof entry === 'string' && (key.endsWith('Id') || key === 'id')) found.push(entry);
          else if (typeof entry === 'object') visit(entry);
        }
      }
    };
    visit(args);
    return [...new Set(found)].slice(0, 8);
  } catch {
    return [];
  }
}

export function ApprovalCard({
  summary,
  call,
  onApply,
  onCancel,
}: {
  summary: string;
  call: ChatCall;
  onApply: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const ids = idsOf(call);
  return (
    <section className="approval" aria-label={t('chat.approvalNeeded')}>
      <h3>{t('chat.approvalNeeded')}</h3>
      <p>{summary}</p>
      <code>{call.name}</code>
      {ids.length === 0 ? null : (
        <ul className="approval__ids">
          {ids.map((id) => <li key={id}>{id}</li>)}
        </ul>
      )}
      <div className="approval__actions">
        <button type="button" className="button button--danger" onClick={onApply}>{t('chat.applyAnyway')}</button>
        <button type="button" className="button" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </section>
  );
}