import type { Project } from './project.js';

/** One row on the project home: just enough to draw a card without opening the document. */
export type ProjectSummary = {
  id: string;
  dir: string;
  name: string;
  revision: number;
  duration: number;
  tracks: number;
  clips: number;
  updatedAt: string;
  hasCover: boolean;
};

/** A history entry without the whole previous document, which is for undo, not for the UI. */
export type HistorySummary = {
  seq: number;
  at: string;
  author: { kind: 'user' | 'agent' | 'chat'; name: string };
  revisionBefore: number;
  revisionAfter: number;
  ops: Array<{ op: string }>;
};

export type ProjectPayload = { project: Project; history: HistorySummary[] };

export type ErrorBody = { error: { code: string; message: string; details?: unknown } };

/** The render job's stream; defined once so the server and the UI share one shape. */
export type JobEvent =
  | { type: 'queued'; jobId: string }
  | { type: 'progress'; frame: number; outTime: number }
  | { type: 'done'; path: string; duration: number; frames: number }
  | { type: 'error'; code: string; message: string }
  | { type: 'cancelled' };
