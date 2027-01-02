import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import {
  XuemintError,
  SCHEMA_VERSION,
  CAMERA_DEFAULTS,
  COLOR_DEFAULTS,
  createBoard,
  newId,
  AssetSchema,
  FontSchema,
  LutSchema,
  LUT_MAX_BYTES,
  cubeExtension,
  fontExtension,
  parseBoard,
  parseCube,
  parseFontAxes,
  parseFontFamily,
  parseFontSubfamily,
  parseProject,
  serializeBoard,
  serializeProject,
  type Asset,
  type Board,
  type Font,
  type Lut,
  type Project,
} from '@xuemint/schema';
import { applyBatch, type ApplyOutcome } from '../apply.js';
import type { HistoryEntry } from '../history.js';
import type { Author, OpInvocation } from '../ops/types.js';
import { ioFailure, writeAtomic } from './files.js';
import { acquireLock, assertLockHeld, releaseLock } from './lock.js';

/** What a media prober reports; the store never runs ffprobe itself, so it stays pure I/O. */
export type AssetProbe = {
  kind: Asset['kind'];
  duration: number | null;
  width: number | null;
  height: number | null;
  /** Optional so existing probes that only describe picture and sound keep compiling. */
  fps?: number | null;
  hasAudio: boolean;
};

export type StoreOptions = { probe: (file: string) => Promise<AssetProbe> };

export type AssetImportMeta = {
  origin?: Asset['origin'];
  sourceUrl?: string;
  license?: string;
  credit?: string;
};

/** A full-file digest, streamed so a large import never sits in memory. */
async function digestFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export type StoreApplyRequest = { ops: OpInvocation[]; baseRevision?: number; author?: Author };

const DEFAULT_AUTHOR: Author = { kind: 'user', name: 'user' };
const UNDO_AUTHOR: Author = { kind: 'user', name: 'undo' };
const REDO_AUTHOR: Author = { kind: 'user', name: 'redo' };
const IMPORT_AUTHOR: Author = { kind: 'user', name: 'import' };

/** A document and the sequence number of the write it was captured before. */
type Snapshot = { project: Project; seq: number };

function isHistoryMove(entry: HistoryEntry): boolean {
  const first = entry.ops[0];
  return first?.op === 'undo' || first?.op === 'redo';
}

async function loadOrCreate(root: string): Promise<Project> {
  const path = join(root, 'project.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw ioFailure('read', path, error);
    const created: Project = {
      schemaVersion: SCHEMA_VERSION,
      id: newId('prj'),
      name: basename(root),
      width: 1920,
      height: 1080,
      fps: 30,
      background: '#000000',
      transparentBackground: false,
      proxies: false,
      color: { ...COLOR_DEFAULTS, hdr: { ...COLOR_DEFAULTS.hdr } },
      tracks: [],
      assets: [],
      fonts: [],
      luts: [],
      markers: [],
      compositions: [],
      templates: [],
      camera: { ...CAMERA_DEFAULTS, keys: [] },
      lights: [],
      groups: [],
      links: [],
      audio: [],
      data: [],
      motionTracks: [],
      revision: 0,
      updatedAt: new Date().toISOString(),
    };
    await writeAtomic(path, serializeProject(created));
    return created;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new XuemintError('INVALID_PROJECT', `${path} is not valid JSON: ${(error as Error).message}`, { path });
  }
  return parseProject(value);
}

async function loadHistory(root: string): Promise<HistoryEntry[]> {
  const path = join(root, '.xuemint', 'history.jsonl');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw ioFailure('read', path, error);
  }
  const entries: HistoryEntry[] = [];
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      entries.push(JSON.parse(line) as HistoryEntry);
    } catch (error) {
      throw new XuemintError('IO_FAILED', `${path} line ${index + 1} is not valid JSON: ${(error as Error).message}`, {
        path,
        line: index + 1,
      });
    }
  });
  return entries;
}

/**
 * The one way a project directory is read or written. The lock keeps other processes out, the
 * queue keeps concurrent callers in one process from interleaving, and every write goes
 * through `applyBatch` before it reaches the disk.
 */
export class ProjectStore {
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];
  private readonly entries: HistoryEntry[];
  private closed = false;
  private tail: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly dir: string,
    private readonly options: StoreOptions,
    private doc: Project,
    entries: HistoryEntry[],
  ) {
    this.entries = entries;
  }

  static async open(dir: string, options: StoreOptions): Promise<ProjectStore> {
    const root = resolve(dir);
    try {
      await mkdir(join(root, 'assets'), { recursive: true });
      await mkdir(join(root, 'fonts'), { recursive: true });
      await mkdir(join(root, '.xuemint'), { recursive: true });
    } catch (error) {
      throw ioFailure('create', root, error);
    }
    const lockPath = join(root, '.xuemint', 'lock');
    await acquireLock(lockPath);
    try {
      const store = new ProjectStore(root, options, await loadOrCreate(root), await loadHistory(root));
      store.seedUndo();
      return store;
    } catch (error) {
      await releaseLock(lockPath);
      throw error;
    }
  }

  get projectPath(): string {
    return join(this.dir, 'project.json');
  }

  get lockPath(): string {
    return join(this.dir, '.xuemint', 'lock');
  }

  get boardPath(): string {
    return join(this.dir, '.xuemint', 'board.json');
  }

  /** Read the board sidecar; a project that never opened the canvas gets an empty board. */
  async readBoard(): Promise<Board> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      return this.readBoardUnlocked();
    });
  }

  /** Save the board under the same project lock, with optimistic revision checking. */
  async saveBoard(board: Board, baseRevision = board.revision): Promise<Board> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const current = await this.readBoardUnlocked();
      if (baseRevision !== current.revision) {
        throw new XuemintError('STALE_REVISION', `The board changed at revision ${current.revision}; reload it and try again.`, {
          expected: current.revision,
          received: baseRevision,
        });
      }
      const next: Board = {
        ...parseBoard({ ...board, version: 1 }),
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      await writeAtomic(this.boardPath, serializeBoard(next));
      return next;
    });
  }

  private async readBoardUnlocked(): Promise<Board> {
    let text: string;
    try {
      text = await readFile(this.boardPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return createBoard();
      throw ioFailure('read', this.boardPath, error);
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new XuemintError('INVALID_BOARD', `${this.boardPath} is not valid JSON: ${(error as Error).message}`, {
        path: this.boardPath,
      });
    }
    return parseBoard(value);
  }

  get historyPath(): string {
    return join(this.dir, '.xuemint', 'history.jsonl');
  }

  /** The document as this store sees it; a copy, so a caller cannot edit the store's state. */
  read(): Project {
    return structuredClone(this.doc);
  }

  history(): HistoryEntry[] {
    return structuredClone(this.entries);
  }

  async apply(request: StoreApplyRequest): Promise<ApplyOutcome> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const before = this.doc;
      const outcome = applyBatch(before, {
        ops: request.ops,
        baseRevision: request.baseRevision,
        base: before,
        author: request.author ?? DEFAULT_AUTHOR,
      });
      this.redoStack.length = 0;
      await this.commit(outcome.project, outcome.entry);
      this.undoStack.push({ project: before, seq: outcome.entry.seq });
      return outcome;
    });
  }

  async undo(): Promise<ApplyOutcome> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const snapshot = this.undoStack.at(-1);
      if (!snapshot) {
        throw new XuemintError('NOTHING_TO_UNDO', 'Nothing in this project can be undone.', { dir: this.dir });
      }
      const before = this.doc;
      const at = new Date().toISOString();
      const restored = this.stamp(snapshot.project, before.revision + 1, at);
      const entry = this.movement('undo', UNDO_AUTHOR, before, restored, snapshot.seq);
      await this.commit(restored, entry);
      this.undoStack.pop();
      this.redoStack.push({ project: before, seq: entry.seq });
      return { project: restored, entry };
    });
  }

  async redo(): Promise<ApplyOutcome> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const snapshot = this.redoStack.at(-1);
      if (!snapshot) {
        throw new XuemintError('NOTHING_TO_REDO', 'Nothing in this project can be redone.', { dir: this.dir });
      }
      const before = this.doc;
      const at = new Date().toISOString();
      const restored = this.stamp(snapshot.project, before.revision + 1, at);
      const entry = this.movement('redo', REDO_AUTHOR, before, restored, snapshot.seq);
      await this.commit(restored, entry);
      this.redoStack.pop();
      this.undoStack.push({ project: before, seq: entry.seq });
      return { project: restored, entry };
    });
  }

  /** Copy the file in, probe it, and record it in the document as one more revision. */
  async importAsset(file: string, author?: Author, meta: AssetImportMeta = {}): Promise<Asset> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const sha256 = await digestFile(file);
      for (const existing of this.doc.assets) {
        if (existing.sha256 !== sha256) continue;
        try {
          await stat(join(this.dir, existing.path));
          return structuredClone(existing);
        } catch {
          // The record points at a file that is gone; import the bytes again instead of returning it.
        }
      }
      const probe = await this.options.probe(file);
      const id = newId('ast');
      const extension = extname(file).toLowerCase();
      const relative = `assets/${id}${extension}`;
      try {
        await copyFile(file, join(this.dir, 'assets', `${id}${extension}`));
      } catch (error) {
        throw ioFailure('copy', file, error);
      }
      const asset: Asset = {
        id,
        kind: probe.kind,
        path: relative,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        fps: probe.fps ?? null,
        hasAudio: probe.hasAudio,
        origin: meta.origin ?? 'local',
        sha256,
        ...(meta.sourceUrl === undefined ? {} : { sourceUrl: meta.sourceUrl }),
        ...(meta.license === undefined ? {} : { license: meta.license }),
        ...(meta.credit === undefined ? {} : { credit: meta.credit }),
      };
      const parsed = AssetSchema.safeParse(asset);
      if (!parsed.success) {
        throw new XuemintError('INVALID_ARGS', `Invalid asset metadata: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
          issues: parsed.error.issues,
        });
      }
      const before = this.doc;
      const at = new Date().toISOString();
      const next: Project = { ...before, assets: [...before.assets, parsed.data], revision: before.revision + 1, updatedAt: at };
      const entry: HistoryEntry = {
        seq: next.revision,
        at,
        author: author ?? IMPORT_AUTHOR,
        revisionBefore: before.revision,
        revisionAfter: next.revision,
        ops: [{ op: 'asset.import', args: { assetId: id, path: relative } }],
        before,
      };
      this.redoStack.length = 0;
      await this.commit(next, entry);
      this.undoStack.push({ project: before, seq: entry.seq });
      return parsed.data;
    });
  }

  /** The largest font file the store will take; real TTF/OTF files are a few MB at most. */
  static readonly FONT_MAX_BYTES = 24 * 1024 * 1024;

  /**
   * Bundle a TrueType/OpenType font with the project: copy it under `fonts/<id>.<ext>`, read its
   * family from the `name` table, and record it as one more revision. The same bytes imported
   * twice return the existing record.
   */
  async importFont(file: string, author?: Author): Promise<Font> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const extension = fontExtension(file);
      if (extension === null) {
        throw new XuemintError('INVALID_ARGS', `${basename(file)} is not a .ttf or .otf font file.`, { file });
      }
      let buffer: Buffer;
      try {
        const info = await stat(file);
        if (info.size > ProjectStore.FONT_MAX_BYTES) {
          throw new XuemintError('INVALID_ARGS', `${basename(file)} is larger than ${ProjectStore.FONT_MAX_BYTES} bytes.`, {
            file,
            size: info.size,
          });
        }
        buffer = await readFile(file);
      } catch (error) {
        if (error instanceof XuemintError) throw error;
        throw ioFailure('read', file, error);
      }
      const baseFamily = parseFontFamily(buffer);
      if (baseFamily === null) {
        throw new XuemintError('INVALID_ARGS', `${basename(file)} has no readable font family name.`, { file });
      }
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      for (const existing of this.doc.fonts) {
        if (existing.sha256 !== sha256) continue;
        try {
          await stat(join(this.dir, existing.path));
          return structuredClone(existing);
        } catch {
          // The record points at a file that is gone; import the bytes again instead of returning it.
        }
      }
      /* Two faces can share a family name (Poppins Italic and Poppins Light Italic); keep each
         addressable by appending its subfamily when the plain family is already taken. */
      const subfamily = parseFontSubfamily(buffer);
      const taken = new Set(this.doc.fonts.map((entry) => entry.family.toLowerCase()));
      let family = baseFamily;
      if (taken.has(family.toLowerCase())) {
        const style = (subfamily ?? '').replace(/[\u0000-\u001f\u007f,]/g, ' ').replace(/\s+/g, ' ').trim();
        const candidates: string[] = [];
        if (style !== '' && !family.toLowerCase().includes(style.toLowerCase())) candidates.push(`${family} ${style}`);
        for (let suffix = 2; suffix < 100; suffix += 1) candidates.push(`${family} ${suffix}`);
        const unique = candidates.find((candidate) => {
          const cleaned = candidate.slice(0, 100).trim();
          return cleaned !== '' && !taken.has(cleaned.toLowerCase());
        });
        if (unique === undefined) {
          throw new XuemintError('INVALID_ARGS', `Too many fonts share the family name ${baseFamily}.`, { file });
        }
        family = unique.slice(0, 100).trim();
      }
      const id = newId('fnt');
      const relative = `fonts/${id}${extension}`;
      try {
        await mkdir(join(this.dir, 'fonts'), { recursive: true });
        await copyFile(file, join(this.dir, 'fonts', `${id}${extension}`));
      } catch (error) {
        throw ioFailure('copy', file, error);
      }
      const parsed = FontSchema.safeParse({ id, family, path: relative, sha256, axes: parseFontAxes(buffer) });
      if (!parsed.success) {
        throw new XuemintError('INVALID_ARGS', `Invalid font record: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
          issues: parsed.error.issues,
        });
      }
      const before = this.doc;
      const at = new Date().toISOString();
      const next: Project = { ...before, fonts: [...before.fonts, parsed.data], revision: before.revision + 1, updatedAt: at };
      const entry: HistoryEntry = {
        seq: next.revision,
        at,
        author: author ?? IMPORT_AUTHOR,
        revisionBefore: before.revision,
        revisionAfter: next.revision,
        ops: [{ op: 'font.import', args: { fontId: id, family, path: relative } }],
        before,
      };
      this.redoStack.length = 0;
      await this.commit(next, entry);
      this.undoStack.push({ project: before, seq: entry.seq });
      return parsed.data;
    });
  }

  /** The largest `.cube` LUT file the store will take; real 3D LUTs are far smaller. */
  static readonly LUT_MAX_BYTES = LUT_MAX_BYTES;

  /**
   * Bundle a `.cube` 3D LUT with the project: copy it under `luts/<id>.cube`, read the header to
   * confirm it is a usable 3D table, and record it as one more revision. The same bytes imported
   * twice return the existing record. `name` defaults to the file's base name.
   */
  async importLut(file: string, author?: Author, name?: string): Promise<Lut> {
    return this.run(async () => {
      this.assertOpen();
      await assertLockHeld(this.lockPath);
      const extension = cubeExtension(file);
      if (extension === null) {
        throw new XuemintError('INVALID_ARGS', `${basename(file)} is not a .cube LUT file.`, { file });
      }
      let buffer: Buffer;
      try {
        const info = await stat(file);
        if (info.size > ProjectStore.LUT_MAX_BYTES) {
          throw new XuemintError('INVALID_ARGS', `${basename(file)} is larger than ${ProjectStore.LUT_MAX_BYTES} bytes.`, {
            file,
            size: info.size,
          });
        }
        buffer = await readFile(file);
      } catch (error) {
        if (error instanceof XuemintError) throw error;
        throw ioFailure('read', file, error);
      }
      const cube = parseCube(buffer.toString('utf8'));
      const label = (name ?? basename(file, extname(file))).trim().slice(0, 100) || 'LUT';
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      for (const existing of this.doc.luts) {
        if (existing.sha256 !== sha256) continue;
        try {
          await stat(join(this.dir, existing.path));
          return structuredClone(existing);
        } catch {
          // The record points at a file that is gone; import the bytes again instead of returning it.
        }
      }
      const id = newId('lut');
      const relative = `luts/${id}${extension}`;
      try {
        await mkdir(join(this.dir, 'luts'), { recursive: true });
        await copyFile(file, join(this.dir, 'luts', `${id}${extension}`));
      } catch (error) {
        throw ioFailure('copy', file, error);
      }
      const parsed = LutSchema.safeParse({ id, name: label, path: relative, size: cube.size, sha256 });
      if (!parsed.success) {
        throw new XuemintError('INVALID_ARGS', `Invalid LUT record: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, {
          issues: parsed.error.issues,
        });
      }
      const before = this.doc;
      const at = new Date().toISOString();
      const next: Project = { ...before, luts: [...before.luts, parsed.data], revision: before.revision + 1, updatedAt: at };
      const entry: HistoryEntry = {
        seq: next.revision,
        at,
        author: author ?? IMPORT_AUTHOR,
        revisionBefore: before.revision,
        revisionAfter: next.revision,
        ops: [{ op: 'lut.import', args: { lutId: id, name: label, path: relative, size: cube.size } }],
        before,
      };
      this.redoStack.length = 0;
      await this.commit(next, entry);
      this.undoStack.push({ project: before, seq: entry.seq });
      return parsed.data;
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await releaseLock(this.lockPath);
  }

  /* A fresh process can still undo the last change: the log carries the state it replaced. */
  private seedUndo(): void {
    const last = this.entries.at(-1);
    if (last && !isHistoryMove(last)) this.undoStack.push({ project: last.before, seq: last.seq });
  }

  private stamp(content: Project, revision: number, at: string): Project {
    return { ...structuredClone(content), revision, updatedAt: at };
  }

  private movement(
    op: 'undo' | 'redo',
    author: Author,
    before: Project,
    after: Project,
    seq: number,
  ): HistoryEntry {
    return {
      seq: after.revision,
      at: after.updatedAt,
      author,
      revisionBefore: before.revision,
      revisionAfter: after.revision,
      ops: [{ op, args: { seq } }],
      before,
    };
  }

  private async commit(project: Project, entry: HistoryEntry): Promise<void> {
    await writeAtomic(this.projectPath, serializeProject(project));
    try {
      await appendFile(this.historyPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      throw ioFailure('append', this.historyPath, error);
    }
    this.doc = project;
    this.entries.push(entry);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new XuemintError('PROJECT_LOCKED', 'This project store is closed; open the project again.', { dir: this.dir });
    }
  }

  /* Public calls queue up: the lock protects across processes, this protects inside one. */
  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}