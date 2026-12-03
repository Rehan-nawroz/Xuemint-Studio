import type { ChatCall, ChatRisk } from './transport.js';

/** The live turn as the server sees it, used to rebuild the chat after a reload. */
export type ChatSnapshotItem =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string }
  | {
      kind: 'tool';
      id: string;
      call: ChatCall;
      summary: string;
      risk: ChatRisk;
      status: 'running' | 'done' | 'failed';
      revision: number | null;
      error?: string;
    };

export type ChatSnapshot = {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  revision: number;
  pendingApproval?: { id: string; summary: string; call: ChatCall };
  run?: { startedAt: number; items: ChatSnapshotItem[] };
  /** The saved transcript with its steps, when no turn is running. */
  history?: ChatSnapshotItem[];
};