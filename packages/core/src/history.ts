import type { Project } from '@xuemint/schema';
import type { Author, OpInvocation } from './ops/types.js';

/**
 * One accepted write. `before` is the whole document as it was, so undo is a restore, not an
 * inverse-operation puzzle: `seq` is the revision the write produced and equals its line in history.
 */
export type HistoryEntry = {
  seq: number;
  at: string;
  author: Author;
  revisionBefore: number;
  revisionAfter: number;
  ops: OpInvocation[];
  before: Project;
};
