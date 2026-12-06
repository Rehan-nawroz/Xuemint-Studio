import { randomUUID } from 'node:crypto';
import { XuemintError } from '@xuemint/schema';

export type TaskStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type TaskProgress = {
  done?: number;
  total?: number;
  message?: string;
};

export type TaskEvent =
  | { type: 'queued'; taskId: string }
  | ({ type: 'progress'; taskId: string } & TaskProgress)
  | { type: 'done'; taskId: string; result: unknown }
  | { type: 'error'; taskId: string; code: string; message: string }
  | { type: 'cancelled'; taskId: string };

export type Task = {
  id: string;
  kind: string;
  status: TaskStatus;
  events: TaskEvent[];
  result: unknown;
};

export type TaskRun = (signal: AbortSignal, report: (progress: TaskProgress) => void) => Promise<unknown>;

type Listener = (event: TaskEvent) => void;

type InternalTask = Task & {
  run: TaskRun;
  controller: AbortController;
  listeners: Set<Listener>;
  timer: NodeJS.Timeout | null;
};

export type TaskQueueOptions = {
  retentionMs?: number;
  concurrency?: number;
};

/** A small in-process queue for long work that is not a render: imports, sheets and generation. */
export class TaskQueue {
  private readonly tasks = new Map<string, InternalTask>();
  private readonly waiting: InternalTask[] = [];
  private readonly retentionMs: number;
  private readonly concurrency: number;
  private running = 0;

  constructor(options: TaskQueueOptions = {}) {
    this.retentionMs = options.retentionMs ?? 10 * 60 * 1000;
    this.concurrency = Math.max(1, Math.min(4, Math.floor(options.concurrency ?? 1)));
  }

  add(kind: string, run: TaskRun): Task {
    const id = `task_${randomUUID()}`;
    const task: InternalTask = {
      id,
      kind,
      status: 'queued',
      events: [],
      result: null,
      run,
      controller: new AbortController(),
      listeners: new Set(),
      timer: null,
    };
    this.tasks.set(id, task);
    this.waiting.push(task);
    this.emit(task, { type: 'queued', taskId: id });
    this.pump();
    return task;
  }

  get(id: string): Task | undefined {
    return this.tasks.get(id);
  }

  subscribe(id: string, listener: Listener): (() => void) | undefined {
    const task = this.tasks.get(id);
    if (task === undefined) return undefined;
    task.listeners.add(listener);
    return () => task.listeners.delete(listener);
  }

  async cancel(id: string): Promise<boolean> {
    const task = this.tasks.get(id);
    if (task === undefined) return false;
    if (task.status === 'queued') {
      task.status = 'cancelled';
      const index = this.waiting.indexOf(task);
      if (index >= 0) this.waiting.splice(index, 1);
      this.emit(task, { type: 'cancelled', taskId: id });
      this.finish(task);
      return true;
    }
    if (task.status === 'running') {
      task.controller.abort();
      return true;
    }
    return false;
  }

  shutdown(): void {
    this.waiting.length = 0;
    for (const task of this.tasks.values()) {
      if (task.status === 'running' || task.status === 'queued') task.controller.abort();
      if (task.timer !== null) clearTimeout(task.timer);
    }
    this.tasks.clear();
  }

  private pump(): void {
    while (this.running < this.concurrency) {
      const next = this.waiting.shift();
      if (next === undefined) return;
      if (next.status !== 'queued') continue;
      this.running += 1;
      next.status = 'running';
      void this.execute(next);
    }
  }

  private async execute(task: InternalTask): Promise<void> {
    try {
      const result = await task.run(task.controller.signal, (progress) =>
        this.emit(task, { type: 'progress', taskId: task.id, ...progress }),
      );
      if (task.controller.signal.aborted) {
        task.status = 'cancelled';
        this.emit(task, { type: 'cancelled', taskId: task.id });
      } else {
        task.result = result;
        task.status = 'done';
        this.emit(task, { type: 'done', taskId: task.id, result });
      }
    } catch (error) {
      if (task.controller.signal.aborted) {
        task.status = 'cancelled';
        this.emit(task, { type: 'cancelled', taskId: task.id });
      } else {
        task.status = 'error';
        const code = error instanceof XuemintError ? error.code : 'IO_FAILED';
        const message = error instanceof Error ? error.message : 'The task failed.';
        this.emit(task, { type: 'error', taskId: task.id, code, message });
      }
    } finally {
      this.running -= 1;
      this.finish(task);
      this.pump();
    }
  }

  private finish(task: InternalTask): void {
    if (task.timer !== null) return;
    task.timer = setTimeout(() => {
      this.tasks.delete(task.id);
      task.listeners.clear();
    }, this.retentionMs);
    task.timer.unref?.();
  }

  private emit(task: InternalTask, event: TaskEvent): void {
    task.events.push(event);
    if (task.events.length > 200) task.events.shift();
    for (const listener of task.listeners) listener(event);
  }
}