import type { ChatCall, ChatPicture, ChatRisk } from './transport.js';

/** The live turn as the server sees it, used to rebuild the chat after a reload. */
export type ChatSnapshotItem =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; content: string; images?: ChatPicture[] }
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
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatPicture[] }>;
  revision: number;
  pendingApproval?: { id: string; summary: string; call: ChatCall };
  run?: { startedAt: number; items: ChatSnapshotItem[] };
  /** The saved transcript with its steps, as old servers named it. */
  history?: ChatSnapshotItem[];
  /** The saved transcript with its steps, as the Studio sends it. */
  items?: ChatSnapshotItem[];
  /** Which conversation this is, so the header can label it. */
  chat?: { id: string; title: string };
};

/** One saved conversation of the open project. */
export type ChatSummary = { id: string; title: string; at: string };