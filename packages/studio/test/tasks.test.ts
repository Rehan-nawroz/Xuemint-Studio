import { expect, it } from 'vitest';
import { TaskQueue } from '../src/tasks.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

it('runs work, reports progress and keeps the result', async () => {
  const queue = new TaskQueue();
  const task = queue.add('test', async (_signal, report) => {
    report({ done: 1, total: 2, message: 'half' });
    return { path: 'out.png' };
  });
  await tick();
  await tick();
  expect(task.status).toBe('done');
  expect(task.result).toEqual({ path: 'out.png' });
  expect(task.events.map((event) => event.type)).toEqual(['queued', 'progress', 'done']);
  queue.shutdown();
});

it('cancels a queued task', async () => {
  const queue = new TaskQueue();
  queue.add('blocker', async () => new Promise(() => undefined));
  const second = queue.add('second', async () => 'never');
  await tick();
  expect(await queue.cancel(second.id)).toBe(true);
  expect(second.status).toBe('cancelled');
  queue.shutdown();
});

it('reports a failure with its stable code', async () => {
  const queue = new TaskQueue();
  const task = queue.add('bad', async () => {
    throw new Error('nope');
  });
  await tick();
  await tick();
  expect(task.status).toBe('error');
  expect(task.events.at(-1)).toMatchObject({ type: 'error', code: 'IO_FAILED', message: 'nope' });
  queue.shutdown();
});