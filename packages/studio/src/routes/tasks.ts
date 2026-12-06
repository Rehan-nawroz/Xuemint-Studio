import type { IncomingMessage, ServerResponse } from 'node:http';
import { XuemintError } from '@xuemint/schema';
import { CONTENT_SECURITY_POLICY } from '../security.js';
import type { TaskEvent, TaskQueue } from '../tasks.js';

function terminal(event: TaskEvent): boolean {
  return event.type === 'done' || event.type === 'error' || event.type === 'cancelled';
}

export function sendTaskEvents(queue: TaskQueue, id: string, req: IncomingMessage, res: ServerResponse): void {
  const task = queue.get(id);
  if (task === undefined) {
    throw new XuemintError('JOB_NOT_FOUND', 'No task has that id.', { taskId: id });
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
    'content-security-policy': CONTENT_SECURITY_POLICY,
  });
  let closed = false;
  const send = (event: TaskEvent): void => {
    if (closed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (terminal(event)) {
      closed = true;
      res.end();
    }
  };
  for (const event of task.events) {
    send(event);
    if (closed) return;
  }
  if (task.status === 'done' || task.status === 'error' || task.status === 'cancelled') {
    res.end();
    return;
  }
  const off = queue.subscribe(id, send);
  req.on('close', () => {
    closed = true;
    off?.();
  });
}