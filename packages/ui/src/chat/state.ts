import type { ChatCall, ChatRisk } from './transport.js';

/** The live turn as the server sees it, used to rebuild the chat after a reload. */
export type ChatSnapshotItem =
  | { kind: 'message'; id: string; role: 'assistant'; content: string }
  | {
      kind: 'tool';
      id: string;
      call: ChatCall;
      summary: string;
      risk: ChatRisk;
      status: 'running' | 'done';
      revision: number | null;
    };

export type ChatSnapshot = {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  revision: number;
  pendingApproval?: { id: string; summary: string; call: ChatCall };
  run?: { startedAt: number; items: ChatSnapshotItem[] };
};