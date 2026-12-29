import { applyBatch, type Author, type HistoryEntry, type OpInvocation } from '@xuemint/core';
import {
  AssetSchema,
  COLOR_DEFAULTS,
  ColorSettingsSchema,
  createBoard,
  newId,
  parseBoard,
  parseProject,
  SCHEMA_VERSION,
  XuemintError,
  type Asset,
  type Board,
  type HistorySummary,
  type Project,
  type ProjectPayload,
  type ProjectSummary,
} from '@xuemint/schema';

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

type Snapshot = { project: Project; seq: number };

type StoredRecord = {
  dir: string;
  project: Project;
  history: HistoryEntry[];
  undo: Snapshot[];
  redo: Snapshot[];
  board: Board;
};

const STORAGE_KEY = 'xuemint.web.projects.v1';
const HISTORY_LIMIT = 50;
const WEB_AUTHOR: Author = { kind: 'user', name: 'web' };

function memoryStorage(): StorageLike {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function defaultStorage(): StorageLike {
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null) return globalThis.localStorage;
  } catch {
    // Private mode or a sandboxed frame: fall back to memory.
  }
  return memoryStorage();
}

function slugOf(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'film' : slug.slice(0, 48);
}

function summaryOf(project: Project, dir: string): ProjectSummary {
  let duration = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) duration = Math.max(duration, clip.start + clip.duration);
  }
  return {
    id: project.id,
    dir,
    name: project.name,
    revision: project.revision,
    duration,
    tracks: project.tracks.length,
    clips: project.tracks.reduce((count, track) => count + track.clips.length, 0),
    updatedAt: project.updatedAt,
    hasCover: false,
  };
}

function historySummary(entry: HistoryEntry): HistorySummary {
  return {
    seq: entry.seq,
    at: entry.at,
    author: entry.author,
    revisionBefore: entry.revisionBefore,
    revisionAfter: entry.revisionAfter,
    ops: entry.ops.map((invocation) => ({ op: invocation.op })),
  };
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '.bin';
  const ext = name.slice(dot).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin';
}

function kindOf(mime: string, name: string): Asset['kind'] {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const ext = extensionOf(name);
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff'].includes(ext)) return 'image';
  if (['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg', '.aiff'].includes(ext)) return 'audio';
  return 'video';
}

/**
 * The browser build's project store (BM13): the same document engine as the Studio
 * (`applyBatch` from `@xuemint/core`), kept in `localStorage` with undo/redo snapshots and a
 * storyboard board per project. No server is involved.
 */
export class BrowserProjectStore {
  private readonly storage: StorageLike;
  private readonly now: () => Date;
  private readonly records = new Map<string, StoredRecord>();

  constructor(options: { storage?: StorageLike; now?: () => Date } = {}) {
    this.storage = options.storage ?? defaultStorage();
    this.now = options.now ?? (() => new Date());
    this.load();
  }

  private load(): void {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (raw === null || raw === '') return;
    try {
      const parsed = JSON.parse(raw) as { records?: StoredRecord[] };
      for (const record of parsed.records ?? []) {
        try {
          const project = parseProject(record.project);
          const board = parseBoard(record.board ?? createBoard());
          this.records.set(record.dir, {
            dir: record.dir,
            project,
            history: Array.isArray(record.history) ? record.history : [],
            undo: Array.isArray(record.undo) ? record.undo : [],
            redo: Array.isArray(record.redo) ? record.redo : [],
            board,
          });
        } catch {
          // A corrupt record is skipped; the rest of the library still opens.
        }
      }
    } catch {
      // Corrupt storage: start empty.
    }
  }

  private save(): void {
    const payload = { version: 1, records: [...this.records.values()] };
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage full or unavailable: the session still works in memory.
    }
  }

  private record(dir: string): StoredRecord {
    const found = this.records.get(dir);
    if (found === undefined) throw new XuemintError('INVALID_PROJECT', `No project named "${dir}" in this browser.`, { dir });
    return found;
  }

  list(): ProjectSummary[] {
    return [...this.records.values()]
      .map((record) => summaryOf(record.project, record.dir))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  create(input: { name?: string; width?: number; height?: number; fps?: number } = {}): ProjectSummary {
    const name = (input.name ?? 'Untitled').trim().slice(0, 100) || 'Untitled';
    const base = slugOf(name);
    let dir = base;
    let suffix = 2;
    while (this.records.has(dir)) {
      dir = `${base}-${suffix}`;
      suffix += 1;
    }
    const at = this.now().toISOString();
    const project = parseProject({
      schemaVersion: SCHEMA_VERSION,
      id: newId('prj'),
      name,
      width: input.width ?? 1920,
      height: input.height ?? 1080,
      fps: input.fps ?? 30,
      background: '#000000',
      transparentBackground: false,
      proxies: false,
      color: ColorSettingsSchema.parse(COLOR_DEFAULTS),
      tracks: [
        { id: newId('trk'), kind: 'video', clips: [] },
        { id: newId('trk'), kind: 'audio', clips: [] },
      ],
      assets: [],
      revision: 0,
      updatedAt: at,
    });
    this.records.set(dir, { dir, project, history: [], undo: [], redo: [], board: createBoard(at) });
    this.save();
    return summaryOf(project, dir);
  }

  get(dir: string): Project {
    return structuredClone(this.record(dir).project);
  }

  payload(dir: string): ProjectPayload {
    const record = this.record(dir);
    return {
      project: structuredClone(record.project),
      history: record.history.slice(-HISTORY_LIMIT).reverse().map(historySummary),
    };
  }

  apply(dir: string, ops: OpInvocation[], baseRevision?: number): ProjectPayload {
    const record = this.record(dir);
    const before = record.project;
    const outcome = applyBatch(before, {
      ops,
      base: before,
      author: WEB_AUTHOR,
      ...(baseRevision === undefined ? {} : { baseRevision }),
      at: this.now().toISOString(),
    });
    record.redo.length = 0;
    record.project = outcome.project;
    record.history.push(outcome.entry);
    if (record.history.length > HISTORY_LIMIT) record.history.splice(0, record.history.length - HISTORY_LIMIT);
    record.undo.push({ project: before, seq: outcome.entry.seq });
    if (record.undo.length > HISTORY_LIMIT) record.undo.splice(0, record.undo.length - HISTORY_LIMIT);
    this.save();
    return this.payload(dir);
  }

  undo(dir: string): ProjectPayload {
    const record = this.record(dir);
    const snapshot = record.undo.pop();
    if (snapshot === undefined) throw new XuemintError('NOTHING_TO_UNDO', 'Nothing in this project can be undone.', { dir });
    const before = record.project;
    const at = this.now().toISOString();
    const restored: Project = { ...structuredClone(snapshot.project), revision: before.revision + 1, updatedAt: at };
    const entry: HistoryEntry = {
      seq: restored.revision,
      at,
      author: WEB_AUTHOR,
      revisionBefore: before.revision,
      revisionAfter: restored.revision,
      ops: [{ op: 'undo', args: { seq: snapshot.seq } }],
      before,
    };
    record.project = restored;
    record.history.push(entry);
    record.redo.push({ project: before, seq: entry.seq });
    this.save();
    return this.payload(dir);
  }

  redo(dir: string): ProjectPayload {
    const record = this.record(dir);
    const snapshot = record.redo.pop();
    if (snapshot === undefined) throw new XuemintError('NOTHING_TO_REDO', 'Nothing in this project can be redone.', { dir });
    const before = record.project;
    const at = this.now().toISOString();
    const restored: Project = { ...structuredClone(snapshot.project), revision: before.revision + 1, updatedAt: at };
    const entry: HistoryEntry = {
      seq: restored.revision,
      at,
      author: WEB_AUTHOR,
      revisionBefore: before.revision,
      revisionAfter: restored.revision,
      ops: [{ op: 'redo', args: { seq: snapshot.seq } }],
      before,
    };
    record.project = restored;
    record.history.push(entry);
    record.undo.push({ project: before, seq: entry.seq });
    this.save();
    return this.payload(dir);
  }

  delete(dir: string): void {
    if (!this.records.delete(dir)) throw new XuemintError('INVALID_PROJECT', `No project named "${dir}" in this browser.`, { dir });
    this.save();
  }

  /** Record an uploaded file as an asset and one more revision (the browser cannot probe with ffprobe). */
  importAsset(dir: string, input: { name: string; mime?: string; bytes: Uint8Array }): Asset {
    const record = this.record(dir);
    if (input.bytes.length === 0) throw new XuemintError('INVALID_ARGS', 'The upload was empty.', { name: input.name });
    const id = newId('ast');
    const extension = extensionOf(input.name);
    const relative = `assets/${id}${extension}`;
    const asset = AssetSchema.parse({
      id,
      kind: kindOf(input.mime ?? '', input.name),
      path: relative,
      duration: null,
      width: null,
      height: null,
      fps: null,
      hasAudio: false,
      origin: 'local',
    });
    const before = record.project;
    const at = this.now().toISOString();
    const next: Project = { ...before, assets: [...before.assets, asset], revision: before.revision + 1, updatedAt: at };
    const entry: HistoryEntry = {
      seq: next.revision,
      at,
      author: WEB_AUTHOR,
      revisionBefore: before.revision,
      revisionAfter: next.revision,
      ops: [{ op: 'asset.import', args: { assetId: id, path: relative } }],
      before,
    };
    record.redo.length = 0;
    record.project = next;
    record.history.push(entry);
    record.undo.push({ project: before, seq: entry.seq });
    this.save();
    return structuredClone(asset);
  }

  board(dir: string): Board {
    return structuredClone(this.record(dir).board);
  }

  saveBoard(dir: string, value: unknown, baseRevision?: number): Board {
    const record = this.record(dir);
    const board = parseBoard(value);
    if (baseRevision !== undefined && baseRevision !== record.board.revision) {
      throw new XuemintError('STALE_REVISION', `The board was built on revision ${baseRevision}, but it is at ${record.board.revision}.`, { baseRevision, currentRevision: record.board.revision });
    }
    record.board = { ...board, revision: record.board.revision + 1, updatedAt: this.now().toISOString() };
    this.save();
    return structuredClone(record.board);
  }
}
